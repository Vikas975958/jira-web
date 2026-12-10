import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { createClient } from "@supabase/supabase-js";
import {
  JIRA_FUNCTION_DECLARATIONS,
  SENSITIVE_TOOLS,
  resolveCallerContext,
  executeJiraTool,
} from "@/lib/ai/jiraTools";

export const runtime = "nodejs";

function getGeminiApiKey() {
  return (
    process.env.GEMINI_API_KEY ||
    process.env["GEMINI_API_KEY "] ||
    ""
  ).trim();
}

function getAuthenticatedSupabase(accessToken) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("Supabase environment variables are not configured.");
  }

  return createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function extractAccessToken(request) {
  const authHeader = request.headers.get("authorization") || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = request.cookies.get("token")?.value;
  return cookieToken ? cookieToken.trim() : "";
}

function buildSystemInstruction(callerContext, uiContext = {}) {
  return [
    "You are WorkGrid AI, an intelligent Jira workspace assistant integrated directly with the user's live WorkGrid / Jira application.",
    `Current Authenticated User: ${callerContext.userEmail} (Role: ${callerContext.userRole})`,
    `Active Organization: ${callerContext.organizationName} (ID: ${callerContext.organizationId})`,
    `Current UI Route: ${uiContext?.pathname || "/dashboard"}`,
    uiContext?.projectId
      ? `Current Open Project ID (when user says "this project"): ${uiContext.projectId}`
      : "No specific project page is currently open.",
    uiContext?.issueId
      ? `Current Open Ticket ID (when user says "this ticket" or "this issue"): ${uiContext.issueId}`
      : "No specific ticket page is currently open.",
    "",
    "Strict Operating Rules:",
    "1. Execute real Jira operations using the provided function tools whenever the user asks to view, create, update, assign, add, remove, or delete projects, tickets, or members.",
    "2. If you do not yet know the exact project, user, or ticket, call get_workspace_context, list_projects, list_tasks, or get_project_details first rather than guessing.",
    "3. When the user says 'this project' or 'this ticket', use the Current Open Project ID / Current Open Ticket ID from context if available. If not available and multiple items exist, ask the user to clarify which one.",
    "4. Respect roles and permissions strictly. Never claim an action succeeded unless the tool returned success: true.",
    "5. If any tool returns an error or ambiguity (multiple matches), explain the issue clearly and ask the user for clarification.",
    "6. Keep responses concise, helpful, and transparent about what action was performed.",
  ].join("\n");
}

function buildGeminiHistory(messages = []) {
  // Drop leading assistant greeting so history begins with a user message
  const firstUserIdx = messages.findIndex((m) => m?.role === "user");
  if (firstUserIdx === -1) return [];

  const sliced = messages.slice(firstUserIdx, -1); // exclude latest user message
  const history = [];

  for (const msg of sliced) {
    if (!msg?.content || typeof msg.content !== "string") continue;
    const role = msg.role === "assistant" ? "model" : "user";
    if (history.length > 0 && history[history.length - 1].role === role) {
      history[history.length - 1].parts.push({ text: msg.content });
    } else {
      history.push({ role, parts: [{ text: msg.content }] });
    }
  }

  return history;
}

export async function POST(request) {
  try {
    const accessToken = extractAccessToken(request);
    if (!accessToken) {
      return NextResponse.json(
        { error: "Authentication required. Please sign in again." },
        { status: 401 }
      );
    }

    const supabase = getAuthenticatedSupabase(accessToken);
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      return NextResponse.json(
        { error: "Invalid or expired session. Please sign in again." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const uiContext = body?.context || {};
    const callerContext = await resolveCallerContext(supabase, user, uiContext);

    if (!callerContext) {
      return NextResponse.json({
        answer:
          "You don't belong to an active organization yet. Please create an organization or accept a pending invitation first before running Jira commands.",
        actionsExecuted: [],
      });
    }

    // Direct confirmation execution path
    if (body?.confirmAction?.toolName) {
      const { toolName, args } = body.confirmAction;
      if (!SENSITIVE_TOOLS.has(toolName)) {
        return NextResponse.json(
          { error: "Unsupported confirmation action." },
          { status: 400 }
        );
      }

      const execRes = await executeJiraTool({
        supabase,
        callerContext,
        toolName,
        args: args || {},
        uiContext,
        confirmed: true,
      });

      if (execRes.output?.error) {
        return NextResponse.json({
          answer: `Action failed: ${execRes.output.error}`,
          actionsExecuted: [],
          actionError: execRes.output.error,
        });
      }

      return NextResponse.json({
        answer: execRes.output?.message || "Action completed successfully.",
        actionsExecuted: execRes.executedAction ? [execRes.executedAction] : [],
      });
    }

    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const latestMessage = messages[messages.length - 1];
    if (!latestMessage?.content || latestMessage.role !== "user") {
      return NextResponse.json(
        { error: "A user message is required." },
        { status: 400 }
      );
    }

    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is not configured on the server." },
        { status: 500 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const primaryModel = (process.env.GEMINI_MODEL || "gemini-3.5-flash").trim();
    const candidateModels = Array.from(
      new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-2.5-flash"])
    );
    const history = buildGeminiHistory(messages);

    const runWithModel = async (modelName) => {
      const chat = ai.chats.create({
        model: modelName,
        history,
        config: {
          systemInstruction: buildSystemInstruction(callerContext, uiContext),
          tools: [{ functionDeclarations: JIRA_FUNCTION_DECLARATIONS }],
        },
      });

      let response = await chat.sendMessage({ message: latestMessage.content });
      const actionsExecuted = [];
      let pendingAction = null;
      const maxRounds = 6;

      for (let round = 0; round < maxRounds; round++) {
        const calls = response.functionCalls;
        if (!calls || calls.length === 0) break;

        const functionResponses = [];

        for (const fc of calls) {
          const res = await executeJiraTool({
            supabase,
            callerContext,
            toolName: fc.name,
            args: fc.args || {},
            uiContext,
            confirmed: false,
          });

          if (res.requiresConfirmation && res.pendingAction) {
            pendingAction = res.pendingAction;
            break;
          }

          if (res.executedAction) {
            actionsExecuted.push(res.executedAction);
          }

          functionResponses.push({
            functionResponse: {
              id: fc.id,
              name: fc.name,
              response: { output: res.output },
            },
          });
        }

        if (pendingAction) {
          return {
            answer: `Please confirm: ${pendingAction.summary}${
              pendingAction.warning ? `\n\n⚠ ${pendingAction.warning}` : ""
            }`,
            pendingAction,
            actionsExecuted,
          };
        }

        response = await chat.sendMessage({ message: functionResponses });
      }

      return {
        answer:
          response?.text || "Done. Let me know if you need anything else.",
        actionsExecuted,
      };
    };

    let lastErr = null;
    for (const modelName of candidateModels) {
      try {
        const result = await runWithModel(modelName);
        return NextResponse.json(result);
      } catch (err) {
        lastErr = err;
        const status = err?.status || err?.code;
        const msg = String(err?.message || "");
        const isTransient =
          status === 503 ||
          status === 429 ||
          msg.includes("503") ||
          msg.includes("UNAVAILABLE") ||
          msg.includes("high demand");
        if (!isTransient) {
          throw err;
        }
        console.warn(`Gemini model ${modelName} unavailable (${status}), trying fallback...`);
      }
    }

    throw lastErr || new Error("Gemini service temporarily unavailable.");
  } catch (err) {
    console.error("/api/ai-assistant error:", err);
    const status =
      typeof err?.status === "number" && err.status >= 400 && err.status < 600
        ? err.status
        : 500;
    return NextResponse.json(
      {
        error:
          err?.message || "Failed to process request with Gemini AI assistant.",
      },
      { status }
    );
  }
}

import { generateInvitationToken, hashToken } from "@/utils/token";
import { MEMBER_ROLE, MANAGER_ROLE, OWNER_ROLE } from "@/utils/constants";
import { formatTaskKey } from "@/utils/commonFunction";

const META_TAG_REGEX = /<!--wg_meta:([\s\S]*?)-->/;

function parseIssue(task) {
  if (!task) return null;
  const rawDescription = task.description || "";
  let cleanDescription = rawDescription;
  let metadata = {};

  const match = rawDescription.match(META_TAG_REGEX);
  if (match) {
    try {
      metadata = JSON.parse(match[1]);
      cleanDescription = rawDescription.replace(META_TAG_REGEX, "").trim();
    } catch (_) {}
  }

  const projectId = metadata.projectId || task.project_id || task.projectId || null;
  const projectName =
    metadata.projectName || task.project_name || task.projectName || "Main Project";

  let status = task.status || metadata.status || "todo";
  if (task.status === "backlog") {
    status = "backlog";
  } else if (task.status === "todo" && metadata.status === "backlog") {
    status = "backlog";
  } else if (task.status) {
    status = task.status;
  }

  return {
    ...task,
    projectId,
    project_id: projectId,
    projectName,
    project_name: projectName,
    status,
    cleanDescription:
      cleanDescription ||
      (typeof task.cleanDescription === "string" ? task.cleanDescription : ""),
    storyPoints: Number(
      metadata.storyPoints ?? task.storyPoints ?? task.story_points ?? 1
    ),
    component: metadata.component || task.component || "Frontend",
    sprint: metadata.sprint || task.sprint || "Sprint 1 (Active)",
  };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SENSITIVE_TOOLS = new Set([
  "remove_user_from_project",
  "delete_ticket",
  "delete_project",
  "invite_user",
]);

/**
 * Function declarations provided to Gemini 3.5 Flash for Jira operations.
 */
export const JIRA_FUNCTION_DECLARATIONS = [
  {
    name: "get_workspace_context",
    description:
      "Get the authenticated user's active organization, role, visible projects, organization team members, and recent tasks. Call this when you need to inspect available projects, users, or tickets before acting.",
    parametersJsonSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "list_projects",
    description: "List all projects visible to the current user in the active workspace.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        search: {
          type: "string",
          description: "Optional partial project name or description filter.",
        },
        status: {
          type: "string",
          description: "Optional status filter: planning, active, on_hold, completed, archived.",
        },
      },
    },
  },
  {
    name: "get_project_details",
    description:
      "Get details for a specific project including its assigned managers, assigned members, and pending invitations.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project UUID if known." },
        projectName: { type: "string", description: "Project name if projectId is not known." },
      },
    },
  },
  {
    name: "list_tasks",
    description:
      "List or search tickets/tasks in the active workspace. Respects user role permissions.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Optional project UUID filter." },
        projectName: { type: "string", description: "Optional project name filter." },
        status: {
          type: "string",
          description: "Optional status filter: backlog, todo, in-progress, review, done.",
        },
        priority: {
          type: "string",
          description: "Optional priority filter: urgent, high, medium, low.",
        },
        assigneeName: {
          type: "string",
          description: "Optional assignee name or email filter.",
        },
        search: {
          type: "string",
          description: "Optional search text matching title, ID, or assignee.",
        },
      },
    },
  },
  {
    name: "get_task_details",
    description: "Get full details of a specific ticket/issue by ID or title.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Ticket ID (e.g. JIRA-1234abcd or formatted key)." },
        taskTitle: { type: "string", description: "Ticket title if taskId is not known." },
      },
    },
  },
  {
    name: "add_user_to_project",
    description:
      "Add an existing organization user to a project with an optional role (member or manager). Uses the current project from context if user says 'this project'.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        userName: { type: "string", description: "Full name, first name, or display name of the user." },
        userEmail: { type: "string", description: "Email address of the user if provided." },
        projectId: { type: "string", description: "Target project UUID." },
        projectName: { type: "string", description: "Target project name." },
        role: {
          type: "string",
          enum: ["member", "manager"],
          description: "Project role to assign. Defaults to 'member'.",
        },
      },
    },
  },
  {
    name: "remove_user_from_project",
    description:
      "Remove a user from a project. This is a sensitive/destructive action that requires confirmation before executing.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        userName: { type: "string", description: "Full name, first name, or display name of the user." },
        userEmail: { type: "string", description: "Email address of the user if provided." },
        projectId: { type: "string", description: "Target project UUID." },
        projectName: { type: "string", description: "Target project name." },
      },
    },
  },
  {
    name: "assign_ticket",
    description:
      "Assign or reassign a ticket/issue to a workspace user (or 'Unassigned'). Uses the current ticket from context if user says 'this ticket' or 'this issue'.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Ticket ID if known." },
        taskTitle: { type: "string", description: "Ticket title if taskId is not known." },
        assigneeName: {
          type: "string",
          description: "Name of the user to assign, or 'Unassigned'.",
        },
        assigneeEmail: {
          type: "string",
          description: "Email of the user to assign if provided.",
        },
      },
    },
  },
  {
    name: "create_ticket",
    description:
      "Create a new ticket/issue (story, task, bug) in a project, optionally assigning it and setting status, priority, due date, and description.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Ticket title (required)." },
        description: { type: "string", description: "Detailed description of the ticket." },
        type: {
          type: "string",
          enum: ["story", "task", "bug"],
          description: "Ticket type. Defaults to 'task'.",
        },
        priority: {
          type: "string",
          enum: ["urgent", "high", "medium", "low"],
          description: "Ticket priority. Defaults to 'medium'.",
        },
        status: {
          type: "string",
          enum: ["backlog", "todo", "in-progress", "review", "done"],
          description: "Initial ticket status. Defaults to 'todo'.",
        },
        projectId: { type: "string", description: "Target project UUID." },
        projectName: { type: "string", description: "Target project name." },
        assigneeName: { type: "string", description: "Optional user name to assign immediately." },
        assigneeEmail: { type: "string", description: "Optional user email to assign immediately." },
        dueDate: { type: "string", description: "Optional due date (YYYY-MM-DD)." },
        storyPoints: { type: "number", description: "Optional story points (default 1)." },
      },
      required: ["title"],
    },
  },
  {
    name: "change_ticket_status",
    description: "Change the workflow status of an existing ticket.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Ticket ID if known." },
        taskTitle: { type: "string", description: "Ticket title if taskId is not known." },
        status: {
          type: "string",
          enum: ["backlog", "todo", "in-progress", "review", "done"],
          description: "New status for the ticket.",
        },
      },
      required: ["status"],
    },
  },
  {
    name: "update_ticket",
    description:
      "Update fields on an existing ticket such as title, description, priority, type, status, due date, storyPoints, component, or sprint.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Ticket ID if known." },
        taskTitle: { type: "string", description: "Current ticket title to locate the ticket." },
        newTitle: { type: "string", description: "Updated title." },
        description: { type: "string", description: "Updated clean description text." },
        priority: {
          type: "string",
          enum: ["urgent", "high", "medium", "low"],
        },
        type: {
          type: "string",
          enum: ["story", "task", "bug"],
        },
        status: {
          type: "string",
          enum: ["backlog", "todo", "in-progress", "review", "done"],
        },
        dueDate: { type: "string", description: "YYYY-MM-DD or null to clear." },
        assigneeName: { type: "string", description: "Optional new assignee name or 'Unassigned'." },
        assigneeEmail: { type: "string", description: "Optional new assignee email." },
        storyPoints: { type: "number" },
        component: { type: "string" },
        sprint: { type: "string" },
      },
    },
  },
  {
    name: "delete_ticket",
    description:
      "Permanently delete a ticket. Restricted to Owner and Manager. Requires confirmation before executing.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "Ticket ID if known." },
        taskTitle: { type: "string", description: "Ticket title if taskId is not known." },
      },
    },
  },
  {
    name: "create_project",
    description: "Create a new project in the active organization (Owner and Manager only).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Project name (required)." },
        description: { type: "string", description: "Project description." },
        status: {
          type: "string",
          enum: ["planning", "active", "on_hold", "completed", "archived"],
          description: "Initial project status. Defaults to 'active'.",
        },
        startDate: { type: "string", description: "Optional start date (YYYY-MM-DD)." },
        dueDate: { type: "string", description: "Optional due date (YYYY-MM-DD)." },
      },
      required: ["name"],
    },
  },
  {
    name: "update_project",
    description:
      "Update an existing project's name, description, status, start date, or due date (Owner and authorized Manager only).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Target project UUID." },
        projectName: { type: "string", description: "Current project name if projectId is unknown." },
        newName: { type: "string", description: "New project name." },
        description: { type: "string", description: "Updated description." },
        status: {
          type: "string",
          enum: ["planning", "active", "on_hold", "completed", "archived"],
        },
        startDate: { type: "string", description: "YYYY-MM-DD" },
        dueDate: { type: "string", description: "YYYY-MM-DD" },
      },
    },
  },
  {
    name: "delete_project",
    description:
      "Permanently delete a project and its members. Restricted exclusively to Workspace Owner. Requires confirmation before executing.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Target project UUID." },
        projectName: { type: "string", description: "Target project name." },
      },
    },
  },
  {
    name: "invite_user",
    description:
      "Send a workspace or project invitation to an external email address. Sensitive action requiring confirmation before executing.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        email: { type: "string", description: "Invitee email address (required)." },
        fullName: { type: "string", description: "Invitee full name." },
        role: {
          type: "string",
          enum: ["member", "manager"],
          description: "Role to invite as. Only Owners can invite managers.",
        },
        projectId: {
          type: "string",
          description: "Optional project UUID to invite directly to a project.",
        },
        projectName: {
          type: "string",
          description: "Optional project name to invite directly to a project.",
        },
      },
      required: ["email"],
    },
  },
];

/**
 * Resolve caller's active organization membership directly from Supabase.
 */
export async function resolveCallerContext(supabase, user, uiContext = {}) {
  const { data: memberships } = await supabase
    .from("organization_members")
    .select("id, organization_id, role, status, organizations(id, name, slug, owner_id, created_by)")
    .eq("user_id", user.id)
    .eq("status", "active");

  let active = null;
  const preferredOrgId = uiContext?.organizationId;

  if (memberships && memberships.length > 0) {
    active =
      (preferredOrgId &&
        memberships.find(
          (m) => m.organization_id === preferredOrgId || m.organizations?.id === preferredOrgId
        )) ||
      memberships[0];
  }

  if (!active) {
    const { data: createdOrgs } = await supabase
      .from("organizations")
      .select("id, name, slug, owner_id, created_by")
      .eq("created_by", user.id)
      .limit(1);

    if (createdOrgs && createdOrgs.length > 0) {
      active = {
        organization_id: createdOrgs[0].id,
        role: OWNER_ROLE,
        organizations: createdOrgs[0],
      };
    }
  }

  if (!active) {
    return null;
  }

  const orgId = active.organizations?.id || active.organization_id;
  const isOwnerByOrg =
    active.organizations?.owner_id === user.id ||
    active.organizations?.created_by === user.id;

  return {
    userId: user.id,
    userEmail: user.email,
    organizationId: orgId,
    organizationName: active.organizations?.name || "Workspace",
    userRole: isOwnerByOrg ? OWNER_ROLE : active.role || MEMBER_ROLE,
  };
}

async function fetchOrgProjects(supabase, ctx) {
  const { data, error } = await supabase
    .from("projects")
    .select(
      "id, organization_id, name, description, status, start_date, due_date, created_by, created_at, project_members(id, project_id, user_id, role)"
    )
    .eq("organization_id", ctx.organizationId)
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message || "Failed to fetch projects.");

  const projects = data || [];
  if (ctx.userRole === OWNER_ROLE) {
    return projects;
  }

  return projects.filter((p) => {
    if (p.created_by === ctx.userId) return true;
    return (p.project_members || []).some((pm) => pm.user_id === ctx.userId);
  });
}

async function fetchOrgMembers(supabase, ctx) {
  try {
    const { data, error } = await supabase.rpc("get_organization_team_members", {
      p_organization_id: ctx.organizationId,
    });
    if (!error && Array.isArray(data) && data.length > 0) {
      return data.map((m) => ({
        user_id: m.user_id,
        role: m.role,
        full_name: m.full_name || m.email?.split("@")[0] || "Team Member",
        email: m.email || "",
      }));
    }
  } catch (_) {}

  const { data: omRows } = await supabase
    .from("organization_members")
    .select("user_id, role, status")
    .eq("organization_id", ctx.organizationId)
    .eq("status", "active");

  const userIds = (omRows || []).map((r) => r.user_id).filter(Boolean);
  let profileMap = new Map();
  if (userIds.length > 0) {
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, full_name, email")
      .in("id", userIds);
    (profs || []).forEach((p) => profileMap.set(p.id, p));
  }

  return (omRows || []).map((m) => {
    const p = profileMap.get(m.user_id);
    return {
      user_id: m.user_id,
      role: m.role,
      full_name: p?.full_name || p?.email?.split("@")[0] || "Team Member",
      email: p?.email || "",
    };
  });
}

async function fetchOrgTasks(supabase, ctx) {
  let query = supabase
    .from("tasks")
    .select("*")
    .eq("organization_id", ctx.organizationId)
    .order("created_at", { ascending: false });

  if (ctx.userRole === MEMBER_ROLE) {
    query = query.or(`assignee_id.eq.${ctx.userId},created_by.eq.${ctx.userId}`);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message || "Failed to fetch tasks.");
  return (data || []).map((t) => parseIssue(t));
}

async function resolveProject(supabase, ctx, args = {}, uiContext = {}) {
  const projects = await fetchOrgProjects(supabase, ctx);
  if (projects.length === 0) {
    return {
      error: "No accessible projects found in your workspace.",
      needsClarification: false,
    };
  }

  const targetId = args.projectId || (!args.projectName ? uiContext?.projectId : null);
  if (targetId && UUID_REGEX.test(targetId)) {
    const found = projects.find((p) => p.id === targetId);
    if (!found) {
      return {
        error: `Project with ID ${targetId} was not found or you don't have access to it.`,
      };
    }
    return { project: found, projects };
  }

  if (args.projectName) {
    const q = args.projectName.trim().toLowerCase();
    const exact = projects.filter((p) => p.name?.trim().toLowerCase() === q);
    if (exact.length === 1) return { project: exact[0], projects };

    const partial = projects.filter((p) => p.name?.toLowerCase().includes(q));
    if (partial.length === 1) return { project: partial[0], projects };
    if (partial.length > 1) {
      return {
        needsClarification: true,
        error: `Multiple projects match "${args.projectName}": ${partial
          .map((p) => p.name)
          .join(", ")}. Please specify which project.`,
      };
    }
    return {
      needsClarification: true,
      error: `No project named "${args.projectName}" was found. Available projects: ${projects
        .map((p) => p.name)
        .join(", ")}.`,
    };
  }

  if (projects.length === 1) {
    return { project: projects[0], projects };
  }

  return {
    needsClarification: true,
    error: `Please specify which project you mean. Available projects: ${projects
      .map((p) => p.name)
      .join(", ")}.`,
  };
}

async function resolveMember(supabase, ctx, { userId, userName, email } = {}) {
  const members = await fetchOrgMembers(supabase, ctx);

  if (userId) {
    const matched = members.find((m) => m.user_id === userId);
    if (matched) return { member: matched, members };
  }

  if (email) {
    const cleanEmail = email.trim().toLowerCase();
    const matched = members.find((m) => m.email?.trim().toLowerCase() === cleanEmail);
    if (matched) return { member: matched, members };
  }

  if (userName) {
    const q = userName.trim().toLowerCase();
    const exact = members.filter(
      (m) =>
        m.full_name?.trim().toLowerCase() === q ||
        m.email?.trim().toLowerCase() === q ||
        m.email?.split("@")[0]?.toLowerCase() === q
    );
    if (exact.length === 1) return { member: exact[0], members };
    if (exact.length > 1) {
      return {
        needsClarification: true,
        error: `Multiple team members match "${userName}": ${exact
          .map((m) => `${m.full_name} (${m.email})`)
          .join(", ")}. Please specify by full name or email.`,
        members,
      };
    }

    const partial = members.filter(
      (m) =>
        m.full_name?.toLowerCase().includes(q) ||
        m.email?.toLowerCase().includes(q)
    );
    if (partial.length === 1) return { member: partial[0], members };
    if (partial.length > 1) {
      return {
        needsClarification: true,
        error: `Multiple team members match "${userName}": ${partial
          .map((m) => `${m.full_name} (${m.email})`)
          .join(", ")}. Please clarify which one.`,
        members,
      };
    }
  }

  return {
    notFound: true,
    error: `Could not find "${userName || email || "that user"}" in your organization. Available team members: ${
      members.map((m) => `${m.full_name} (${m.email})`).join(", ") || "none"
    }.`,
    members,
  };
}

async function resolveTask(supabase, ctx, args = {}, uiContext = {}) {
  const [tasks, projects] = await Promise.all([
    fetchOrgTasks(supabase, ctx),
    fetchOrgProjects(supabase, ctx),
  ]);

  if (tasks.length === 0) {
    return { error: "No accessible tickets found in your workspace." };
  }

  const targetId = args.taskId || (!args.taskTitle ? uiContext?.issueId : null);
  if (targetId) {
    const cleanId = targetId.trim().toLowerCase();
    const matched = tasks.find((t) => {
      const formattedKey = formatTaskKey(t, projects, t.project_name).toLowerCase();
      return (
        t.id?.toLowerCase() === cleanId ||
        formattedKey === cleanId ||
        t.id?.toLowerCase().endsWith(cleanId)
      );
    });
    if (matched) return { task: matched, tasks, projects };
    if (args.taskId) {
      return { error: `Ticket "${args.taskId}" was not found or you don't have access to it.` };
    }
  }

  if (args.taskTitle) {
    const q = args.taskTitle.trim().toLowerCase();
    const exact = tasks.filter((t) => t.title?.trim().toLowerCase() === q);
    if (exact.length === 1) return { task: exact[0], tasks, projects };

    const partial = tasks.filter((t) => t.title?.toLowerCase().includes(q));
    if (partial.length === 1) return { task: partial[0], tasks, projects };
    if (partial.length > 1) {
      return {
        needsClarification: true,
        error: `Multiple tickets match "${args.taskTitle}": ${partial
          .slice(0, 6)
          .map((t) => `${formatTaskKey(t, projects)}: ${t.title}`)
          .join("; ")}. Please specify the ticket ID or exact title.`,
      };
    }
    return {
      needsClarification: true,
      error: `No ticket matching "${args.taskTitle}" was found.`,
    };
  }

  return {
    needsClarification: true,
    error: "Please specify which ticket you want to update (by ticket ID or title).",
  };
}

function assertProjectManagePermission(ctx, project) {
  if (ctx.userRole === MEMBER_ROLE) {
    throw new Error("Members are not authorized to manage project team members.");
  }
  if (ctx.userRole === MANAGER_ROLE) {
    const isCreator = project.created_by === ctx.userId;
    const isAssigned = (project.project_members || []).some(
      (pm) => pm.user_id === ctx.userId
    );
    if (!isCreator && !isAssigned) {
      throw new Error(
        "Managers can only manage projects they created or are assigned to."
      );
    }
  }
}

/**
 * Execute a Jira tool call using the authenticated user's Supabase client.
 * Sensitive/destructive tools return { requiresConfirmation: true, pendingAction }
 * unless `confirmed === true`.
 */
export async function executeJiraTool({
  supabase,
  callerContext,
  toolName,
  args = {},
  uiContext = {},
  confirmed = false,
}) {
  const ctx = callerContext;

  switch (toolName) {
    case "get_workspace_context": {
      const [projects, members, tasks] = await Promise.all([
        fetchOrgProjects(supabase, ctx),
        fetchOrgMembers(supabase, ctx),
        fetchOrgTasks(supabase, ctx),
      ]);
      const currentProject = uiContext?.projectId
        ? projects.find((p) => p.id === uiContext.projectId) || null
        : null;
      const currentTask = uiContext?.issueId
        ? tasks.find((t) => t.id === uiContext.issueId) || null
        : null;

      return {
        output: {
          currentUser: {
            id: ctx.userId,
            email: ctx.userEmail,
            role: ctx.userRole,
          },
          organization: {
            id: ctx.organizationId,
            name: ctx.organizationName,
          },
          currentPageContext: {
            pathname: uiContext?.pathname || "",
            currentProject: currentProject
              ? { id: currentProject.id, name: currentProject.name }
              : null,
            currentTicket: currentTask
              ? {
                  id: currentTask.id,
                  key: formatTaskKey(currentTask, projects),
                  title: currentTask.title,
                  status: currentTask.status,
                  assignee: currentTask.assignee,
                }
              : null,
          },
          projects: projects.map((p) => ({
            id: p.id,
            name: p.name,
            status: p.status,
            memberCount: (p.project_members || []).length,
          })),
          teamMembers: members,
          recentTasks: tasks.slice(0, 15).map((t) => ({
            id: t.id,
            key: formatTaskKey(t, projects),
            title: t.title,
            status: t.status,
            priority: t.priority,
            assignee: t.assignee || "Unassigned",
            projectName: t.project_name,
          })),
        },
      };
    }

    case "list_projects": {
      let projects = await fetchOrgProjects(supabase, ctx);
      if (args.search) {
        const q = args.search.trim().toLowerCase();
        projects = projects.filter(
          (p) =>
            p.name?.toLowerCase().includes(q) ||
            p.description?.toLowerCase().includes(q)
        );
      }
      if (args.status) {
        const s = args.status.trim().toLowerCase();
        projects = projects.filter((p) => p.status?.toLowerCase() === s);
      }
      return {
        output: {
          count: projects.length,
          projects: projects.map((p) => ({
            id: p.id,
            name: p.name,
            status: p.status,
            description: p.description,
            due_date: p.due_date,
            memberCount: (p.project_members || []).length,
          })),
        },
      };
    }

    case "get_project_details": {
      const resolved = await resolveProject(supabase, ctx, args, uiContext);
      if (resolved.error) return { output: { error: resolved.error } };
      const project = resolved.project;
      const members = await fetchOrgMembers(supabase, ctx);
      const memberMap = new Map(members.map((m) => [m.user_id, m]));

      const assigned = (project.project_members || []).map((pm) => {
        const info = memberMap.get(pm.user_id);
        return {
          userId: pm.user_id,
          role: pm.role,
          fullName: info?.full_name || "Member",
          email: info?.email || "",
        };
      });

      const { data: invites } = await supabase
        .from("project_invitations")
        .select("id, email, full_name, intended_role, status")
        .eq("project_id", project.id)
        .eq("status", "pending");

      return {
        output: {
          id: project.id,
          name: project.name,
          description: project.description,
          status: project.status,
          startDate: project.start_date,
          dueDate: project.due_date,
          assignedMembers: assigned,
          pendingInvitations: invites || [],
        },
      };
    }

    case "list_tasks": {
      const [allTasks, projects] = await Promise.all([
        fetchOrgTasks(supabase, ctx),
        fetchOrgProjects(supabase, ctx),
      ]);
      let filtered = allTasks;

      if (args.projectId) {
        filtered = filtered.filter((t) => t.project_id === args.projectId);
      } else if (args.projectName) {
        const q = args.projectName.trim().toLowerCase();
        filtered = filtered.filter((t) =>
          t.project_name?.toLowerCase().includes(q)
        );
      }

      if (args.status) {
        const s = args.status.trim().toLowerCase();
        filtered = filtered.filter((t) => t.status?.toLowerCase() === s);
      }

      if (args.priority) {
        const p = args.priority.trim().toLowerCase();
        filtered = filtered.filter((t) => t.priority?.toLowerCase() === p);
      }

      if (args.assigneeName) {
        const a = args.assigneeName.trim().toLowerCase();
        filtered = filtered.filter((t) =>
          t.assignee?.toLowerCase().includes(a)
        );
      }

      if (args.search) {
        const s = args.search.trim().toLowerCase();
        filtered = filtered.filter(
          (t) =>
            t.title?.toLowerCase().includes(s) ||
            t.id?.toLowerCase().includes(s) ||
            t.assignee?.toLowerCase().includes(s)
        );
      }

      return {
        output: {
          count: filtered.length,
          tasks: filtered.slice(0, 25).map((t) => ({
            id: t.id,
            key: formatTaskKey(t, projects),
            title: t.title,
            status: t.status,
            priority: t.priority,
            type: t.type,
            assignee: t.assignee || "Unassigned",
            projectId: t.project_id,
            projectName: t.project_name,
            dueDate: t.due_date,
          })),
        },
      };
    }

    case "get_task_details": {
      const resolved = await resolveTask(supabase, ctx, args, uiContext);
      if (resolved.error) return { output: { error: resolved.error } };
      const t = resolved.task;
      return {
        output: {
          id: t.id,
          key: formatTaskKey(t, resolved.projects),
          title: t.title,
          description: t.cleanDescription,
          status: t.status,
          priority: t.priority,
          type: t.type,
          assignee: t.assignee || "Unassigned",
          assigneeId: t.assignee_id,
          projectId: t.project_id,
          projectName: t.project_name,
          dueDate: t.due_date,
          storyPoints: t.storyPoints,
          component: t.component,
          sprint: t.sprint,
        },
      };
    }

    case "add_user_to_project": {
      const projRes = await resolveProject(supabase, ctx, args, uiContext);
      if (projRes.error) return { output: { error: projRes.error } };
      const project = projRes.project;

      try {
        assertProjectManagePermission(ctx, project);
      } catch (err) {
        return { output: { error: err.message } };
      }

      const memRes = await resolveMember(supabase, ctx, {
        userName: args.userName,
        email: args.userEmail,
      });
      if (memRes.error) return { output: { error: memRes.error } };
      const targetUser = memRes.member;

      const alreadyMember = (project.project_members || []).some(
        (pm) => pm.user_id === targetUser.user_id
      );
      if (alreadyMember) {
        return {
          output: {
            alreadyMember: true,
            message: `${targetUser.full_name} is already assigned to project "${project.name}".`,
          },
        };
      }

      const assignedRole =
        args.role === MANAGER_ROLE ? MANAGER_ROLE : MEMBER_ROLE;

      const { data: inserted, error: insertErr } = await supabase
        .from("project_members")
        .insert({
          project_id: project.id,
          user_id: targetUser.user_id,
          role: assignedRole,
          assigned_by: ctx.userId,
          joined_at: new Date().toISOString(),
        })
        .select()
        .single();

      if (insertErr) {
        return {
          output: {
            error:
              insertErr.message ||
              "Permission denied or database error adding user to project.",
          },
        };
      }

      // Clean up any matching pending project invitation for this user
      if (targetUser.email) {
        await supabase
          .from("project_invitations")
          .delete()
          .eq("project_id", project.id)
          .ilike("email", targetUser.email.trim().toLowerCase());
      }

      return {
        executedAction: {
          tool: "add_user_to_project",
          eventNames: ["project-updated"],
          projectId: project.id,
          userId: targetUser.user_id,
          record: inserted,
        },
        output: {
          success: true,
          message: `Added ${targetUser.full_name} (${targetUser.email}) to project "${project.name}" as ${assignedRole}.`,
          project: { id: project.id, name: project.name },
          user: targetUser,
          role: assignedRole,
        },
      };
    }

    case "remove_user_from_project": {
      const projRes = await resolveProject(supabase, ctx, args, uiContext);
      if (projRes.error) return { output: { error: projRes.error } };
      const project = projRes.project;

      try {
        assertProjectManagePermission(ctx, project);
      } catch (err) {
        return { output: { error: err.message } };
      }

      const memRes = await resolveMember(supabase, ctx, {
        userName: args.userName,
        email: args.userEmail,
      });
      if (memRes.error) return { output: { error: memRes.error } };
      const targetUser = memRes.member;

      if (targetUser.role === OWNER_ROLE) {
        return {
          output: {
            error: "Cannot remove the Workspace Owner from a project.",
          },
        };
      }

      const isInProject = (project.project_members || []).some(
        (pm) => pm.user_id === targetUser.user_id
      );
      if (!isInProject) {
        return {
          output: {
            error: `${targetUser.full_name} is not currently a member of project "${project.name}".`,
          },
        };
      }

      if (!confirmed) {
        return {
          requiresConfirmation: true,
          pendingAction: {
            id: `confirm_${Date.now()}`,
            toolName: "remove_user_from_project",
            args: {
              projectId: project.id,
              projectName: project.name,
              userId: targetUser.user_id,
              userName: targetUser.full_name,
              userEmail: targetUser.email,
            },
            title: "Remove Member from Project",
            summary: `Remove ${targetUser.full_name} (${targetUser.email}) from project "${project.name}".`,
            warning:
              "They will lose access to this project and any tasks assigned to them in this project will be unassigned.",
          },
        };
      }

      const { error: delErr } = await supabase
        .from("project_members")
        .delete()
        .eq("project_id", project.id)
        .eq("user_id", targetUser.user_id);

      if (delErr) {
        return {
          output: {
            error: delErr.message || "Failed to remove user from project.",
          },
        };
      }

      if (targetUser.email) {
        await supabase
          .from("project_invitations")
          .delete()
          .eq("project_id", project.id)
          .ilike("email", targetUser.email.trim().toLowerCase());
      }

      await supabase
        .from("tasks")
        .update({ assignee_id: null })
        .eq("project_id", project.id)
        .eq("assignee_id", targetUser.user_id);

      return {
        executedAction: {
          tool: "remove_user_from_project",
          eventNames: ["project-updated", "workgrid-task-updated"],
          projectId: project.id,
          userId: targetUser.user_id,
        },
        output: {
          success: true,
          message: `Removed ${targetUser.full_name} from project "${project.name}".`,
        },
      };
    }

    case "assign_ticket": {
      const taskRes = await resolveTask(supabase, ctx, args, uiContext);
      if (taskRes.error) return { output: { error: taskRes.error } };
      const task = taskRes.task;

      if (ctx.userRole === MEMBER_ROLE) {
        return {
          output: {
            error:
              "Members cannot reassign tickets to other users. Only owners and managers can assign tickets.",
          },
        };
      }

      let assigneeName = "Unassigned";
      let assigneeId = null;

      if (
        args.assigneeName?.trim().toLowerCase() !== "unassigned" &&
        (args.assigneeName || args.assigneeEmail)
      ) {
        const memRes = await resolveMember(supabase, ctx, {
          userName: args.assigneeName,
          email: args.assigneeEmail,
        });
        if (memRes.error) return { output: { error: memRes.error } };
        assigneeName = memRes.member.full_name;
        assigneeId = memRes.member.user_id;
      }

      const { data: updated, error: updErr } = await supabase
        .from("tasks")
        .update({
          assignee: assigneeName,
          assignee_id: assigneeId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", task.id)
        .select()
        .single();

      if (updErr) {
        return {
          output: { error: updErr.message || "Failed to assign ticket." },
        };
      }

      const key = formatTaskKey(updated, taskRes.projects);
      return {
        executedAction: {
          tool: "assign_ticket",
          eventNames: ["workgrid-task-updated"],
          task: parseIssue(updated),
        },
        output: {
          success: true,
          message: `Assigned ticket ${key} ("${updated.title}") to ${assigneeName}.`,
          ticket: {
            id: updated.id,
            key,
            title: updated.title,
            assignee: updated.assignee,
            assignee_id: updated.assignee_id,
          },
        },
      };
    }

    case "create_ticket": {
      if (!args.title?.trim()) {
        return {
          output: { error: "A ticket title is required to create a ticket." },
        };
      }

      let targetProject = null;
      if (args.projectId || args.projectName || uiContext?.projectId) {
        const projRes = await resolveProject(supabase, ctx, args, uiContext);
        if (projRes.error && (args.projectId || args.projectName)) {
          return { output: { error: projRes.error } };
        }
        targetProject = projRes.project || null;
      } else {
        const projects = await fetchOrgProjects(supabase, ctx);
        if (projects.length === 1) targetProject = projects[0];
      }

      let assigneeName = "Unassigned";
      let assigneeId = null;
      if (args.assigneeName || args.assigneeEmail) {
        const memRes = await resolveMember(supabase, ctx, {
          userName: args.assigneeName,
          email: args.assigneeEmail,
        });
        if (memRes.error) return { output: { error: memRes.error } };
        assigneeName = memRes.member.full_name;
        assigneeId = memRes.member.user_id;
      }

      const requestedStatus = args.status || "todo";
      const dbStatus = requestedStatus === "backlog" ? "todo" : requestedStatus;
      const validType = ["story", "task", "bug"].includes(args.type)
        ? args.type
        : "task";
      const validPriority = ["urgent", "high", "medium", "low"].includes(
        args.priority
      )
        ? args.priority
        : "medium";
      const finalProjectName = targetProject?.name || "Main Project";
      const finalProjectId = targetProject?.id || null;

      const meta = {
        projectId: finalProjectId,
        projectName: finalProjectName,
        status: requestedStatus,
        storyPoints: Number(args.storyPoints) || 1,
        component: "Frontend",
        sprint: "Sprint 1 (Active)",
      };
      const cleanDesc = (args.description || "").trim();
      const fullDesc = cleanDesc
        ? `${cleanDesc}\n\n<!--wg_meta:${JSON.stringify(meta)}-->`
        : `<!--wg_meta:${JSON.stringify(meta)}-->`;

      const { data: created, error: createErr } = await supabase
        .from("tasks")
        .insert({
          organization_id: ctx.organizationId,
          project_id: finalProjectId,
          project_name: finalProjectName,
          title: args.title.trim(),
          description: fullDesc,
          status: dbStatus,
          priority: validPriority,
          type: validType,
          assignee: assigneeName,
          assignee_id: assigneeId,
          due_date: args.dueDate || null,
          created_by: ctx.userId,
        })
        .select()
        .single();

      if (createErr) {
        return {
          output: { error: createErr.message || "Failed to create ticket." },
        };
      }

      const parsed = parseIssue({ ...created, status: requestedStatus });
      const key = formatTaskKey(parsed, targetProject ? [targetProject] : []);

      return {
        executedAction: {
          tool: "create_ticket",
          eventNames: ["workgrid-task-created"],
          task: parsed,
        },
        output: {
          success: true,
          message: `Created ${validType} ${key} ("${parsed.title}") in "${finalProjectName}".`,
          ticket: {
            id: parsed.id,
            key,
            title: parsed.title,
            status: parsed.status,
            priority: parsed.priority,
            type: parsed.type,
            assignee: parsed.assignee,
            projectName: finalProjectName,
          },
        },
      };
    }

    case "change_ticket_status":
    case "update_ticket": {
      const taskRes = await resolveTask(supabase, ctx, args, uiContext);
      if (taskRes.error) return { output: { error: taskRes.error } };
      const existing = taskRes.task;

      if (
        ctx.userRole === MEMBER_ROLE &&
        existing.assignee_id !== ctx.userId &&
        existing.created_by !== ctx.userId
      ) {
        return {
          output: {
            error: "Members can only update tickets assigned to or created by them.",
          },
        };
      }

      let meta = {};
      const rawDesc = existing.description || "";
      const match = rawDesc.match(/<!--wg_meta:([\s\S]*?)-->/);
      if (match) {
        try {
          meta = JSON.parse(match[1]);
        } catch (_) {}
      }

      const nextStatus = args.status || existing.status || "todo";
      meta.status = nextStatus;
      if (args.storyPoints !== undefined) meta.storyPoints = args.storyPoints;
      if (args.component !== undefined) meta.component = args.component;
      if (args.sprint !== undefined) meta.sprint = args.sprint;

      const baseCleanDesc =
        args.description !== undefined
          ? args.description.trim()
          : (existing.cleanDescription || "").trim();
      const newDesc = baseCleanDesc
        ? `${baseCleanDesc}\n\n<!--wg_meta:${JSON.stringify(meta)}-->`
        : `<!--wg_meta:${JSON.stringify(meta)}-->`;

      const dbPayload = {
        description: newDesc,
        updated_at: new Date().toISOString(),
      };

      if (args.newTitle?.trim()) dbPayload.title = args.newTitle.trim();
      if (args.status) {
        dbPayload.status = args.status === "backlog" ? "todo" : args.status;
      }
      if (args.priority && ["urgent", "high", "medium", "low"].includes(args.priority)) {
        dbPayload.priority = args.priority;
      }
      if (args.type && ["story", "task", "bug"].includes(args.type)) {
        dbPayload.type = args.type;
      }
      if (args.dueDate !== undefined) {
        dbPayload.due_date = args.dueDate || null;
      }

      if (args.assigneeName || args.assigneeEmail) {
        if (ctx.userRole === MEMBER_ROLE) {
          return {
            output: {
              error: "Members are not permitted to reassign tickets.",
            },
          };
        }
        if (args.assigneeName?.trim().toLowerCase() === "unassigned") {
          dbPayload.assignee = "Unassigned";
          dbPayload.assignee_id = null;
        } else {
          const memRes = await resolveMember(supabase, ctx, {
            userName: args.assigneeName,
            email: args.assigneeEmail,
          });
          if (memRes.error) return { output: { error: memRes.error } };
          dbPayload.assignee = memRes.member.full_name;
          dbPayload.assignee_id = memRes.member.user_id;
        }
      }

      const { data: updated, error: updErr } = await supabase
        .from("tasks")
        .update(dbPayload)
        .eq("id", existing.id)
        .select()
        .single();

      if (updErr) {
        return {
          output: { error: updErr.message || "Failed to update ticket." },
        };
      }

      const parsed = parseIssue({ ...updated, status: nextStatus });
      const key = formatTaskKey(parsed, taskRes.projects);
      return {
        executedAction: {
          tool: toolName,
          eventNames: ["workgrid-task-updated"],
          task: parsed,
        },
        output: {
          success: true,
          message: `Updated ticket ${key} ("${parsed.title}") — status: ${parsed.status}, priority: ${parsed.priority}, assignee: ${parsed.assignee}.`,
          ticket: {
            id: parsed.id,
            key,
            title: parsed.title,
            status: parsed.status,
            priority: parsed.priority,
            assignee: parsed.assignee,
          },
        },
      };
    }

    case "delete_ticket": {
      if (ctx.userRole === MEMBER_ROLE) {
        return {
          output: {
            error:
              "Members cannot delete tickets. Action is restricted to owners and managers.",
          },
        };
      }

      const taskRes = await resolveTask(supabase, ctx, args, uiContext);
      if (taskRes.error) return { output: { error: taskRes.error } };
      const task = taskRes.task;
      const key = formatTaskKey(task, taskRes.projects);

      if (!confirmed) {
        return {
          requiresConfirmation: true,
          pendingAction: {
            id: `confirm_${Date.now()}`,
            toolName: "delete_ticket",
            args: { taskId: task.id, taskTitle: task.title },
            title: "Delete Ticket",
            summary: `Permanently delete ticket ${key} ("${task.title}").`,
            warning: "This action cannot be undone.",
          },
        };
      }

      const { error: delErr } = await supabase
        .from("tasks")
        .delete()
        .eq("id", task.id);

      if (delErr) {
        return {
          output: { error: delErr.message || "Failed to delete ticket." },
        };
      }

      return {
        executedAction: {
          tool: "delete_ticket",
          eventNames: ["workgrid-task-updated"],
          deletedTaskId: task.id,
        },
        output: {
          success: true,
          message: `Deleted ticket ${key} ("${task.title}").`,
        },
      };
    }

    case "create_project": {
      if (ctx.userRole === MEMBER_ROLE) {
        return {
          output: {
            error: "Members are not authorized to create projects.",
          },
        };
      }
      if (!args.name?.trim()) {
        return { output: { error: "Project name is required." } };
      }

      const validStatus = [
        "planning",
        "active",
        "on_hold",
        "completed",
        "archived",
      ].includes(args.status)
        ? args.status
        : "active";

      const { data: created, error: createErr } = await supabase
        .from("projects")
        .insert({
          organization_id: ctx.organizationId,
          name: args.name.trim(),
          description: (args.description || "").trim(),
          status: validStatus,
          start_date: args.startDate || null,
          due_date: args.dueDate || null,
          created_by: ctx.userId,
        })
        .select()
        .single();

      if (createErr) {
        return {
          output: { error: createErr.message || "Failed to create project." },
        };
      }

      await supabase.from("project_members").insert({
        project_id: created.id,
        user_id: ctx.userId,
        role: MANAGER_ROLE,
        assigned_by: ctx.userId,
        joined_at: new Date().toISOString(),
      });

      return {
        executedAction: {
          tool: "create_project",
          eventNames: ["project-created"],
          project: created,
        },
        output: {
          success: true,
          message: `Created project "${created.name}" (${created.status}).`,
          project: created,
        },
      };
    }

    case "update_project": {
      const projRes = await resolveProject(supabase, ctx, args, uiContext);
      if (projRes.error) return { output: { error: projRes.error } };
      const project = projRes.project;

      try {
        assertProjectManagePermission(ctx, project);
      } catch (err) {
        return { output: { error: err.message } };
      }

      const updates = { updated_at: new Date().toISOString() };
      if (args.newName?.trim()) updates.name = args.newName.trim();
      if (args.description !== undefined) updates.description = args.description;
      if (
        args.status &&
        ["planning", "active", "on_hold", "completed", "archived"].includes(
          args.status
        )
      ) {
        updates.status = args.status;
      }
      if (args.startDate !== undefined) updates.start_date = args.startDate || null;
      if (args.dueDate !== undefined) updates.due_date = args.dueDate || null;

      const { data: updated, error: updErr } = await supabase
        .from("projects")
        .update(updates)
        .eq("id", project.id)
        .select()
        .single();

      if (updErr) {
        return {
          output: { error: updErr.message || "Failed to update project." },
        };
      }

      return {
        executedAction: {
          tool: "update_project",
          eventNames: ["project-updated"],
          project: updated,
        },
        output: {
          success: true,
          message: `Updated project "${updated.name}" (status: ${updated.status}).`,
          project: updated,
        },
      };
    }

    case "delete_project": {
      if (ctx.userRole !== OWNER_ROLE) {
        return {
          output: {
            error:
              "Only the Workspace Owner can delete a project. Managers and members are not authorized.",
          },
        };
      }

      const projRes = await resolveProject(supabase, ctx, args, uiContext);
      if (projRes.error) return { output: { error: projRes.error } };
      const project = projRes.project;

      if (!confirmed) {
        return {
          requiresConfirmation: true,
          pendingAction: {
            id: `confirm_${Date.now()}`,
            toolName: "delete_project",
            args: { projectId: project.id, projectName: project.name },
            title: "Delete Project",
            summary: `Permanently delete project "${project.name}" and its project memberships.`,
            warning: "This action cannot be undone.",
          },
        };
      }

      const { error: delErr } = await supabase
        .from("projects")
        .delete()
        .eq("id", project.id);

      if (delErr) {
        return {
          output: { error: delErr.message || "Failed to delete project." },
        };
      }

      return {
        executedAction: {
          tool: "delete_project",
          eventNames: ["project-deleted"],
          deletedProjectId: project.id,
        },
        output: {
          success: true,
          message: `Deleted project "${project.name}".`,
        },
      };
    }

    case "invite_user": {
      if (ctx.userRole === MEMBER_ROLE) {
        return {
          output: {
            error: "Members are not authorized to send invitations.",
          },
        };
      }

      const cleanEmail = args.email?.trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return {
          output: { error: "Please provide a valid email address to invite." },
        };
      }

      const role = args.role === MANAGER_ROLE ? MANAGER_ROLE : MEMBER_ROLE;
      if (role === MANAGER_ROLE && ctx.userRole !== OWNER_ROLE) {
        return {
          output: {
            error:
              "Only the Workspace Owner can invite managers. Managers can only invite members.",
          },
        };
      }

      let targetProject = null;
      if (args.projectId || args.projectName) {
        const projRes = await resolveProject(supabase, ctx, args, uiContext);
        if (projRes.error) return { output: { error: projRes.error } };
        targetProject = projRes.project;
      }

      const cleanName =
        args.fullName?.trim() || cleanEmail.split("@")[0] || "Teammate";

      if (!confirmed) {
        return {
          requiresConfirmation: true,
          pendingAction: {
            id: `confirm_${Date.now()}`,
            toolName: "invite_user",
            args: {
              email: cleanEmail,
              fullName: cleanName,
              role,
              projectId: targetProject?.id || null,
              projectName: targetProject?.name || null,
            },
            title: "Send Invitation",
            summary: targetProject
              ? `Invite ${cleanName} (${cleanEmail}) to project "${targetProject.name}" as ${role}.`
              : `Invite ${cleanName} (${cleanEmail}) to workspace "${ctx.organizationName}" as ${role}.`,
            warning: "An active pending invitation will be created for this email.",
          },
        };
      }

      const token = generateInvitationToken();
      const tokenHash = await hashToken(token);
      const expiresAt = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000
      ).toISOString();

      if (targetProject) {
        const { error: piErr } = await supabase
          .from("project_invitations")
          .insert({
            organization_id: ctx.organizationId,
            project_id: targetProject.id,
            email: cleanEmail,
            full_name: cleanName,
            intended_role: role,
            invitation_token_hash: tokenHash,
            status: "pending",
            invited_by: ctx.userId,
            expires_at: expiresAt,
          });
        if (piErr) {
          return {
            output: {
              error: piErr.message || "Failed to create project invitation.",
            },
          };
        }
      }

      const reqTable =
        role === MANAGER_ROLE ? "request_manager" : "request_member";
      const { error: reqErr } = await supabase.from(reqTable).insert({
        organization_id: ctx.organizationId,
        email: cleanEmail,
        full_name: cleanName,
        role,
        invitation_token_hash: tokenHash,
        status: "pending",
        invited_by: ctx.userId,
        requested_by: ctx.userId,
        expires_at: expiresAt,
      });

      if (reqErr && !targetProject) {
        return {
          output: { error: reqErr.message || "Failed to create invitation." },
        };
      }

      return {
        executedAction: {
          tool: "invite_user",
          eventNames: ["project-updated", "invitation-deleted"],
        },
        output: {
          success: true,
          message: targetProject
            ? `Sent project invitation to ${cleanName} (${cleanEmail}) for "${targetProject.name}" as ${role}.`
            : `Sent workspace invitation to ${cleanName} (${cleanEmail}) as ${role}.`,
        },
      };
    }

    default:
      return { output: { error: `Unknown tool: ${toolName}` } };
  }
}

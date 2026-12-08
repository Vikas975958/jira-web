# WorkGrid — Project Architecture & Technical Presentation

> **Application Name:** WorkGrid (`project_setup` v0.1.0)  
> **Domain:** Agile Project Management, Sprint Planning & Issue Tracking Platform  
> **Stack:** Next.js 15 (App Router) · React 19 · Tailwind CSS v4 · Ant Design 5 · Redux Toolkit & Redux Persist · Supabase (Auth, PostgreSQL, RLS, RPC, Edge Functions)

---

## Slide 1: Project Overview & Purpose

### What is WorkGrid?
**WorkGrid** is a multi-tenant agile project management and issue-tracking web application (Jira-inspired) built with Next.js and Supabase. It enables software teams to organize work inside isolated workspaces (**Organizations**), manage **Projects** and **Team Members**, track **Issues / Tasks** across a Kanban workflow, and enforce strict **Role-Based Access Control (RBAC)** across Owners, Managers, and Members.

### Core Objectives
- **Multi-Tenant Workspace Isolation:** Each organization maintains isolated projects, members, tasks, and invitations enforced via PostgreSQL Row Level Security (RLS).
- **Hierarchical Role-Based Access:** Clear separation of capabilities across **Workspace Owner** (`owner`), **Manager** (`manager`), and **Team Member** (`member`).
- **Streamlined Onboarding & Invitations:** Cryptographically hashed (`SHA-256`) token invitations for both organization-level roles and project-level assignments, supporting both new signups and already-registered users.
- **Agile Issue & Kanban Management:** Full lifecycle tracking (`Backlog`, `To Do`, `In Progress`, `In Review`, `Done`) with rich issue metadata (story points, subtasks, comments, labels, components, external links, Git branch suggestions).
- **Resilient Client Experience:** Request deduplication, 60-second in-memory TTL caching across service layers, and `localStorage` fallbacks for zero-crash resilience.

---

## Slide 2: Technologies & Libraries Used

| Category | Technology / Package | Version (from `package.json`) | Purpose in WorkGrid |
| :--- | :--- | :--- | :--- |
| **Framework** | `next` (App Router + Turbopack) | `15.3.4` | Routing, SSR/CSR hybrid pages, Edge Middleware |
| **UI Library** | `react`, `react-dom` | `^19.0.0` | Component rendering & hooks |
| **Styling** | `tailwindcss`, `@tailwindcss/postcss` | `^4` | Utility-first styling & custom theme tokens |
| **Component Kit** | `antd`, `@ant-design/icons` | `^5.26.2` / `^6.3.4` | `Select`, `DatePicker`/`RangePicker`, `ConfigProvider` |
| **Icons** | `react-icons` | `^5.5.0` | Feather (`fi`) and Lucide (`lu`) icon sets |
| **State Management** | `@reduxjs/toolkit`, `react-redux`, `redux-persist` | `^2.8.2` / `^9.2.0` / `^6.0.0` | Persisted authentication & user profile state |
| **Backend & DB** | `@supabase/supabase-js` | `^2.117.2` | Auth, PostgreSQL queries, RPCs, Edge Functions |
| **HTTP & Cookies** | `axios`, `js-cookie` | `^1.10.0` / `^3.0.5` | Auth session token cookies (`token`) for middleware |
| **Notifications** | `react-toastify` | `^11.0.5` | Toast notifications (configured in `StoreProvider`) |
| **Linting** | `eslint`, `eslint-config-next` | `^9` / `15.3.4` | Code quality & Next.js lint rules |

---

## Slide 3: System Architecture & Folder Structure

### High-Level Architecture

```mermaid
flowchart TB
    Browser["Browser / React 19 UI"]
    MW["Next.js Edge Middleware (src/middleware.js)"]
    Providers["StoreProvider (Redux + Persist + AntD ConfigProvider)"]
    Ctx["OrganizationContext & SidebarContext"]
    Hooks["Custom Hooks (useAuth, useProfiles, useDebounce)"]
    Services["Service Layer (auth, organization, project, task, profile)"]
    SupaAuth["Supabase Auth (JWT + Cookies)"]
    SupaDB["Supabase PostgreSQL (Tables + RLS + Security Definer RPCs)"]
    EdgeFn["Supabase Edge Function (invite-user)"]

    Browser --> MW
    MW --> Providers --> Ctx --> Hooks --> Services
    Services --> SupaAuth
    Services --> SupaDB
    EdgeFn --> SupaAuth
```

### Folder Structure (`src/` & `supabase/`)

```text
jira-web/
├── next.config.mjs                 # Next.js configuration
├── package.json                    # Dependencies and npm scripts (dev, build, start, lint)
├── src/
│   ├── middleware.js               # Route protection via 'token' cookie
│   ├── app/
│   │   ├── layout.jsx              # Root layout (Geist, Geist_Mono, Playfair fonts + StoreProvider)
│   │   ├── page.jsx                # Root route (redirects to /signin)
│   │   ├── globals.css             # Global Tailwind v4 & utility classes
│   │   ├── (public)/               # Public routes
│   │   │   ├── layout.jsx
│   │   │   ├── signin/page.jsx     # Sign-in page
│   │   │   └── signup/page.jsx     # Registration & invitation token signup page
│   │   └── (private)/              # Protected routes (wrapped in PrivateLayout)
│   │       ├── layout.jsx          # OrganizationProvider + SidebarProvider + Header + Sidebar
│   │       ├── dashboard/
│   │       │   ├── page.jsx        # Role-aware Dashboard (Owner/Manager/Member/No-Org)
│   │       │   └── create-organization/page.jsx  # Organization onboarding wizard
│   │       ├── projects/
│   │       │   ├── page.jsx        # Paginated project directory & pinning
│   │       │   └── [id]/page.jsx   # Project details, team assignment & external invites
│   │       ├── tasks/
│   │       │   ├── page.jsx        # Kanban board, list view, filters & quick-create
│   │       │   └── [id]/page.jsx   # Task route
│   │       ├── issues/
│   │       │   ├── create/page.jsx # Full issue creation page
│   │       │   └── [id]/
│   │       │       ├── page.jsx    # Issue details, subtasks, comments, links & branch helper
│   │       │       └── edit/page.jsx # Issue editing page
│   │       ├── team/page.jsx       # Team directory, leadership & pending invitations
│   │       └── settings/page.jsx   # Organization & user profile settings
│   ├── components/                 # Reusable UI, modals, Header, Sidebar, skeletons
│   │   ├── profiles/               # AddProfileModal, ProfileFilters, ProfilesTable
│   │   └── ui/Button.jsx
│   ├── context/
│   │   ├── OrganizationContext.jsx # Active workspace & members context
│   │   └── SidebarContext.jsx      # Sidebar collapse & mobile drawer state
│   ├── hooks/
│   │   ├── useAuth.js              # signUp, signIn, signOut orchestration
│   │   ├── useDebounce.js          # Debounce hook (400ms search optimization)
│   │   └── useProfiles.js          # Profiles fetching hook
│   ├── lib/
│   │   └── supabaseconfig.js       # Supabase client initialization
│   ├── providers/
│   │   └── StoreProvider.jsx       # Redux Provider, PersistGate, AntD Theme, ToastContainer
│   ├── services/                   # Data access, caching & RPC wrappers
│   │   ├── auth.service.js
│   │   ├── organization.service.js
│   │   ├── profile.service.js
│   │   ├── project.service.js
│   │   └── task.service.js
│   ├── store/                      # Redux Toolkit + Redux Persist
│   │   ├── index.js
│   │   ├── actions.js
│   │   ├── rootReducer.js
│   │   └── slices/authSlices.js
│   └── utils/                      # Constants, token hashing, issue parsing, pinning
└── supabase/
    ├── functions/invite-user/index.ts  # Deno Edge Function for email invitations
    └── migrations/                     # 001 through 017 SQL schema, RLS & RPC migrations
```

---

## Slide 4: Key Features & Functionality

### 1. Role-Based Dashboards (`src/app/(private)/dashboard/page.jsx`)
- **No-Organization View (`NoOrganizationView`):** Shown to newly signed-up users without a workspace; displays pending invitations (`PendingInvitationsBanner`) to accept immediately or a button to create a new organization.
- **Member View (`MemberTasksView`):** Displays pending workspace/project invitations, workspace leadership cards (Owner & Reporting Manager), assigned tasks with status updates, assigned projects, and team directory.
- **Owner & Manager View (`OrganizationDashboardContent`):** Provides KPI summary cards, project directory with pagination, manager/member listings, pending invitation requests (`All Types`, `Members`, `Managers` filters), and organization details (Owner only).

### 2. Project Management (`/projects`, `/projects/[id]`)
- **Paginated & Searchable Directory:** Server-side pagination, status filtering (`planning`, `active`, `on_hold`, `completed`, `archived`), and debounced search (`useDebounce`).
- **Sidebar Project Pinning (`src/utils/pinnedProjects.js`):** Users can pin/unpin projects per organization and user ID in `localStorage`, synced in real time across components via `project-pinned-updated` custom events.
- **Project Team & Invitations (`/projects/[id]`):** Assign existing organization members or invite external teammates directly to a project with an intended project role (`member` or `manager`) and shareable signup link.

### 3. Agile Kanban Board & Issue Management (`/tasks`, `/issues/create`, `/issues/[id]`, `/issues/[id]/edit`)
- **5-Column Kanban Workflow:** `Backlog` (`backlog`), `To Do` (`todo`), `In Progress` (`in-progress`), `In Review` (`review`), and `Done` (`done`) (`backlog` maps safely to `todo` in the DB check constraint while preserving client status).
- **Rich Issue Metadata (`src/utils/issueHelper.js`):** Serializes and parses structured metadata inside issue descriptions—supporting **Issue Types** (`Story`, `Task`, `Bug`, `Epic`, `Improvement`), **Priorities** (`Urgent`, `High`, `Medium`, `Low`), **Story Points**, **Labels**, **Components**, **Subtasks**, **Comments**, **External Links**, and **Git Branch Name generation**.
- **Dynamic Ticket Keys (`formatTaskKey`):** Formats keys from project names (e.g., `ADLAVAGE-bb78aae4`).

### 4. Global Navigation, Search & Notifications (`Header.jsx` & `Sidebar.jsx`)
- **Keyboard-Driven Global Search (`Ctrl+K` / `/`):** Debounced backend search across projects, issues/tasks, team members, and quick navigation pages; supports `G+D`, `G+T`, `G+P` shortcuts.
- **Notification Bell:** Surfaces pending workspace/project invitations alongside overdue and recently updated tasks.

### 5. Team & Settings Management (`/team`, `/settings`)
- **Team Page:** Displays leadership hierarchy, member directory, and pending member/manager invitation records with role-enforced visibility.
- **Settings Page:** Allows workspace owners to configure organization metadata (name, slug, industry, company size, address, timezone, currency) and users to update their own profile.

---

## Slide 5: Authentication & Authorization Flow

### 1. Edge Route Protection (`src/middleware.js`)
- Inspects the `token` cookie on incoming requests:
  - **Unauthenticated users** hitting `/`, `/dashboard`, `/projects`, `/tasks`, `/issues`, `/team`, or `/settings` are redirected to `/signin`.
  - **Authenticated users** visiting `/`, `/signin`, or `/signup` are redirected to `/dashboard`.

### 2. Sign Up & Invitation Verification Flow

```mermaid
sequenceDiagram
    participant Admin as Owner / Manager
    participant App as WorkGrid Frontend
    participant DB as Supabase DB (RPC & Tables)
    participant Invited as Invited User (/signup or /signin)

    Admin->>App: Send Invite (Member / Manager / Project)
    App->>App: generateInvitationToken() + hashToken() [SHA-256]
    App->>DB: Store hash in request_member / request_manager / project_invitations
    App-->>Admin: Generate /signup?role=...&token=... link

    alt New User via Invite Link
        Invited->>App: Open /signup?role=...&token=...
        App->>DB: verifyInvitationToken() checks hash, status & expiry
        Invited->>App: Submit signup form
        App->>DB: auth.signUp() -> Trigger handle_new_user() creates profile
        App->>DB: RPC accept_invitation / accept_project_invitation
    else Existing User Logs In
        Invited->>App: Sign in on /signin -> redirect /dashboard
        App->>DB: syncUserWithPendingRequests() + getUserPendingInvitations()
        App-->>Invited: Show PendingInvitationsBanner on Dashboard & Header
        Invited->>App: Click "Accept & Join"
        App->>DB: RPC accept_invitation / accept_project_invitation
    end
```

### 3. Role-Based Authorization Matrix

| Capability | `owner` | `manager` | `member` |
| :--- | :---: | :---: | :---: |
| Create / Update / Delete Organization | Yes | No | No |
| Invite Managers | Yes | No | No |
| Invite / Remove Members | Yes | Yes (own invited) | No |
| Create / Edit Projects | Yes | Yes | No |
| Delete Projects | Yes | No | No |
| View All Org Tasks & Projects | Yes | Yes (assigned/created projects) | Assigned/created only |
| View Owner Private Profile Details | Yes | Masked (`[Protected Owner Account]`) | Restricted |

---

## Slide 6: Database Structure & Relationships

Defined across `supabase/migrations/001` through `017` using PostgreSQL with Row Level Security (RLS):

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "1:1 (trigger handle_new_user)"
    ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : "has members"
    AUTH_USERS ||--o{ ORGANIZATION_MEMBERS : "belongs to"
    ORGANIZATIONS ||--o{ REQUEST_MEMBER : "member invites"
    ORGANIZATIONS ||--o{ REQUEST_MANAGER : "manager invites"
    ORGANIZATIONS ||--o{ PROJECTS : "owns"
    PROJECTS ||--o{ PROJECT_MEMBERS : "assigned team"
    AUTH_USERS ||--o{ PROJECT_MEMBERS : "participates"
    PROJECTS ||--o{ PROJECT_INVITATIONS : "project invites"
    ORGANIZATIONS ||--o{ TASKS : "contains"
    PROJECTS ||--o{ TASKS : "tracks (project_id)"
    AUTH_USERS ||--o{ TASKS : "assigned / created_by"
```

### Core Tables
1. **`public.profiles`**: `id` (FK `auth.users`), `full_name`, `email`, `phone`, `role` (default `'owner'`), `department`, `employee_type`, `job_title`, `company_name`, `organization_id`, `team_id`, `manager_id`, `profile_photo`. Auto-populated via `on_auth_user_created` trigger (`handle_new_user`).
2. **`public.organizations`**: `id`, `name`, `slug` (unique), `logo_url`, `email`, `phone`, `website`, `industry`, `company_size`, `description`, `address`/`city`/`state`/`country`/`postal_code`, `timezone`, `currency`, `status`, `created_by`, `owner_id`.
3. **`public.organization_members`**: `id`, `organization_id`, `user_id`, `role` (`owner`/`manager`/`member`), `status`, `created_by`, `invited_by`, `joined_at`. Unique constraint `(organization_id, user_id)`.
4. **`public.request_member` & `public.request_manager`**: `id`, `organization_id`, `full_name`, `email`, `message`, `role`, `status` (`pending`, `accepted`, `approved`, `rejected`, `expired`), `invited_by`, `requested_by`, `invitation_token_hash`, `expires_at`, `accepted_by`.
5. **`public.projects`**: `id`, `organization_id`, `name`, `description`, `status` (`planning`, `active`, `on_hold`, `completed`, `archived`), `start_date`, `due_date`, `created_by`.
6. **`public.project_members`**: `id`, `project_id`, `user_id`, `role` (`manager`/`member`), `assigned_by`, `joined_at`. Unique constraint `(project_id, user_id)`.
7. **`public.project_invitations`**: `id`, `organization_id`, `project_id`, `email`, `full_name`, `intended_role`, `invitation_token_hash`, `status` (`pending`, `accepted`, `expired`, `canceled`), `invited_by`, `expires_at`, `accepted_by`, `accepted_at`.
8. **`public.tasks`**: `id` (`TEXT` e.g. `JIRA-xxxxxxxx` or project-prefixed), `organization_id`, `project_id` (FK `projects`), `title`, `description`, `status` (`todo`, `in-progress`, `review`, `done`), `priority` (`urgent`, `high`, `medium`, `low`), `type` (`story`, `task`, `bug`), `project_name`, `due_date`, `assignee`, `assignee_id`, `created_by`.

### Key Security Definer RPCs & RLS Helpers
- `get_user_org_ids(u_id)` & `is_org_admin(org_id, u_id)` & `is_org_owner(org_id, u_id)`: Prevent infinite RLS recursion on `organizations` and `organization_members`.
- `get_user_org_role(p_org_id, p_user_id)` & `is_user_in_project(p_project_id, p_user_id)`: Scope project & member visibility.
- `get_organization_team_members(p_organization_id)` & `get_safe_organization_members(p_organization_id)`: Safely join member names/emails while protecting owner privacy from managers.
- `accept_invitation(...)` & `accept_project_invitation(...)`: Atomically validate token hash/email/expiry, upsert `profiles` + `organization_members` + `project_members`, and mark invitation records as `accepted`.
- `approve_member_request(req_id)` & `approve_manager_request(req_id)`: Server-side authorization checks for request approvals.

---

## Slide 7: Important Components, Hooks, Services & APIs

### State, Providers & Contexts
- **Redux Store (`src/store/index.js`, `src/store/slices/authSlices.js`):** Persists `authSlice` (`token`, `userId`, `userData`, `role`, `resetToken`) to `localStorage` under `persist:root` via `redux-persist`. `emptyStore` action clears state on sign-out.
- **`StoreProvider` (`src/providers/StoreProvider.jsx`):** Wraps the app with Redux `Provider`, `PersistGate`, Ant Design `ConfigProvider` (primary theme `#0F766E`), and `ToastContainer`.
- **`OrganizationContext` (`src/context/OrganizationContext.jsx`):** Fetches and provides `organizations`, `currentOrg`, `hasOrganization`, `loadingOrgs`, `members`, `refreshOrganizations`, and `refreshMembers` (enforcing single-workspace policy with in-flight deduplication).
- **`SidebarContext` (`src/context/SidebarContext.jsx`):** Manages desktop sidebar collapse and mobile drawer open/close state.

### Custom Hooks (`src/hooks/`)
- **`useAuth`:** Orchestrates `signUp`, `signIn`, and `signOut`—handles cache clearing, token acceptance on signup, profile fetching/upserting, `syncUserWithPendingRequests`, Redux dispatch, cookie management, and redirects.
- **`useProfiles`:** Fetches and refreshes user profiles via `profileService`.
- **`useDebounce`:** Delays rapid search input updates (400ms) before firing Supabase queries.

### Service Layer (`src/services/`)
All major services implement **in-flight request deduplication** + **60-second TTL Map caches** (`ORG_CACHE_TTL`, `PROJECTS_CACHE_TTL`, `TASKS_CACHE_TTL`) + **`localStorage` resilience fallbacks**:
- **`auth.service.js`:** Wraps `supabase.auth.signUp`, `signInWithPassword`, and `signOut`.
- **`organization.service.js`:** Organization CRUD, member/manager invitation creation (`createMemberRequest`, `createManagerRequest`), `getAllRequests`, `getUserPendingInvitations`, `verifyInvitationToken`, `acceptInvitation`, `syncUserWithPendingRequests`, `deleteRequest`, and `removeOrganizationMember`.
- **`project.service.js`:** Paginated/filtered project queries (`getProjectsPaginated`, `getProjects`, `searchProjects`), project CRUD, member assignment/removal, `inviteToProject`, `getProjectInvitations` (with automatic reconciliation against `request_member`/`request_manager`), and `acceptProjectInvitation`.
- **`task.service.js`:** Filtered/paginated/cursor-based task queries (`getTasks`, `searchTasks`), task CRUD (`createTask`, `updateTask`, `deleteTask`), automatic `assignee_id` resolution, and `parseIssue` metadata integration.
- **`profile.service.js`:** Profile fetching with role-based owner privacy masking for managers and self-only filtering for members.

### Backend Edge Function (`supabase/functions/invite-user/index.ts`)
- **Deno Edge Function:** Validates the caller's `Authorization` bearer token via `supabase.auth.getUser()`, validates email/role/organizationName, and invokes `supabaseAdmin.auth.admin.inviteUserByEmail(...)` using `SUPABASE_SERVICE_ROLE_KEY` with a `/signup` redirect URL carrying invite metadata.

### Key UI Components (`src/components/`)
- **Layout & Navigation:** `Header.jsx` (global search, shortcuts, notifications bell, user menu), `Sidebar.jsx` (navigation + pinned projects), `Portal.jsx`.
- **Workflow & Modals:** `AddMemberModal.jsx`, `CreateProjectModal.jsx`, `EditProjectModal.jsx`, `ProjectDetailsModal.jsx`, `CreateIssueModal.jsx`, `TaskStatusControl.jsx`, `MarkdownViewer.jsx`.
- **Confirmations & Skeletons:** `DeleteConfirmModal.jsx`, `DeleteProjectConfirmModal.jsx`, `DeleteTaskConfirmModal.jsx`, `LogoutConfirmModal.jsx`, `IssuePageSkeleton.jsx`, `ProjectDetailsSkeleton.jsx`.

---

## Slide 8: Overall End-to-End Project Workflow

```mermaid
flowchart LR
    A["1. Sign Up / Sign In (/signin, /signup)"] --> B{"Has Organization?"}
    B -- "No" --> C["NoOrganizationView (/dashboard)"]
    C -- "Accept Invite" --> D["Join Org / Project"]
    C -- "Create Org" --> E["/dashboard/create-organization"]
    B -- "Yes (Owner / Manager)" --> F["OrganizationDashboardContent"]
    B -- "Yes (Member)" --> G["MemberTasksView"]
    D --> F
    D --> G
    E --> F
    F --> H["Create Projects (/projects) & Invite Team (/team, /projects/[id])"]
    H --> I["Create & Assign Issues (/issues/create, /tasks)"]
    I --> J["Track & Move on Kanban Board (/tasks) & Issue Details (/issues/[id])"]
    G --> J
```

### Step-by-Step Operational Lifecycle
1. **Workspace Creation:** A new user signs up (default role `owner`), sets up their workspace at `/dashboard/create-organization`, and becomes the organization owner in `organizations` and `organization_members`.
2. **Team Onboarding:** Owners invite **Managers** or **Members** via `AddMemberModal` or `/projects/[id]`. A 64-char token is generated (`generateInvitationToken`), its SHA-256 hash (`hashToken`) is persisted in `request_member`/`request_manager`/`project_invitations`, and a signup link is generated.
3. **Acceptance:** Invited users either register directly via the `/signup?role=...&token=...` link or sign in normally and accept the invitation from `PendingInvitationsBanner` on `/dashboard` (or via the Header notification bell).
4. **Project & Task Execution:** Owners/Managers create projects, assign project teams, and create issues/tasks (`Backlog` → `To Do` → `In Progress` → `In Review` → `Done`).
5. **Collaboration & Tracking:** Members log in to `MemberTasksView` or `/tasks` to view their assigned projects and tasks, update statuses, track subtasks, post comments, and copy generated Git branch names from `/issues/[id]`.

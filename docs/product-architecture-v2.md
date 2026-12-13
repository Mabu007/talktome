# eSirVibe product architecture — process computing

## Product invariant

The application is organised around:

Intent → Conversation → Brief → Approval → Execution Run → Processes → Resources → Artifacts → Review.

Conversation, brief, process, resource, artifact and review are separate domain entities. A chat message is not an executable specification. A process is not a resource session. A process window is only a view over a process and can be closed without changing execution state.

## Repository audit (13 December 2026)

- The product entry point is \`index.html\` → \`src/workspace.tsx\`.
- The current React/Vite shell presents Excalidraw as its main surface. It combines navigation, conversation, graph state, tool execution, process inspectors and voice controls in one large component.
- Conversation and workspace records are serialised to browser localStorage. There is no durable server-side brief, execution-run, process or artifact store.
- The custom Node server exposes OpenRouter chat streaming, optional hosted STT, configuration/health endpoints and the node runtime routes.
- The current AI prompt and tools are coupled to the visual canvas and workspace graph.
- E2B terminal, Browserbase Chromium and read-only GitHub operations are implemented in \`server/node-runtime.ts\`. Their provider credentials are absent from the inspected Vercel project.
- Voice capture, VAD and Kokoro/browser speech output are independent modules and should remain reusable.
- No application authentication or workspace ownership layer exists in the inspected branch. The shared execution token is a deployment gate, not user identity.
- No cloud database is configured. The new database migration therefore defines the durable target schema; applying it and configuring Supabase Auth are deployment prerequisites, not claims of an already-running service.

## Domain boundaries

| Entity | Responsibility |
| --- | --- |
| Conversation / Message | Human-AI communication and turn history |
| ContextReference | Provenance for authorised context used by a brief or process |
| Brief / BriefVersion | Desired outcome, requirements, plan proposal and immutable specification history |
| ApprovalRecord | Explicit authorisation bound to one brief version and a user |
| ExecutionRun | An attempt to execute one approved brief version; stores an immutable plan snapshot |
| Process / Dependency | Independently observable logical unit of work and its private dependency model |
| ResourceDefinition / ResourceSession | Configured provider capability and a temporary allocated session |
| ExecutionEvent | Append-only event evidence for run/process activity |
| Artifact / ArtifactVersion | Durable output identity and immutable output versions |
| Review | Human decision on a specific artifact version |
| Automation | A reusable activation schedule pinned to an approved brief version |

## Core invariants

1. Editing a brief creates a new version; an existing run keeps the version it was approved against.
2. An approval is valid only for the exact current brief version and records the approving user and permissions.
3. Creating a run requires an approval record for that exact version.
4. Process status changes must follow an explicit transition table.
5. A process with dependencies is not ready until all prerequisites have completed.
6. Resource sessions can expire without deleting process history or event evidence.
7. Artifacts are versioned; accepting an artifact version does not authorise a separate publication, payment or external side effect.
8. A window is presentation state only. Closing or minimising it never mutates a process.
9. Unsupported or unconfigured resources are reported as unavailable; they are never simulated.
10. User/workspace isolation is enforced by authenticated database ownership, not a shared deployment token.

## Service boundaries

- Conversation Service: messages, sessions and streaming.
- Context Service: source retrieval and provenance.
- Brief Service: draft construction, editing and version history.
- Approval Service: approval events and per-action permission grants.
- Orchestration Service: plan validation, dependency scheduling and execution-run creation.
- Process Service: lifecycle transitions, retries, cancellation and event history.
- Execution Service: dispatches logical process actions.
- Resource Service: provider registry and capability checks.
- Session Service: terminal/browser/app session ownership and expiry.
- Artifact Service: durable object storage metadata and versions.
- Review Service: accept/reject/rework decisions and revision briefs.
- Automation Service: time-zone-aware triggers that call the same orchestrator as manual runs.
- Event Service: append-only, streamable execution evidence.

## Data architecture

\`supabase/migrations/202612130001_core_lifecycle.sql\` defines the initial Postgres model for workspaces and memberships, conversations/messages, context references, briefs/versions, approvals, execution runs, processes/dependencies, resource definitions/sessions, execution events, artifacts/versions, reviews and automations.

The migration uses Supabase Auth identities, workspace-membership checks and row-level security. Provider secrets are deliberately excluded: only public capability metadata and server-side credential references belong in the resource records. The migration is a schema foundation; no Supabase project or credentials were present during the repository audit.

## Process planning foundation

`src/domain/orchestrator.ts` materialises an approved plan snapshot into independently identified process records and private dependency records. It selects runnable batches based on completed prerequisites and a configurable concurrency ceiling, and derives run outcomes strictly from persisted process statuses. It does not execute resources itself; dispatch and durable event updates remain an execution-service concern.

`src/domain/resources.ts` defines an extensible capability registry. E2B, Browserbase, GitHub read-only and OpenRouter can be marked available only from server-observed configuration. Gmail, WhatsApp, YouTube, Drive and Canva remain explicitly unsupported rather than simulated.

## Migration sequence

1. Land and test the domain model, version/approval invariants and database schema.
2. Add Supabase Auth session handling and an authenticated PostgREST repository; create a workspace for each newly registered user.
3. Move conversation/brief CRUD onto the durable repository and add a brief editor with explicit approval.
4. Create immutable execution runs and process records from approved brief versions.
5. Adapt the existing E2B, Browserbase and GitHub adapters to authenticated process/resource ownership. Keep the internal DAG; do not render it.
6. Replace the canvas-first shell with Home, Conversations, Briefs, Processes, Workspace, Artifacts, Automations and Resources. Process windows become views over persisted process records.
7. Add artifact storage, review/rework, and schedule triggers that invoke the same orchestrator.
8. Remove legacy graph-only UI and shared-token execution access only after data migration and provider E2E verification.

## Deliberately not claimed yet

The database migration has not been applied to a Supabase project. Authentication, cloud persistence, conversation-to-brief generation, approvals in the live UI, run scheduling and process-window UI are not yet complete. Real E2B/Browserbase sessions remain unverified until server credentials are configured. Production \`main\` is not changed by this work.

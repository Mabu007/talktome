# eSirVibe product architecture — process computing

## Product invariant

The application is organised around:

Intent → Conversation → Brief → Approval → Execution Run → Processes → Resources → Artifacts → Review.

Conversation, brief, process, resource, artifact and review are separate domain entities. A chat message is not an executable specification. A process is not a resource session. A process window is only a view over a process and can be closed without changing execution state.

## Repository audit (13 December 2026)

- The product entry point was \`index.html\` → \`src/workspace.tsx\`.
- The prior React/Vite shell presented Excalidraw as its main surface and coupled navigation, conversation, graph state, tool execution, process inspectors and voice controls in one large component.
- Conversation and workspace records were previously serialised to browser localStorage. This is not durable multi-user persistence.
- The custom Node server exposes OpenRouter chat streaming, optional hosted STT, configuration/health endpoints and the node runtime routes.
- E2B terminal, Browserbase Chromium and read-only GitHub operations are implemented in \`server/node-runtime.ts\`. Their provider credentials were absent from the inspected Vercel project.
- Voice capture, VAD and Kokoro/browser speech output exist in independent modules and remain reusable.
- No application authentication or workspace ownership layer existed in the inspected branch. The old shared execution token was a deployment gate, not user identity.

## Domain boundaries

| Entity | Responsibility |
| --- | --- |
| Workspace / Membership | User-owned and shared data boundary |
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
3. Creating a run requires an approval record for that exact version and atomically materialises its processes.
4. Process status changes follow an explicit transition table. A run's result is derived from process states.
5. A process with dependencies is not ready until all prerequisites have completed.
6. Resource sessions can expire without deleting process history or event evidence.
7. Artifacts are versioned; accepting an artifact version does not authorise separate publication, payment or external side effects.
8. A window is presentation state only. Closing or minimising it never mutates process execution.
9. Unsupported or unconfigured resources are reported as unavailable; they are never simulated.
10. User/workspace isolation is enforced by authenticated database ownership, not a shared deployment token.

## Process planning foundation

\`src/domain/orchestrator.ts\` materialises an approved plan snapshot into independently identified process records and private dependency records. It selects runnable batches based on completed prerequisites and a configurable concurrency ceiling, and derives run outcomes strictly from persisted process statuses. It does not execute resources itself; dispatch and durable event updates remain an execution-service concern.

\`src/domain/resources.ts\` defines an extensible capability registry. E2B, Browserbase, GitHub read-only and OpenRouter can be marked available only from server-observed configuration. Gmail, WhatsApp, YouTube, Drive and Canva remain explicitly unsupported rather than simulated.

## Persistence foundation

\`supabase/migrations/202612130001_core_lifecycle.sql\` defines the Supabase Postgres schema for workspace ownership, conversations/messages/context references, brief versions, approvals, execution runs, processes/dependencies, resource definitions/sessions, execution events, artifacts/versions, reviews and automations.

Transactional database functions provide:
- Create a brief and its first version atomically.
- Edit a brief by creating a new version using optimistic concurrency.
- Approve only the current brief version from a workspace administrator.
- Create an execution run and its process/dependency records atomically from the approved version.

Composite foreign keys enforce same-workspace and same-run relationships. RLS is enabled on all domain tables. Provider secrets are deliberately excluded; resource records store only public capability metadata and server-side credential references. The migration remains unapplied until a Supabase project is configured.

## Migration sequence

1. Land and test the domain model, version/approval invariants and database schema.
2. Connect Supabase Auth and the RLS-backed workspace repository.
3. Move conversation/brief CRUD onto the durable repository and build an explicit brief editor/approval path.
4. Adapt existing E2B, Browserbase and GitHub adapters to authenticated process/resource ownership.
5. Replace the canvas-first shell with Home, Conversations, Briefs, Processes, Workspace, Artifacts, Automations and Resources. Process windows become views over persisted process records.
6. Add artifact storage, review/rework, and schedule triggers that invoke the same orchestrator.
7. Remove legacy graph-only UI and shared-token execution access only after data migration and provider E2E verification.

## Deliberately not claimed yet

The Supabase migration has not been applied to a live project and authentication cannot be tested until Supabase URL/publishable key configuration exists. Provider-backed process execution, artifact object storage, full review/rework workflow and a scheduled automation worker remain later phases. Production \`main\` is not changed by this work.

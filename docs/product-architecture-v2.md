# eSirVibe — local-first workspace architecture

## Product model

Intent → Conversation → Brief → Approval → Execution Run → Processes → Resources → Artifacts → Review.

The user's intent is expressed through conversation, not represented as a decorative node. A conversation helps clarify the desired outcome and produce a versioned brief. Approval is explicit and applies to one exact brief version. An execution run is a distinct attempt to carry out that approved version. A process is a logical unit of work; resources such as a terminal, browser or connected app are capabilities used by processes. Artifacts are versioned outputs that a person can inspect and review.

## Workspace experience

- The Excalidraw-backed grid is the primary workspace surface.
- Workspace windows are independent views over conversations, work areas and resource sessions.
- Windows can be moved, minimised and reopened. Minimising or closing a view must never cancel underlying work.
- The workspace is not a user-facing visual-programming graph. Dependencies belong to the brief/process plan; internal relationship metadata must not require users to wire cards together.
- Visual diagrams created deliberately on the board remain separate from execution state.

## Data and runtime direction

eSirVibe is local-first. Do not require a cloud database, hosted authentication or a sign-in gate to open the workspace.

The current browser preview saves workspace state in browser storage on the current device. The planned desktop application will use a Rust desktop layer and a local embedded database under the user's control. That desktop persistence layer has not yet been implemented in this branch; do not claim that the browser preview is already using the future Rust database.

AI inference and optional external resources can be connected as capabilities, but missing credentials must not block opening or inspecting the workspace. A missing provider should be shown only when the user tries to use that capability.

## Current implementation boundaries

- The grid workspace, voice interface, conversations, canvas tools and locally saved workspace state are implemented in `src/workspace.tsx`.
- Resource session inspectors exist for terminal, browser and connected applications.
- The current terminal and browser adapters are remote provider integrations; they are not local operating-system access.
- Process lifecycle, brief approval and artifact domain types remain in `src/domain` as reusable groundwork. A durable Rust-backed local repository and the full dispatcher connecting approved process plans to resource sessions are future implementation work.
- Do not add a sign-in gate, hosted database setup screen, cloud database migration or fake execution status to the desktop workflow.

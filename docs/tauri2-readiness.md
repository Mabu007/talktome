# Tauri 2 readiness

Tauri is intentionally not installed in the current web application. The node system is structured so the Tauri shell can be introduced later without rewriting the workspace model or provider adapters.

## Stable boundaries

- The shared node types contain serialisable node, execution-state, session-reference and edge contracts. They do not import React, Excalidraw, Node APIs or Tauri.
- Graph operations are pure functions: legacy-edge migration, directed connections, dependency readiness, topological ordering, deletion and movement.
- The runtime client defines a small transport contract and the current HTTP implementation. A Tauri frontend can supply an invoke-based transport to the same client interface.
- The server node runtime separates execution providers from HTTP routing. Terminal, Browser and App adapters implement one provider contract.
- Provider API keys and provider SDKs remain in the server/runtime process. The React renderer receives only scoped session references and operation results.

## Suggested Tauri 2 transition

1. Keep WorkspaceData, Session, ExecutionRecord and WorkspaceEdge unchanged.
2. Add a Rust command layer that exposes the same create, action and capabilities messages and validates the same permission policy.
3. Add a TauriRuntimeTransport implementing RuntimeTransport by calling invoke commands.
4. Select the HTTP transport for browser builds and the Tauri transport for desktop builds at the app entrypoint.
5. Move long-lived local provider processes into Rust-managed state only when a provider genuinely runs locally. Keep E2B and Browserbase adapters remote.

Do not pass API keys to the webview, do not use arbitrary shell commands from an untrusted renderer, and do not make UI components depend directly on Tauri APIs.

import * as React from "react";
import { useEffect, useState } from "react";
import type { ExecutionRecord, NodeKind } from "./types";

export interface InspectorNode {
  id: string;
  title: string;
  kind: NodeKind;
  execution: ExecutionRecord;
}

interface Props {
  node: InspectorNode;
  onClose: () => void;
  onAction: (action: string, args?: Record<string, unknown>) => Promise<Record<string, any>>;
}

export function ExecutionNodeInspector({ node, onClose, onAction }: Props) {
  const [command, setCommand] = useState("");
  const [terminalInput, setTerminalInput] = useState("");
  const [browserUrl, setBrowserUrl] = useState("https://example.com");
  const [selector, setSelector] = useState("");
  const [fieldValue, setFieldValue] = useState("");
  const [owner, setOwner] = useState("");
  const [repo, setRepo] = useState("");
  const [operation, setOperation] = useState("get_repository");
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [pendingCommand, setPendingCommand] = useState("");
  const execution = node.execution || ({} as ExecutionRecord);
  const metadata = execution.metadata || {};
  const logs = execution.logs || [];

  useEffect(() => {
    setPendingCommand(typeof metadata.pendingCommand === "string" ? metadata.pendingCommand : "");
  }, [node.id, metadata.pendingCommand]);

  async function perform(action: string, args: Record<string, unknown> = {}) {
    setBusy(true);
    setLocalError("");
    try {
      const result = await onAction(action, args);
      if (result.confirmationRequired && typeof result.command === "string") {
        setPendingCommand(result.command);
      } else {
        setPendingCommand("");
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The node action failed.";
      setLocalError(message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (node.kind !== "terminal" || execution.status !== "running" || !execution.sessionId) return;
    let stopped = false;
    let inFlight = false;
    const poll = async () => {
      if (stopped || inFlight) return;
      inFlight = true;
      try { await onAction("terminal_read", { waitMs: 700 }); }
      catch (error) {
        if (!stopped) setLocalError(error instanceof Error ? error.message : "Terminal output could not be read.");
      } finally { inFlight = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1800);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [node.id, node.kind, execution.status, execution.sessionId]);

  return (
    <aside className="side-panel execution-inspector">
      <div className="side-panel-header">
        <div>
          <div className="panel-kicker">RESOURCE SESSION · {node.kind.toUpperCase()}</div>
          <h2>{node.title}</h2>
          <span className={"execution-state state-" + execution.status}>{execution.status || "idle"}</span>
        </div>
        <button className="close-panel" onClick={onClose} aria-label="Close node inspector">×</button>
      </div>

      {node.kind === "terminal" && (
        <div className="execution-inspector-body">
          <div className="execution-provider-row">
            <strong>Isolated Linux terminal</strong>
            <span>{String(execution.provider || "e2b").toUpperCase()}</span>
          </div>
          {execution.error && <div className="execution-error">{execution.error}</div>}
          {localError && <div className="execution-error">{localError}</div>}
          {pendingCommand && (
            <div className="execution-warning">
              <strong>Approval required</strong>
              <p>{pendingCommand}</p>
              <button disabled={busy} onClick={() => void perform("terminal_run", { command: pendingCommand, confirmed: true })}>
                Confirm and run
              </button>
              <button className="secondary" onClick={() => setPendingCommand("")}>Cancel</button>
            </div>
          )}
          <div className="terminal-log" aria-live="polite">
            {logs.length === 0 && !execution.outputData && <span className="terminal-placeholder">Terminal is connected. Type a command below.</span>}
            {typeof execution.outputData === "string" && <pre>{execution.outputData}</pre>}
            {logs.slice(-180).map((item) => (
              <div className={"terminal-log-line log-" + item.level} key={item.id}>
                <span>{new Date(item.at).toLocaleTimeString()}</span>{item.message}
              </div>
            ))}
          </div>
          <form className="terminal-command-form" onSubmit={(event) => {
            event.preventDefault();
            if (!command.trim()) return;
            void perform("terminal_run", { command: command.trim(), cwd: metadata.cwd });
            setCommand("");
          }}>
            <label>Run a command</label>
            <div className="execution-input-row">
              <input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="pwd, ls, git status…" disabled={busy || execution.status === "cancelled"}/>
              <button type="submit" disabled={busy || !command.trim()}>Run</button>
            </div>
          </form>
          <form className="terminal-command-form" onSubmit={(event) => {
            event.preventDefault();
            if (!terminalInput) return;
            void perform("terminal_input", { input: terminalInput + "\n" });
            setTerminalInput("");
          }}>
            <label>Interactive shell input</label>
            <div className="execution-input-row">
              <input value={terminalInput} onChange={(event) => setTerminalInput(event.target.value)} placeholder="Send input to the live shell…" disabled={busy || execution.status === "cancelled"}/>
              <button type="submit" disabled={busy || !terminalInput}>Send</button>
            </div>
          </form>
          <div className="execution-actions">
            <button className="secondary" disabled={busy || execution.status === "cancelled"} onClick={() => void perform("terminal_pause")}>Pause</button>
            <button className="secondary" disabled={busy || execution.status === "running"} onClick={() => void perform("terminal_resume")}>Resume</button>
            <button className="danger" disabled={busy || execution.status === "cancelled"} onClick={() => void perform("terminal_close")}>Close session</button>
          </div>
          <p className="execution-footnote">Commands run inside an E2B sandbox, not on this computer or the Vercel host. Destructive and privileged commands require confirmation.</p>
        </div>
      )}

      {node.kind === "browser" && (
        <div className="execution-inspector-body">
          <div className="execution-provider-row">
            <strong>Remote Chromium session</strong>
            <span>BROWSERBASE</span>
          </div>
          {execution.error && <div className="execution-error">{execution.error}</div>}
          {localError && <div className="execution-error">{localError}</div>}
          <form className="browser-address-form" onSubmit={(event) => {
            event.preventDefault();
            void perform("browser_navigate", { url: browserUrl });
          }}>
            <label>Navigate to a website</label>
            <div className="execution-input-row">
              <input value={browserUrl} onChange={(event) => setBrowserUrl(event.target.value)} placeholder="https://example.com" disabled={busy}/>
              <button type="submit" disabled={busy || !browserUrl.trim()}>Go</button>
            </div>
          </form>
          {typeof metadata.debuggerFullscreenUrl === "string" && (
            <div className="browser-live-frame">
              <iframe src={metadata.debuggerFullscreenUrl} title="Live remote browser session" allow="clipboard-read; clipboard-write; fullscreen"/>
            </div>
          )}
          <div className="execution-actions">
            <button className="secondary" disabled={busy} onClick={() => void perform("browser_view")}>Refresh live view</button>
            <button className="secondary" disabled={busy} onClick={() => void perform("browser_inspect")}>Inspect page</button>
            <button className="secondary" disabled={busy} onClick={() => void perform("browser_screenshot")}>Screenshot</button>
            <button className="danger" disabled={busy || execution.status === "cancelled"} onClick={() => void perform("browser_close")}>Close browser</button>
          </div>
          <form className="terminal-command-form" onSubmit={(event) => {
            event.preventDefault();
            if (!selector.trim()) return;
            void perform("browser_click", { selector });
          }}>
            <label>Click CSS selector</label>
            <div className="execution-input-row">
              <input value={selector} onChange={(event) => setSelector(event.target.value)} placeholder="button[type=submit]" disabled={busy}/>
              <button type="submit" disabled={busy || !selector.trim()}>Click</button>
            </div>
          </form>
          <form className="terminal-command-form" onSubmit={(event) => {
            event.preventDefault();
            if (!selector.trim()) return;
            void perform("browser_fill", { selector, value: fieldValue });
          }}>
            <label>Fill field by CSS selector</label>
            <input value={selector} onChange={(event) => setSelector(event.target.value)} placeholder="input[name=email]" disabled={busy}/>
            <div className="execution-input-row">
              <input value={fieldValue} onChange={(event) => setFieldValue(event.target.value)} placeholder="Value to enter" disabled={busy}/>
              <button type="submit" disabled={busy || !selector.trim()}>Fill</button>
            </div>
          </form>
          {typeof metadata.pageText === "string" && (
            <div className="browser-inspection-result">
              <strong>{String(metadata.pageTitle || metadata.currentUrl || "Page content")}</strong>
              <pre>{metadata.pageText}</pre>
            </div>
          )}
          {typeof metadata.screenshotDataUrl === "string" && <img className="browser-screenshot" src={metadata.screenshotDataUrl} alt="Browser screenshot"/>}
          <p className="execution-footnote">Top-level navigation to private and local network addresses is blocked. Logins, file downloads and sensitive actions still require user oversight.</p>
        </div>
      )}

      {node.kind === "app" && (
        <div className="execution-inspector-body">
          <div className="execution-provider-row">
            <strong>{String(metadata.appName || metadata.appId || "Connected application")}</strong>
            <span className={metadata.connected ? "connection-state online" : "connection-state"}>{metadata.connected ? "Connected" : "Unavailable"}</span>
          </div>
          {execution.error && <div className="execution-error">{execution.error}</div>}
          {localError && <div className="execution-error">{localError}</div>}
          <p className="execution-footnote">{String(metadata.limitation || "The connector exposes only the operations listed below.")}</p>
          {Array.isArray(metadata.supportedOperations) && metadata.supportedOperations.length > 0 ? (
            <form className="app-execution-form" onSubmit={(event) => {
              event.preventDefault();
              void perform("app_execute", { operation, owner, repo });
            }}>
              <label>Supported operation</label>
              <select value={operation} onChange={(event) => setOperation(event.target.value)} disabled={busy}>
                {(metadata.supportedOperations as string[]).map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
              </select>
              <label>GitHub owner</label>
              <input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="Mabu007" disabled={busy}/>
              <label>Repository</label>
              <input value={repo} onChange={(event) => setRepo(event.target.value)} placeholder="talktome" disabled={busy}/>
              <button type="submit" disabled={busy || !owner.trim() || !repo.trim()}>Run integration</button>
            </form>
          ) : (
            <div className="integration-unavailable">This connector has not been implemented or authorized in this deployment. No action will be simulated.</div>
          )}
          {execution.outputData !== null && (
            <pre className="app-output">{JSON.stringify(execution.outputData, null, 2)}</pre>
          )}
        </div>
      )}
    </aside>
  );
}

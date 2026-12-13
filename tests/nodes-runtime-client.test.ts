import test from "node:test";
import assert from "node:assert/strict";
import { NodeRuntimeClient, type RuntimeTransport } from "../src/nodes/runtime-client";

class StaticTransport implements RuntimeTransport {
  constructor(private readonly response: Response) {}
  async request(): Promise<Response> { return this.response; }
}

test("terminal runtime client forwards streamed stdout and stderr events", async () => {
  const response = new Response(
    [
      JSON.stringify({ type: "event", event: { stream: "stdout", text: "hello " } }),
      JSON.stringify({ type: "event", event: { stream: "stderr", text: "warning" } }),
      JSON.stringify({ type: "event", event: { stream: "stdout", text: "world" } }),
      JSON.stringify({ type: "result", result: { status: "completed", exitCode: 0, stdout: "hello world", stderr: "warning" } })
    ].join("\n") + "\n",
    { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } }
  );
  const events: Record<string, unknown>[] = [];
  const client = new NodeRuntimeClient(new StaticTransport(response));
  const result = await client.action({
    nodeId: "terminal-1", kind: "terminal", session: { sandboxId: "sandbox-1", processId: 12 }, action: "terminal_run",
    args: { command: "printf hello" }
  }, (event) => events.push(event));

  assert.equal(events.length, 3);
  assert.equal(events[0].stream, "stdout");
  assert.equal(events[1].stream, "stderr");
  assert.equal(events[2].text, "world");
  assert.equal(result.status, "completed");
  assert.equal(result.exitCode, 0);
});

test("terminal runtime client surfaces streamed execution errors", async () => {
  const response = new Response(
    JSON.stringify({ type: "error", code: "sandbox_error", error: "Command failed" }) + "\n",
    { headers: { "Content-Type": "application/x-ndjson" } }
  );
  const client = new NodeRuntimeClient(new StaticTransport(response));
  await assert.rejects(
    client.action({ nodeId: "terminal-1", kind: "terminal", session: {}, action: "terminal_run" }),
    (error: Error & { code?: string }) => error.message === "Command failed" && error.code === "sandbox_error"
  );
});

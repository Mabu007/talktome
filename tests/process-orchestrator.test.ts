import assert from "node:assert/strict";
import test from "node:test";
import { deriveExecutionOutcome, materializeProcessPlan, selectRunnableProcessBatch } from "../src/domain/orchestrator";
import { createDefaultResourceRegistry } from "../src/domain/resources";
import type { ExecutionRun, Process, ProposedProcess } from "../src/domain/types";

const plan: ProposedProcess[] = [
  { key: "market", name: "Market research", description: "Research market", inputs: [], expectedOutputs: ["market report"], requiredResources: ["browser", "model"], dependsOnKeys: [] },
  { key: "product", name: "Product audit", description: "Audit product", inputs: [], expectedOutputs: ["product notes"], requiredResources: ["model"], dependsOnKeys: [] },
  { key: "campaign", name: "Campaign plan", description: "Create plan", inputs: ["market report", "product notes"], expectedOutputs: ["campaign plan"], requiredResources: ["model"], dependsOnKeys: ["market", "product"] },
  { key: "landing", name: "Landing page", description: "Create landing page", inputs: ["campaign plan"], expectedOutputs: ["landing page"], requiredResources: ["terminal"], dependsOnKeys: ["campaign"] }
];

function runFixture(): ExecutionRun {
  return {
    id: "run-1", workspaceId: "workspace-1", briefId: "brief-1",
    briefVersionId: "version-1", approvalId: "approval-1", status: "queued",
    planSnapshot: {
      briefTitle: "Marketing plan", objective: "Build campaign", background: "",
      briefVersion: 1, requirements: [], constraints: [], deliverables: [],
      processes: plan, requiredResources: ["browser", "model", "terminal"],
      successCriteria: [], approvalRequirements: [], executionConfig: {}
    },
    requestedBy: "user-1", createdAt: 100, startedAt: null, completedAt: null
  };
}

function withStatus(process: Process, status: Process["status"]): Process {
  return { ...process, status };
}

test("materialises a dynamic plan into independent processes and private dependency records", () => {
  const result = materializeProcessPlan(runFixture(), 200, (() => {
    let next = 0;
    return () => "process-" + ++next;
  })());
  assert.equal(result.processes.length, 4);
  assert.equal(result.dependencies.length, 3);
  assert.deepEqual(result.processes.filter((process) => process.status === "queued").map((process) => process.planKey), ["market", "product"]);
  assert.deepEqual(result.processes.filter((process) => process.status === "blocked").map((process) => process.planKey), ["campaign", "landing"]);
});

test("independent processes can be dispatched concurrently without releasing dependent work", () => {
  const planResult = materializeProcessPlan(runFixture(), 200, (() => {
    let next = 0;
    return () => "process-" + ++next;
  })());
  const batch = selectRunnableProcessBatch(planResult.processes, planResult.dependencies, 2);
  assert.deepEqual(batch.runnableProcessIds, ["process-1", "process-2"]);
  const afterFirstBatch = planResult.processes.map((process) =>
    process.id === "process-1" || process.id === "process-2" ? withStatus(process, "completed") : process
  );
  const secondBatch = selectRunnableProcessBatch(afterFirstBatch, planResult.dependencies, 2);
  assert.deepEqual(secondBatch.runnableProcessIds, ["process-3"]);
});

test("concurrency budget includes already active processes", () => {
  const planResult = materializeProcessPlan(runFixture(), 200, (() => {
    let next = 0;
    return () => "process-" + ++next;
  })());
  const active = planResult.processes.map((process) =>
    process.id === "process-1" ? withStatus(process, "running") : process
  );
  const batch = selectRunnableProcessBatch(active, planResult.dependencies, 2);
  assert.deepEqual(batch.runnableProcessIds, ["process-2"]);
  assert.equal(batch.availableSlots, 1);
});

test("execution outcome is derived from actual process states", () => {
  assert.equal(deriveExecutionOutcome([{ status: "completed" }, { status: "completed" }]), "completed");
  assert.equal(deriveExecutionOutcome([{ status: "running" }, { status: "completed" }]), "running");
  assert.equal(deriveExecutionOutcome([{ status: "blocked" }, { status: "completed" }]), "waiting");
  assert.equal(deriveExecutionOutcome([{ status: "failed" }, { status: "cancelled" }]), "failed");
  assert.throws(() => deriveExecutionOutcome([]), /cannot complete without processes/);
});

test("only configured and implemented resource adapters are available", () => {
  const registry = createDefaultResourceRegistry();
  const configured = registry.resolve(["terminal", "github", "gmail", "browser"], {
    openRouter: true, e2b: true, browserbase: false, github: true
  });
  assert.deepEqual(configured.available.map((resource) => resource.id), ["terminal.e2b", "application.github"]);
  assert.equal(configured.missing.length, 2);
  assert.match(configured.missing.find((item) => item.requirement === "gmail")?.reason || "", /not been implemented/);
});

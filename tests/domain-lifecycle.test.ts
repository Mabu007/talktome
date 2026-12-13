import assert from "node:assert/strict";
import test from "node:test";
import {
  approveBriefVersion,
  createExecutionRun,
  transitionExecutionRun,
  createNextBriefVersion,
  isProcessReady,
  transitionProcess,
  validateProcessPlan
} from "../src/domain/lifecycle";
import type { Brief, BriefVersion, Process, ProcessDependency, ProposedProcess } from "../src/domain/types";

function fixture() {
  const brief: Brief = {
    id: "brief-1", workspaceId: "workspace-1", title: "Campaign research",
    status: "draft", creationMethod: "manual", originConversationId: null,
    currentVersionId: "version-1", createdBy: "user-1",
    createdAt: 100, updatedAt: 100, archivedAt: null
  };
  const version: BriefVersion = {
    id: "version-1", briefId: brief.id, version: 1, title: "Campaign research",
    objective: "Research the market", background: "JoyJoyZin product range",
    requirements: ["Research competitors"], constraints: ["No paid ads"],
    deliverables: ["Research report"],
    proposedProcesses: [{
      key: "research", name: "Market research", description: "Research the category",
      inputs: [], expectedOutputs: ["Findings"], requiredResources: ["browser", "model"], dependsOnKeys: []
    }],
    requiredResources: ["browser", "model"], successCriteria: ["Report includes sources"],
    approvalRequirements: ["User approval"], executionConfig: { maxParallelProcesses: 2 },
    changeSummary: "Initial brief", createdBy: "user-1", createdAt: 100
  };
  return { brief, version };
}

function processFixture(status: Process["status"] = "queued"): Process {
  return {
    id: "process-1", planKey: "research", workspaceId: "workspace-1", executionRunId: "run-1",
    briefId: "brief-1", briefVersionId: "version-1", name: "Research",
    description: "Collect evidence", inputs: {}, expectedOutputs: ["Report"],
    requiredResources: ["browser"], status,
    progress: { percent: null, currentActivity: "", completedUnits: null, totalUnits: null, updatedAt: 100 },
    startedAt: null, completedAt: null, output: null, error: null,
    retryCount: 0, maxRetries: 2, createdAt: 100, updatedAt: 100
  };
}

test("brief edits create a new immutable version and invalidate approval state", () => {
  const { brief, version } = fixture();
  const edited = createNextBriefVersion(brief, version, { objective: "Research and compare the market" }, "user-1", 200, () => "version-2");
  edited.version.requirements.push("Add pricing analysis");
  assert.deepEqual(version.requirements, ["Research competitors"]);
  assert.equal(version.objective, "Research the market");
  assert.equal(edited.version.version, 2);
  assert.equal(edited.version.objective, "Research and compare the market");
  assert.equal(edited.brief.currentVersionId, "version-2");
  assert.equal(edited.brief.status, "draft");
});

test("stale brief versions cannot be edited or approved", () => {
  const { brief, version } = fixture();
  const edited = createNextBriefVersion(brief, version, { title: "New title" }, "user-1", 200, () => "version-2");
  assert.throws(() => approveBriefVersion(edited.brief, version, "user-1"), /current brief version/);
});

test("execution approval is bound to the exact brief version", () => {
  const { brief, version } = fixture();
  const approval = approveBriefVersion(brief, version, "user-1", ["create_files"], 300, () => "approval-1");
  const approvedBrief = { ...brief, status: "approved" as const };
  const run = createExecutionRun(approvedBrief, version, approval, "user-1", 400, () => "run-1");
  assert.equal(run.briefVersionId, "version-1");
  assert.equal(run.approvalId, "approval-1");
  assert.equal(run.planSnapshot.briefVersion, 1);
  assert.deepEqual(run.planSnapshot.constraints, ["No paid ads"]);
  assert.deepEqual(run.planSnapshot.deliverables, ["Research report"]);
  assert.throws(() => createExecutionRun(
    { ...approvedBrief, currentVersionId: "version-2" }, version, approval, "user-1"
  ), /no longer current/);
});

test("an authorised workspace member can execute a version approved by another member", () => {
  const { brief, version } = fixture();
  const approval = approveBriefVersion(brief, version, "workspace-owner");
  const run = createExecutionRun({ ...brief, status: "approved" }, version, approval, "workspace-member", 450, () => "run-member");
  assert.equal(run.requestedBy, "workspace-member");
  assert.equal(run.approvalId, approval.id);
  assert.throws(() => createExecutionRun({ ...brief, status: "approved" }, version, approval, " "), /authenticated execution requester/);
});

test("process state transitions reject impossible jumps and preserve start time", () => {
  const queued = processFixture();
  assert.throws(() => transitionProcess(queued, "completed"), /Invalid process transition/);
  const running = transitionProcess(transitionProcess(queued, "initializing", 200), "running", 300);
  const completed = transitionProcess(running, "completed", 500);
  assert.equal(completed.startedAt, 200);
  assert.equal(completed.completedAt, 500);
  assert.equal(completed.status, "completed");
});

test("dependencies block downstream work until every prerequisite is completed", () => {
  const dependencies: ProcessDependency[] = [
    { processId: "process-b", dependsOnProcessId: "process-a", kind: "completion" }
  ];
  assert.equal(isProcessReady("process-b", dependencies, [{ id: "process-a", status: "running" }]), false);
  assert.equal(isProcessReady("process-b", dependencies, [{ id: "process-a", status: "completed" }]), true);
});

test("process plans reject unknown dependencies and cycles", () => {
  const plan: ProposedProcess[] = [
    { key: "a", name: "A", description: "First", inputs: [], expectedOutputs: [], requiredResources: [], dependsOnKeys: ["b"] },
    { key: "b", name: "B", description: "Second", inputs: [], expectedOutputs: [], requiredResources: [], dependsOnKeys: ["a"] },
    { key: "c", name: "C", description: "Third", inputs: [], expectedOutputs: [], requiredResources: [], dependsOnKeys: ["missing"] }
  ];
  const errors = validateProcessPlan(plan);
  assert.ok(errors.some((error) => error.includes("dependency cycle")));
  assert.ok(errors.some((error) => error.includes("unknown process")));
});

test("failed processes can be retried while terminal states cannot be reopened", () => {
  const failed = { ...processFixture("failed"), completedAt: 300, retryCount: 1 };
  const queued = transitionProcess(failed, "queued", 400);
  assert.equal(queued.status, "queued");
  assert.equal(queued.completedAt, null);
  assert.equal(queued.retryCount, 2);
  assert.equal(queued.error, null);
  assert.throws(() => transitionProcess({ ...failed, retryCount: 2 }, "queued"), /retry limit/);
  assert.throws(() => transitionProcess(processFixture("completed"), "queued"), /Invalid process transition/);
});


test("execution run lifecycle is explicit and terminal states cannot restart", () => {
  const { brief, version } = fixture();
  const approval = approveBriefVersion(brief, version, "user-1");
  let run = createExecutionRun({ ...brief, status: "approved" }, version, approval, "user-1");
  run = transitionExecutionRun(run, "initializing", 500);
  run = transitionExecutionRun(run, "running", 600);
  run = transitionExecutionRun(run, "completed", 700);
  assert.equal(run.startedAt, 500);
  assert.equal(run.completedAt, 700);
  assert.throws(() => transitionExecutionRun(run, "running"), /Invalid execution transition/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { normaliseBriefProposal } from "../server/assistant";

const valid = {
  ready: true,
  clarificationQuestions: [],
  brief: {
    title: "JoyJoyZin distributor research",
    objective: "Identify qualified distributors in Gauteng",
    background: "The user wants new distribution partners.",
    requirements: ["Research wholesalers", "Validate contact details"],
    constraints: ["Do not contact prospects"],
    deliverables: ["Distributor report"],
    proposedProcesses: [
      { key: "research", name: "Research candidates", description: "Identify possible distributors", inputs: [], expectedOutputs: ["Candidate list"], requiredResources: ["browser", "model"], dependsOnKeys: [] },
      { key: "validate", name: "Validate candidates", description: "Check candidate fit and evidence", inputs: ["Candidate list"], expectedOutputs: ["Validated candidates"], requiredResources: ["browser"], dependsOnKeys: ["research"] },
      { key: "report", name: "Prepare report", description: "Prepare a sourced summary", inputs: ["Validated candidates"], expectedOutputs: ["Distributor report"], requiredResources: ["model"], dependsOnKeys: ["validate"] }
    ],
    requiredResources: ["browser", "model"],
    successCriteria: ["Each candidate has evidence and contact information"],
    approvalRequirements: ["Approve before execution"],
    executionConfig: {}
  }
};

test("brief proposal normalisation keeps dynamic process plans and infers required resources", () => {
  const result = normaliseBriefProposal(valid);
  assert.equal(result.ready, true);
  if (!result.ready) return;
  assert.equal(result.brief.proposedProcesses.length, 3);
  assert.deepEqual(result.brief.requiredResources, ["browser", "model"]);
});

test("brief proposal asks for missing information rather than manufacturing a plan", () => {
  const result = normaliseBriefProposal({ ready: false, clarificationQuestions: ["What is the target region?"] });
  assert.equal(result.ready, false);
  assert.deepEqual(result.clarificationQuestions, ["What is the target region?"]);
});

test("brief proposal rejects missing or cyclic process dependencies", () => {
  const broken = structuredClone(valid);
  broken.brief.proposedProcesses[0].dependsOnKeys = ["report"];
  assert.throws(() => normaliseBriefProposal(broken), /cycle/);
});

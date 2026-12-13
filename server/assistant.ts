import { validateProcessPlan } from "../src/domain/lifecycle.js";
import type { ProposedProcess } from "../src/domain/types.js";

/**
 * Pure brief normalisation shared by the local-first planning workflow.
 * It has no database, authentication or network dependency.
 */
export type NormalisedBriefProposal =
  | { ready: false; clarificationQuestions: string[] }
  | {
      ready: true;
      clarificationQuestions: string[];
      brief: {
        title: string;
        objective: string;
        background: string;
        requirements: string[];
        constraints: string[];
        deliverables: string[];
        proposedProcesses: ProposedProcess[];
        requiredResources: string[];
        successCriteria: string[];
        approvalRequirements: string[];
        executionConfig: Record<string, unknown>;
      };
    };

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim().slice(0, 2000) : fallback;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    .map((item) => item.trim().slice(0, 500));
}

export function normaliseBriefProposal(value: unknown): NormalisedBriefProposal {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The model did not return a brief object.");
  }
  const record = value as Record<string, unknown>;
  const questions = stringArray(record.clarificationQuestions);

  if (record.ready === false) {
    return {
      ready: false,
      clarificationQuestions: questions.length
        ? questions
        : ["Please clarify the remaining requirements before creating a brief."]
    };
  }
  if (record.ready !== true || !record.brief || typeof record.brief !== "object" || Array.isArray(record.brief)) {
    throw new Error("The model's brief response is incomplete.");
  }

  const raw = record.brief as Record<string, unknown>;
  const rawProcesses = Array.isArray(raw.proposedProcesses) ? raw.proposedProcesses : [];
  const proposedProcesses: ProposedProcess[] = rawProcesses.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("A proposed process is invalid.");
    }
    const process = item as Record<string, unknown>;
    return {
      key: stringValue(process.key, "process-" + (index + 1)),
      name: stringValue(process.name),
      description: stringValue(process.description),
      inputs: stringArray(process.inputs),
      expectedOutputs: stringArray(process.expectedOutputs),
      requiredResources: stringArray(process.requiredResources),
      dependsOnKeys: stringArray(process.dependsOnKeys)
    };
  });

  const brief = {
    title: stringValue(raw.title),
    objective: stringValue(raw.objective),
    background: stringValue(raw.background),
    requirements: stringArray(raw.requirements),
    constraints: stringArray(raw.constraints),
    deliverables: stringArray(raw.deliverables),
    proposedProcesses,
    requiredResources: stringArray(raw.requiredResources),
    successCriteria: stringArray(raw.successCriteria),
    approvalRequirements: stringArray(raw.approvalRequirements),
    executionConfig: raw.executionConfig && typeof raw.executionConfig === "object" && !Array.isArray(raw.executionConfig)
      ? raw.executionConfig as Record<string, unknown> : {}
  };

  if (!brief.title || !brief.objective) throw new Error("The brief needs a title and objective.");
  if (!brief.proposedProcesses.length) {
    throw new Error("The brief must propose at least one process before it can be approved.");
  }
  const errors = validateProcessPlan(brief.proposedProcesses);
  if (errors.length) throw new Error("The proposed process plan is invalid: " + errors.join(" "));
  brief.requiredResources = [...new Set([
    ...brief.requiredResources,
    ...brief.proposedProcesses.flatMap((process) => process.requiredResources)
  ])];
  if (!brief.approvalRequirements.length) {
    brief.approvalRequirements = ["User approval before execution."];
  }
  return { ready: true, clarificationQuestions: [], brief };
}

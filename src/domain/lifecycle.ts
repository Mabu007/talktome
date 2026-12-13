import type {
  ApprovalRecord,
  Brief,
  BriefVersion,
  ExecutionRun,
  ExecutionStatus,
  Process,
  ProcessDependency,
  ProcessStatus,
  ProposedProcess
} from "./types";

export type BriefVersionChanges = Partial<Pick<
  BriefVersion,
  | "title" | "objective" | "background" | "requirements" | "constraints"
  | "deliverables" | "proposedProcesses" | "requiredResources"
  | "successCriteria" | "approvalRequirements" | "executionConfig"
>>;

export type IdFactory = () => string;

const processTransitions: Record<ProcessStatus, readonly ProcessStatus[]> = {
  draft: ["queued", "cancelled"],
  queued: ["initializing", "cancelled"],
  initializing: ["running", "waiting", "blocked", "failed", "cancelled"],
  running: ["waiting", "completed", "failed", "cancelled"],
  waiting: ["queued", "running", "blocked", "failed", "cancelled"],
  blocked: ["queued", "cancelled"],
  completed: [],
  failed: ["queued", "cancelled"],
  cancelled: []
};

export function canTransitionProcess(from: ProcessStatus, to: ProcessStatus): boolean {
  return processTransitions[from].includes(to);
}

export function transitionProcess(process: Process, nextStatus: ProcessStatus, now = Date.now()): Process {
  if (!canTransitionProcess(process.status, nextStatus)) {
    throw new Error("Invalid process transition: " + process.status + " → " + nextStatus + ".");
  }
  if (process.status === "failed" && nextStatus === "queued" && process.retryCount >= process.maxRetries) {
    throw new Error("The process has reached its retry limit.");
  }

  return {
    ...process,
    status: nextStatus,
    startedAt: process.startedAt ?? (nextStatus === "initializing" || nextStatus === "running" ? now : null),
    completedAt: ["completed", "failed", "cancelled"].includes(nextStatus) ? now : null,
    retryCount: process.status === "failed" && nextStatus === "queued" ? process.retryCount + 1 : process.retryCount,
    error: nextStatus === "queued" && process.status === "failed" ? null : process.error,
    output: nextStatus === "queued" && process.status === "failed" ? null : process.output,
    updatedAt: now
  };
}

export function isProcessReady(
  processId: string,
  dependencies: ProcessDependency[],
  processes: Pick<Process, "id" | "status">[]
): boolean {
  const required = dependencies.filter((item) => item.processId === processId);
  if (required.length === 0) return true;
  const statusById = new Map(processes.map((process) => [process.id, process.status]));
  return required.every((dependency) => statusById.get(dependency.dependsOnProcessId) === "completed");
}

export function createNextBriefVersion(
  brief: Brief,
  current: BriefVersion,
  changes: BriefVersionChanges,
  createdBy: string,
  now = Date.now(),
  createId: IdFactory = () => crypto.randomUUID()
): { brief: Brief; version: BriefVersion } {
  if (current.briefId !== brief.id || current.id !== brief.currentVersionId) {
    throw new Error("The brief changed since this version was opened. Reload the latest version before editing.");
  }

  const version: BriefVersion = {
    ...current,
    ...changes,
    id: createId(),
    version: current.version + 1,
    requirements: [...(changes.requirements ?? current.requirements)],
    constraints: [...(changes.constraints ?? current.constraints)],
    deliverables: [...(changes.deliverables ?? current.deliverables)],
    proposedProcesses: (changes.proposedProcesses ?? current.proposedProcesses).map((process) => ({
      ...process,
      inputs: [...process.inputs],
      expectedOutputs: [...process.expectedOutputs],
      requiredResources: [...process.requiredResources],
      dependsOnKeys: [...process.dependsOnKeys]
    })),
    requiredResources: [...(changes.requiredResources ?? current.requiredResources)],
    successCriteria: [...(changes.successCriteria ?? current.successCriteria)],
    approvalRequirements: [...(changes.approvalRequirements ?? current.approvalRequirements)],
    executionConfig: JSON.parse(JSON.stringify(changes.executionConfig ?? current.executionConfig)) as BriefVersion["executionConfig"],
    createdBy,
    createdAt: now,
    changeSummary: "Updated brief"
  };

  return {
    brief: { ...brief, status: "draft", currentVersionId: version.id, updatedAt: now },
    version
  };
}

export function approveBriefVersion(
  brief: Brief,
  version: BriefVersion,
  approvedBy: string,
  permissions: string[] = [],
  now = Date.now(),
  createId: IdFactory = () => crypto.randomUUID()
): ApprovalRecord {
  if (brief.id !== version.briefId || brief.currentVersionId !== version.id) {
    throw new Error("Only the current brief version can be approved.");
  }
  if (brief.status !== "draft" && brief.status !== "pending_approval") {
    throw new Error("This brief is not awaiting approval.");
  }
  if (!approvedBy.trim()) throw new Error("An authenticated approver is required.");

  return {
    id: createId(),
    workspaceId: brief.workspaceId,
    briefId: brief.id,
    briefVersionId: version.id,
    status: "approved",
    approvedBy,
    approvedAt: now,
    permissions: [...new Set(permissions)],
    notes: null
  };
}

export function createExecutionRun(
  brief: Brief,
  version: BriefVersion,
  approval: ApprovalRecord,
  requestedBy: string,
  now = Date.now(),
  createId: IdFactory = () => crypto.randomUUID()
): ExecutionRun {
  if (brief.id !== version.briefId || brief.currentVersionId !== version.id) {
    throw new Error("The approved brief version is no longer current. Approve the latest version before execution.");
  }
  if (approval.briefId !== brief.id || approval.briefVersionId !== version.id ||
      approval.workspaceId !== brief.workspaceId || approval.status !== "approved") {
    throw new Error("A valid approval for this exact brief version is required.");
  }
  if (!requestedBy.trim()) {
    throw new Error("An authenticated execution requester is required.");
  }
  if (brief.status !== "approved" && brief.status !== "scheduled") {
    throw new Error("The brief must be approved before it can execute.");
  }

  const processes: ProposedProcess[] = version.proposedProcesses.map((process) => ({
    ...process,
    inputs: [...process.inputs],
    expectedOutputs: [...process.expectedOutputs],
    requiredResources: [...process.requiredResources],
    dependsOnKeys: [...process.dependsOnKeys]
  }));

  return {
    id: createId(),
    workspaceId: brief.workspaceId,
    briefId: brief.id,
    briefVersionId: version.id,
    approvalId: approval.id,
    status: "queued",
    planSnapshot: {
      briefTitle: version.title,
      objective: version.objective,
      background: version.background,
      briefVersion: version.version,
      requirements: [...version.requirements],
      constraints: [...version.constraints],
      deliverables: [...version.deliverables],
      processes,
      requiredResources: [...version.requiredResources],
      successCriteria: [...version.successCriteria],
      approvalRequirements: [...version.approvalRequirements],
      executionConfig: JSON.parse(JSON.stringify(version.executionConfig)) as BriefVersion["executionConfig"]
    },
    requestedBy,
    createdAt: now,
    startedAt: null,
    completedAt: null
  };
}

export function validateProcessPlan(processes: ProposedProcess[]): string[] {
  const errors: string[] = [];
  const keys = new Set<string>();

  for (const process of processes) {
    if (!process.key.trim()) errors.push("Every proposed process needs a stable key.");
    if (keys.has(process.key)) errors.push("Duplicate process key: " + process.key + ".");
    keys.add(process.key);
    if (!process.name.trim()) errors.push("Process " + process.key + " needs a name.");
    if (!process.description.trim()) errors.push("Process " + process.key + " needs a description.");
  }

  for (const process of processes) {
    for (const dependency of process.dependsOnKeys) {
      if (dependency === process.key) errors.push("Process " + process.key + " cannot depend on itself.");
      else if (!processes.some((candidate) => candidate.key === dependency)) {
        errors.push("Process " + process.key + " depends on unknown process " + dependency + ".");
      }
    }
  }

  const visited = new Set<string>();
  const active = new Set<string>();
  const byKey = new Map(processes.map((process) => [process.key, process]));
  const visit = (key: string): void => {
    if (active.has(key)) {
      errors.push("The process plan contains a dependency cycle.");
      return;
    }
    if (visited.has(key)) return;
    active.add(key);
    for (const dependency of byKey.get(key)?.dependsOnKeys || []) {
      if (byKey.has(dependency)) visit(dependency);
    }
    active.delete(key);
    visited.add(key);
  };
  for (const process of processes) visit(process.key);

  return [...new Set(errors)];
}


const executionTransitions: Record<ExecutionStatus, readonly ExecutionStatus[]> = {
  queued: ["initializing", "cancelled"],
  initializing: ["running", "waiting", "failed", "cancelled"],
  running: ["waiting", "completed", "failed", "cancelled"],
  waiting: ["running", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: []
};

export function canTransitionExecutionRun(from: ExecutionStatus, to: ExecutionStatus): boolean {
  return executionTransitions[from].includes(to);
}

export function transitionExecutionRun(run: ExecutionRun, nextStatus: ExecutionStatus, now = Date.now()): ExecutionRun {
  if (!canTransitionExecutionRun(run.status, nextStatus)) {
    throw new Error("Invalid execution transition: " + run.status + " → " + nextStatus + ".");
  }

  return {
    ...run,
    status: nextStatus,
    startedAt: run.startedAt ?? (nextStatus === "initializing" || nextStatus === "running" ? now : null),
    completedAt: ["completed", "failed", "cancelled"].includes(nextStatus) ? now : null
  };
}

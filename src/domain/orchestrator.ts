import type {
  ExecutionRun,
  Process,
  ProcessDependency,
  ProcessProgress,
  ProposedProcess
} from "./types";
import { isProcessReady, validateProcessPlan } from "./lifecycle";

export type IdFactory = () => string;

export interface MaterializedProcessPlan {
  processes: Process[];
  dependencies: ProcessDependency[];
}

export function materializeProcessPlan(
  run: ExecutionRun,
  now = Date.now(),
  createId: IdFactory = () => crypto.randomUUID()
): MaterializedProcessPlan {
  const plan = run.planSnapshot.processes;
  const errors = validateProcessPlan(plan);
  if (errors.length) throw new Error("The execution plan is invalid: " + errors.join(" "));

  const processIds = new Map<string, string>();
  for (const proposed of plan) processIds.set(proposed.key, createId());

  const progress: ProcessProgress = {
    percent: null,
    currentActivity: "Queued for execution",
    completedUnits: null,
    totalUnits: null,
    updatedAt: now
  };

  const processes: Process[] = plan.map((proposed: ProposedProcess) => ({
    id: processIds.get(proposed.key)!,
    planKey: proposed.key,
    workspaceId: run.workspaceId,
    executionRunId: run.id,
    briefId: run.briefId,
    briefVersionId: run.briefVersionId,
    name: proposed.name,
    description: proposed.description,
    inputs: {},
    expectedOutputs: [...proposed.expectedOutputs],
    requiredResources: [...proposed.requiredResources],
    status: proposed.dependsOnKeys.length ? "blocked" : "queued",
    progress: { ...progress },
    startedAt: null,
    completedAt: null,
    output: null,
    error: null,
    retryCount: 0,
    maxRetries: 2,
    createdAt: now,
    updatedAt: now
  }));

  const dependencies: ProcessDependency[] = plan.flatMap((proposed) =>
    proposed.dependsOnKeys.map((dependencyKey) => ({
      processId: processIds.get(proposed.key)!,
      dependsOnProcessId: processIds.get(dependencyKey)!,
      kind: "completion" as const
    }))
  );

  return { processes, dependencies };
}

export interface ProcessBatch {
  processes: Process[];
  runnableProcessIds: string[];
  blockedProcessIds: string[];
  availableSlots: number;
}

export function selectRunnableProcessBatch(
  processes: Process[],
  dependencies: ProcessDependency[],
  maxConcurrent = 3
): ProcessBatch {
  const limit = Math.max(1, Math.min(32, Math.floor(maxConcurrent)));
  const activeCount = processes.filter((process) =>
    process.status === "initializing" || process.status === "running"
  ).length;
  const availableSlots = Math.max(0, limit - activeCount);

  const ready = processes.filter((process) =>
    (process.status === "queued" || process.status === "blocked") &&
    isProcessReady(process.id, dependencies, processes)
  );
  const selected = ready.slice(0, availableSlots);
  const selectedIds = new Set(selected.map((process) => process.id));

  return {
    processes,
    runnableProcessIds: selected.map((process) => process.id),
    blockedProcessIds: processes
      .filter((process) => process.status === "blocked" && !selectedIds.has(process.id))
      .map((process) => process.id),
    availableSlots
  };
}

export function deriveExecutionOutcome(
  processes: Pick<Process, "status">[]
): "queued" | "running" | "waiting" | "completed" | "failed" | "cancelled" {
  if (processes.length === 0) throw new Error("An execution run cannot complete without processes.");

  const terminal = processes.every((process) =>
    process.status === "completed" || process.status === "failed" || process.status === "cancelled"
  );
  if (terminal) {
    if (processes.some((process) => process.status === "failed")) return "failed";
    if (processes.some((process) => process.status === "cancelled")) return "cancelled";
    return "completed";
  }

  if (processes.some((process) => process.status === "running" || process.status === "initializing")) {
    return "running";
  }
  if (processes.some((process) => process.status === "waiting" || process.status === "blocked")) {
    return "waiting";
  }
  return "queued";
}

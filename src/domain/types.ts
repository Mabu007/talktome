export type EntityId = string;
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type BriefStatus = "draft" | "pending_approval" | "approved" | "scheduled" | "archived";
export type BriefCreationMethod = "conversation" | "manual" | "existing_work";
export type ExecutionStatus = "queued" | "initializing" | "running" | "waiting" | "completed" | "failed" | "cancelled";
export type ProcessStatus = "draft" | "queued" | "initializing" | "running" | "waiting" | "blocked" | "completed" | "failed" | "cancelled";
export type ResourceKind = "terminal" | "browser" | "application" | "model" | "api" | "database" | "filesystem" | "cloud";
export type ResourceStatus = "available" | "not_configured" | "disconnected" | "degraded" | "unavailable";
export type ArtifactKind = "document" | "report" | "image" | "video" | "code" | "website" | "spreadsheet" | "data" | "file" | "external_change";
export type ReviewStatus = "not_required" | "pending" | "accepted" | "changes_requested" | "rejected";
export type ReviewDecision = "accepted" | "changes_requested" | "rejected";
export type AutomationStatus = "draft" | "active" | "paused" | "disabled" | "failed";
export type AutomationTrigger = "manual" | "one_time" | "recurring";

export interface Workspace {
  id: EntityId;
  name: string;
  ownerUserId: EntityId;
  createdAt: number;
  updatedAt: number;
}

export interface Conversation {
  id: EntityId;
  workspaceId: EntityId;
  title: string;
  status: "active" | "archived";
  createdAt: number;
  updatedAt: number;
}

export interface ConversationMessage {
  id: EntityId;
  conversationId: EntityId;
  role: "user" | "assistant" | "system";
  content: string;
  contextReferenceIds: EntityId[];
  createdAt: number;
}

export interface ContextReference {
  id: EntityId;
  workspaceId: EntityId;
  sourceKind: "conversation" | "brief" | "process" | "artifact" | "file" | "application" | "repository" | "external";
  sourceId: EntityId | null;
  label: string;
  uri: string | null;
  excerpt: string | null;
  accessedAt: number | null;
  metadata: Record<string, JsonValue>;
  createdAt: number;
}

export interface ProposedProcess {
  key: string;
  name: string;
  description: string;
  inputs: string[];
  expectedOutputs: string[];
  requiredResources: string[];
  dependsOnKeys: string[];
}

export interface BriefVersion {
  id: EntityId;
  briefId: EntityId;
  version: number;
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
  executionConfig: Record<string, JsonValue>;
  changeSummary: string;
  createdBy: EntityId;
  createdAt: number;
}

export interface Brief {
  id: EntityId;
  workspaceId: EntityId;
  title: string;
  status: BriefStatus;
  creationMethod: BriefCreationMethod;
  originConversationId: EntityId | null;
  currentVersionId: EntityId;
  createdBy: EntityId;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
}

export interface ApprovalRecord {
  id: EntityId;
  workspaceId: EntityId;
  briefId: EntityId;
  briefVersionId: EntityId;
  status: "approved" | "revoked";
  approvedBy: EntityId;
  approvedAt: number;
  permissions: string[];
  notes: string | null;
}

export interface ProcessDependency {
  processId: EntityId;
  dependsOnProcessId: EntityId;
  kind: "completion" | "data";
}

export interface ProcessProgress {
  percent: number | null;
  currentActivity: string;
  completedUnits: number | null;
  totalUnits: number | null;
  updatedAt: number;
}

export interface Process {
  id: EntityId;
  planKey: string;
  workspaceId: EntityId;
  executionRunId: EntityId;
  briefId: EntityId;
  briefVersionId: EntityId;
  name: string;
  description: string;
  inputs: Record<string, JsonValue>;
  expectedOutputs: string[];
  requiredResources: string[];
  status: ProcessStatus;
  progress: ProcessProgress;
  startedAt: number | null;
  completedAt: number | null;
  output: Record<string, JsonValue> | null;
  error: string | null;
  retryCount: number;
  maxRetries: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExecutionPlanSnapshot {
  briefTitle: string;
  objective: string;
  background: string;
  briefVersion: number;
  requirements: string[];
  constraints: string[];
  deliverables: string[];
  processes: ProposedProcess[];
  requiredResources: string[];
  successCriteria: string[];
  approvalRequirements: string[];
  executionConfig: Record<string, JsonValue>;
}

export interface ExecutionRun {
  id: EntityId;
  workspaceId: EntityId;
  briefId: EntityId;
  briefVersionId: EntityId;
  approvalId: EntityId;
  status: ExecutionStatus;
  planSnapshot: ExecutionPlanSnapshot;
  requestedBy: EntityId;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
}

export interface ResourceDefinition {
  id: EntityId;
  workspaceId: EntityId;
  kind: ResourceKind;
  provider: string;
  name: string;
  status: ResourceStatus;
  capabilities: string[];
  publicConfiguration: Record<string, JsonValue>;
  credentialReference: string | null;
  lastCheckedAt: number | null;
}

export interface ResourceSession {
  id: EntityId;
  workspaceId: EntityId;
  executionRunId: EntityId;
  processId: EntityId;
  resourceId: EntityId;
  status: "provisioning" | "active" | "expired" | "failed" | "closed";
  externalSessionReference: string | null;
  expiresAt: number | null;
  metadata: Record<string, JsonValue>;
  createdAt: number;
  closedAt: number | null;
}

export interface ExecutionEvent {
  id: EntityId;
  workspaceId: EntityId;
  executionRunId: EntityId;
  processId: EntityId | null;
  type: string;
  level: "debug" | "info" | "warning" | "error";
  message: string;
  payload: Record<string, JsonValue>;
  createdAt: number;
}

export interface Artifact {
  id: EntityId;
  workspaceId: EntityId;
  briefId: EntityId;
  executionRunId: EntityId;
  processId: EntityId;
  kind: ArtifactKind;
  name: string;
  description: string;
  storageProvider: string;
  storageReference: string;
  currentVersion: number;
  reviewStatus: ReviewStatus;
  metadata: Record<string, JsonValue>;
  createdAt: number;
  updatedAt: number;
}

export interface ArtifactVersion {
  id: EntityId;
  workspaceId: EntityId;
  artifactId: EntityId;
  version: number;
  storageReference: string;
  mimeType: string | null;
  checksum: string | null;
  sizeBytes: number | null;
  createdByProcessId: EntityId | null;
  createdAt: number;
}

export interface Review {
  id: EntityId;
  workspaceId: EntityId;
  artifactId: EntityId;
  artifactVersionId: EntityId;
  reviewerId: EntityId;
  decision: ReviewDecision;
  feedback: string;
  createdAt: number;
}

export interface Automation {
  id: EntityId;
  workspaceId: EntityId;
  briefId: EntityId;
  approvedBriefVersionId: EntityId;
  approvalId: EntityId;
  status: AutomationStatus;
  trigger: AutomationTrigger;
  timeZone: string;
  schedule: Record<string, JsonValue>;
  nextRunAt: number | null;
  lastRunAt: number | null;
  createdAt: number;
  updatedAt: number;
}

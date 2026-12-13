import { supabase } from "./supabase";
import type { ProposedProcess } from "../domain/types";

function database() {
  if (!supabase) throw new Error("Supabase is not configured. Add the Supabase project URL and publishable key.");
  return supabase as any;
}

function unwrap<T>(result: { data: T; error: unknown }): T {
  if (result.error) {
    const error = result.error as { message?: string; code?: string };
    throw new Error(error.message || "The workspace database request failed.");
  }
  return result.data;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  owner_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface ConversationRecord {
  id: string;
  workspace_id: string;
  title: string;
  status: "active" | "archived";
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface MessageRecord {
  id: string;
  workspace_id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at: string;
}

export interface BriefRecord {
  id: string;
  workspace_id: string;
  title: string;
  creation_method: "conversation" | "manual" | "existing_work";
  source_conversation_id: string | null;
  status: "draft" | "pending_approval" | "approved" | "scheduled" | "archived";
  current_version_id: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface BriefVersionRecord {
  id: string;
  workspace_id: string;
  brief_id: string;
  version_number: number;
  title: string;
  objective: string;
  background: string;
  requirements: string[];
  constraints: string[];
  deliverables: string[];
  proposed_processes: ProposedProcess[];
  required_resources: string[];
  success_criteria: string[];
  approval_requirements: string[];
  execution_config: Record<string, unknown>;
  change_summary: string;
  created_by: string;
  created_at: string;
}

export interface ApprovalRecord {
  id: string;
  workspace_id: string;
  brief_id: string;
  brief_version_id: string;
  status: "approved" | "revoked";
  approved_by: string;
  approved_at: string;
  permissions: string[];
  notes: string | null;
}

export interface ExecutionRunRecord {
  id: string;
  workspace_id: string;
  brief_id: string;
  brief_version_id: string;
  approval_id: string;
  status: "queued" | "initializing" | "running" | "waiting" | "completed" | "failed" | "cancelled";
  plan_snapshot: Record<string, unknown>;
  requested_by: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface ProcessRecord {
  id: string;
  workspace_id: string;
  execution_run_id: string;
  brief_id: string;
  brief_version_id: string;
  process_key: string;
  name: string;
  description: string;
  inputs: Record<string, unknown>;
  expected_outputs: string[];
  required_resources: string[];
  status: "draft" | "queued" | "initializing" | "running" | "waiting" | "blocked" | "completed" | "failed" | "cancelled";
  progress: {
    percent: number | null;
    currentActivity: string;
    completedUnits: number | null;
    totalUnits: number | null;
    updatedAt: number;
  };
  output: Record<string, unknown> | null;
  error: string | null;
  retry_count: number;
  max_retries: number;
  created_at: string;
  updated_at: string;
}

export interface EventRecord {
  id: string;
  process_id: string | null;
  execution_run_id: string;
  event_type: string;
  level: "debug" | "info" | "warning" | "error";
  message: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface ArtifactRecord {
  id: string;
  brief_id: string;
  execution_run_id: string;
  process_id: string;
  kind: string;
  name: string;
  description: string;
  storage_provider: string;
  storage_reference: string;
  current_version: number;
  review_status: "not_required" | "pending" | "accepted" | "changes_requested" | "rejected";
  created_at: string;
  updated_at: string;
}

export interface AutomationRecord {
  id: string;
  brief_id: string;
  approved_brief_version_id: string;
  approval_id: string;
  status: "draft" | "active" | "paused" | "disabled" | "failed";
  trigger_type: "manual" | "one_time" | "recurring";
  time_zone: string;
  schedule_spec: Record<string, unknown>;
  next_run_at: string | null;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function getOrCreateWorkspace(userId: string): Promise<WorkspaceRecord> {
  const db = database();
  const existing = unwrap(await db.from("workspaces")
    .select("*")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle());
  if (existing) return existing as WorkspaceRecord;

  const created = unwrap(await db.from("workspaces")
    .insert({ name: "My workspace", owner_user_id: userId })
    .select("*")
    .single());
  return created as WorkspaceRecord;
}

export async function listConversations(workspaceId: string): Promise<ConversationRecord[]> {
  return (unwrap(await database().from("conversations")
    .select("*").eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false })) || []) as ConversationRecord[];
}

export async function createConversation(workspaceId: string, userId: string, title = "New conversation"): Promise<ConversationRecord> {
  return unwrap(await database().from("conversations")
    .insert({ workspace_id: workspaceId, created_by: userId, title })
    .select("*").single()) as ConversationRecord;
}

export async function listMessages(workspaceId: string, conversationId: string): Promise<MessageRecord[]> {
  return (unwrap(await database().from("messages")
    .select("*").eq("workspace_id", workspaceId).eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })) || []) as MessageRecord[];
}

export async function appendMessage(
  workspaceId: string,
  conversationId: string,
  role: MessageRecord["role"],
  content: string
): Promise<MessageRecord> {
  const message = unwrap(await database().from("messages")
    .insert({ workspace_id: workspaceId, conversation_id: conversationId, role, content })
    .select("*").single()) as MessageRecord;
  await database().from("conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("workspace_id", workspaceId).eq("id", conversationId);
  return message;
}

export async function listBriefs(workspaceId: string): Promise<BriefRecord[]> {
  return (unwrap(await database().from("briefs")
    .select("*").eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false })) || []) as BriefRecord[];
}

export async function getBriefVersion(workspaceId: string, briefId: string, versionId?: string): Promise<BriefVersionRecord> {
  const query = database().from("brief_versions").select("*")
    .eq("workspace_id", workspaceId).eq("brief_id", briefId);
  const result = versionId
    ? await query.eq("id", versionId).single()
    : await query.order("version_number", { ascending: false }).limit(1).single();
  return unwrap(result) as BriefVersionRecord;
}

export interface BriefDraftInput {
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
  executionConfig?: Record<string, unknown>;
  creationMethod?: "conversation" | "manual" | "existing_work";
  sourceConversationId?: string | null;
}

export async function listBriefVersions(workspaceId: string, briefId: string): Promise<BriefVersionRecord[]> {
  return (unwrap(await database().from("brief_versions").select("*")
    .eq("workspace_id", workspaceId).eq("brief_id", briefId)
    .order("version_number", { ascending: false })) || []) as BriefVersionRecord[];
}

export async function createBrief(workspaceId: string, input: BriefDraftInput): Promise<{ briefId: string; briefVersionId: string; version: number }> {
  const result = unwrap(await database().rpc("create_brief_with_version", {
    p_workspace_id: workspaceId,
    p_title: input.title,
    p_objective: input.objective,
    p_background: input.background,
    p_requirements: input.requirements,
    p_constraints: input.constraints,
    p_deliverables: input.deliverables,
    p_proposed_processes: input.proposedProcesses,
    p_required_resources: input.requiredResources,
    p_success_criteria: input.successCriteria,
    p_approval_requirements: input.approvalRequirements,
    p_execution_config: input.executionConfig || {},
    p_creation_method: input.creationMethod || "manual",
    p_source_conversation_id: input.sourceConversationId || null
  }));
  return result as { briefId: string; briefVersionId: string; version: number };
}

export async function editBriefVersion(
  workspaceId: string,
  briefId: string,
  expectedVersionId: string,
  changes: Partial<BriefDraftInput>,
  changeSummary = "Updated brief"
): Promise<{ briefId: string; briefVersionId: string; version: number }> {
  const result = unwrap(await database().rpc("edit_brief_version", {
    p_workspace_id: workspaceId,
    p_brief_id: briefId,
    p_expected_version_id: expectedVersionId,
    p_changes: {
      ...changes,
      proposedProcesses: changes.proposedProcesses
    },
    p_change_summary: changeSummary
  }));
  return result as { briefId: string; briefVersionId: string; version: number };
}

export async function getLatestApproval(workspaceId: string, briefId: string, versionId: string): Promise<ApprovalRecord | null> {
  const result = unwrap(await database().from("approvals").select("*")
    .eq("workspace_id", workspaceId).eq("brief_id", briefId).eq("brief_version_id", versionId)
    .eq("status", "approved").order("approved_at", { ascending: false }).limit(1).maybeSingle());
  return result as ApprovalRecord | null;
}

export async function approveBriefVersion(
  workspaceId: string,
  briefId: string,
  versionId: string,
  permissions: string[] = [],
  notes = ""
): Promise<string> {
  return unwrap(await database().rpc("approve_brief_version", {
    p_workspace_id: workspaceId,
    p_brief_id: briefId,
    p_brief_version_id: versionId,
    p_permissions: permissions,
    p_notes: notes || null
  })) as string;
}

export async function createExecutionRun(
  workspaceId: string,
  briefId: string,
  versionId: string,
  approvalId: string
): Promise<{ executionRunId: string; processCount: number; status: "queued" }> {
  return unwrap(await database().rpc("create_execution_run", {
    p_workspace_id: workspaceId,
    p_brief_id: briefId,
    p_brief_version_id: versionId,
    p_approval_id: approvalId
  })) as { executionRunId: string; processCount: number; status: "queued" };
}

export async function listExecutionRuns(workspaceId: string): Promise<ExecutionRunRecord[]> {
  return (unwrap(await database().from("execution_runs").select("*")
    .eq("workspace_id", workspaceId).order("created_at", { ascending: false })) || []) as ExecutionRunRecord[];
}

export async function listProcesses(workspaceId: string): Promise<ProcessRecord[]> {
  return (unwrap(await database().from("processes").select("*")
    .eq("workspace_id", workspaceId).order("created_at", { ascending: false })) || []) as ProcessRecord[];
}

export async function listEvents(workspaceId: string, executionRunId: string, processId?: string): Promise<EventRecord[]> {
  let query = database().from("execution_events").select("*")
    .eq("workspace_id", workspaceId).eq("execution_run_id", executionRunId)
    .order("created_at", { ascending: false }).limit(100);
  if (processId) query = query.eq("process_id", processId);
  return (unwrap(await query) || []) as EventRecord[];
}

export async function listArtifacts(workspaceId: string): Promise<ArtifactRecord[]> {
  return (unwrap(await database().from("artifacts").select("*")
    .eq("workspace_id", workspaceId).order("created_at", { ascending: false })) || []) as ArtifactRecord[];
}

export async function listAutomations(workspaceId: string): Promise<AutomationRecord[]> {
  return (unwrap(await database().from("automations").select("*")
    .eq("workspace_id", workspaceId).order("created_at", { ascending: false })) || []) as AutomationRecord[];
}

export async function createAutomationDraft(input: {
  workspaceId: string;
  briefId: string;
  versionId: string;
  approvalId: string;
  trigger: "manual" | "one_time" | "recurring";
  timeZone: string;
  schedule: Record<string, unknown>;
  nextRunAt?: string | null;
}): Promise<AutomationRecord> {
  return unwrap(await database().from("automations").insert({
    workspace_id: input.workspaceId,
    brief_id: input.briefId,
    approved_brief_version_id: input.versionId,
    approval_id: input.approvalId,
    trigger_type: input.trigger,
    time_zone: input.timeZone,
    schedule_spec: input.schedule,
    next_run_at: input.nextRunAt || null,
    status: "draft"
  }).select("*").single()) as AutomationRecord;
}

export async function listResources(workspaceId: string): Promise<any[]> {
  return (unwrap(await database().from("resource_definitions").select("*")
    .eq("workspace_id", workspaceId).order("kind", { ascending: true })) || []) as any[];
}

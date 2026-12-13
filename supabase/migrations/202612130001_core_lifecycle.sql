-- eSirVibe core lifecycle schema
-- Apply once in a Supabase project after enabling Supabase Auth.
-- The browser uses only the public anon key; provider secrets stay server-side.

create extension if not exists pgcrypto;

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My workspace',
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create or replace function public.is_workspace_member(target_workspace_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = target_workspace_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_workspace_admin(target_workspace_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = target_workspace_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

create or replace function public.add_workspace_owner()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.owner_user_id, 'owner')
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists workspaces_add_owner on public.workspaces;
create trigger workspaces_add_owner after insert on public.workspaces
for each row execute function public.add_workspace_owner();

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.reject_immutable_mutation()
returns trigger language plpgsql set search_path = public
as $$
begin
  raise exception '% records are immutable; create a new version or event instead', tg_table_name;
end;
$$;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null default 'New conversation',
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid not null,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, conversation_id)
    references public.conversations(workspace_id, id) on delete cascade
);

create table if not exists public.context_references (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_kind text not null,
  source_id uuid,
  label text not null,
  uri text,
  excerpt text,
  accessed_at timestamptz,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);



create table if not exists public.message_context_references (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  message_id uuid not null,
  context_reference_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (message_id, context_reference_id),
  foreign key (workspace_id, message_id)
    references public.messages(workspace_id, id) on delete cascade,
  foreign key (workspace_id, context_reference_id)
    references public.context_references(workspace_id, id) on delete cascade
);

create table if not exists public.briefs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null,
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'scheduled', 'archived')),
  current_version_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (workspace_id, id)
);

create table if not exists public.brief_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brief_id uuid not null,
  version_number integer not null check (version_number > 0),
  title text not null,
  objective text not null,
  background text not null default '',
  requirements jsonb not null default '[]',
  constraints jsonb not null default '[]',
  deliverables jsonb not null default '[]',
  proposed_processes jsonb not null default '[]',
  required_resources jsonb not null default '[]',
  success_criteria jsonb not null default '[]',
  approval_requirements jsonb not null default '[]',
  execution_config jsonb not null default '{}',
  change_summary text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (brief_id, version_number),
  unique (brief_id, id),
  unique (workspace_id, brief_id, id),
  foreign key (workspace_id, brief_id)
    references public.briefs(workspace_id, id) on delete cascade
);

alter table public.briefs
  drop constraint if exists briefs_current_version_fk;
alter table public.briefs
  add constraint briefs_current_version_fk
  foreign key (workspace_id, id, current_version_id)
  references public.brief_versions(workspace_id, brief_id, id)
  deferrable initially deferred;

create table if not exists public.approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brief_id uuid not null,
  brief_version_id uuid not null,
  status text not null default 'approved' check (status in ('approved', 'revoked')),
  approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null default now(),
  permissions jsonb not null default '[]',
  notes text,
  unique (workspace_id, brief_id, brief_version_id, id),
  foreign key (workspace_id, brief_id)
    references public.briefs(workspace_id, id) on delete cascade,
  foreign key (workspace_id, brief_id, brief_version_id)
    references public.brief_versions(workspace_id, brief_id, id) on delete cascade
);

create table if not exists public.execution_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brief_id uuid not null,
  brief_version_id uuid not null,
  approval_id uuid not null,
  status text not null default 'queued' check (status in ('queued', 'initializing', 'running', 'waiting', 'completed', 'failed', 'cancelled')),
  plan_snapshot jsonb not null,
  requested_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, id, brief_id, brief_version_id),
  foreign key (workspace_id, brief_id, brief_version_id)
    references public.brief_versions(workspace_id, brief_id, id) on delete restrict,
  foreign key (workspace_id, brief_id, brief_version_id, approval_id)
    references public.approvals(workspace_id, brief_id, brief_version_id, id) on delete restrict
);

create table if not exists public.processes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  execution_run_id uuid not null,
  brief_id uuid not null,
  brief_version_id uuid not null,
  process_key text not null,
  name text not null,
  description text not null default '',
  inputs jsonb not null default '{}',
  expected_outputs jsonb not null default '[]',
  required_resources jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft', 'queued', 'initializing', 'running', 'waiting', 'blocked', 'completed', 'failed', 'cancelled')),
  progress jsonb not null default '{"percent":null,"currentActivity":"","completedUnits":null,"totalUnits":null}',
  output jsonb,
  error text,
  retry_count integer not null default 0 check (retry_count >= 0),
  max_retries integer not null default 2 check (max_retries >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (execution_run_id, process_key),
  unique (workspace_id, id),
  unique (workspace_id, id, execution_run_id),
  unique (workspace_id, id, execution_run_id, brief_id, brief_version_id),
  foreign key (workspace_id, execution_run_id, brief_id, brief_version_id)
    references public.execution_runs(workspace_id, id, brief_id, brief_version_id) on delete cascade
);

create table if not exists public.process_dependencies (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  process_id uuid not null,
  depends_on_process_id uuid not null,
  execution_run_id uuid not null,
  dependency_kind text not null default 'completion' check (dependency_kind in ('completion', 'data')),
  primary key (process_id, depends_on_process_id),
  check (process_id <> depends_on_process_id),
  foreign key (workspace_id, process_id, execution_run_id)
    references public.processes(workspace_id, id, execution_run_id) on delete cascade,
  foreign key (workspace_id, depends_on_process_id, execution_run_id)
    references public.processes(workspace_id, id, execution_run_id) on delete cascade
);

create table if not exists public.resource_definitions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('terminal', 'browser', 'application', 'model', 'api', 'database', 'filesystem', 'cloud')),
  provider text not null,
  name text not null,
  status text not null default 'not_configured' check (status in ('available', 'not_configured', 'disconnected', 'degraded', 'unavailable')),
  capabilities jsonb not null default '[]',
  public_configuration jsonb not null default '{}',
  credential_reference text,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create table if not exists public.resource_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  execution_run_id uuid not null,
  process_id uuid not null,
  resource_id uuid not null,
  status text not null default 'provisioning' check (status in ('provisioning', 'active', 'expired', 'failed', 'closed')),
  external_session_reference text,
  expires_at timestamptz,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  foreign key (workspace_id, execution_run_id)
    references public.execution_runs(workspace_id, id) on delete cascade,
  foreign key (workspace_id, process_id, execution_run_id)
    references public.processes(workspace_id, id, execution_run_id) on delete cascade,
  foreign key (workspace_id, resource_id)
    references public.resource_definitions(workspace_id, id) on delete restrict
);

create table if not exists public.execution_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  execution_run_id uuid not null,
  process_id uuid,
  event_type text not null,
  level text not null default 'info' check (level in ('debug', 'info', 'warning', 'error')),
  message text not null,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (workspace_id, execution_run_id)
    references public.execution_runs(workspace_id, id) on delete cascade,
  foreign key (workspace_id, process_id, execution_run_id)
    references public.processes(workspace_id, id, execution_run_id) on delete set null (process_id)
);

create table if not exists public.artifacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brief_id uuid not null,
  execution_run_id uuid not null,
  process_id uuid not null,
  brief_version_id uuid not null,
  kind text not null check (kind in ('document', 'report', 'image', 'video', 'code', 'website', 'spreadsheet', 'data', 'file', 'external_change')),
  name text not null,
  description text not null default '',
  storage_provider text not null,
  storage_reference text not null,
  current_version integer not null default 1,
  review_status text not null default 'pending' check (review_status in ('not_required', 'pending', 'accepted', 'changes_requested', 'rejected')),
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, process_id, execution_run_id, brief_id, brief_version_id)
    references public.processes(workspace_id, id, execution_run_id, brief_id, brief_version_id) on delete restrict
);

create table if not exists public.artifact_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  artifact_id uuid not null,
  version_number integer not null check (version_number > 0),
  storage_reference text not null,
  mime_type text,
  checksum text,
  size_bytes bigint,
  created_by_process_id uuid,
  created_at timestamptz not null default now(),
  unique (artifact_id, version_number),
  unique (workspace_id, artifact_id, id),
  foreign key (workspace_id, artifact_id)
    references public.artifacts(workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by_process_id)
    references public.processes(workspace_id, id) on delete set null (created_by_process_id)
);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  artifact_id uuid not null,
  artifact_version_id uuid not null,
  reviewer_id uuid not null references auth.users(id),
  decision text not null check (decision in ('accepted', 'changes_requested', 'rejected')),
  feedback text not null default '',
  created_at timestamptz not null default now(),
  foreign key (workspace_id, artifact_id)
    references public.artifacts(workspace_id, id) on delete cascade,
  foreign key (workspace_id, artifact_id, artifact_version_id)
    references public.artifact_versions(workspace_id, artifact_id, id) on delete restrict
);

create table if not exists public.automations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brief_id uuid not null,
  approved_brief_version_id uuid not null,
  approval_id uuid not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'disabled', 'failed')),
  trigger_type text not null default 'manual' check (trigger_type in ('manual', 'one_time', 'recurring')),
  time_zone text not null default 'Africa/Johannesburg',
  schedule_spec jsonb not null default '{}',
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, brief_id, approved_brief_version_id, approval_id)
    references public.approvals(workspace_id, brief_id, brief_version_id, id) on delete restrict
);

create index if not exists conversations_workspace_updated_idx on public.conversations (workspace_id, updated_at desc);
create index if not exists messages_conversation_created_idx on public.messages (conversation_id, created_at);
create index if not exists briefs_workspace_status_updated_idx on public.briefs (workspace_id, status, updated_at desc);
create index if not exists brief_versions_brief_version_idx on public.brief_versions (brief_id, version_number desc);
create index if not exists runs_workspace_created_idx on public.execution_runs (workspace_id, created_at desc);
create index if not exists processes_run_status_idx on public.processes (execution_run_id, status);
create index if not exists events_run_created_idx on public.execution_events (execution_run_id, created_at);
create index if not exists artifacts_workspace_created_idx on public.artifacts (workspace_id, created_at desc);
create index if not exists automations_due_idx on public.automations (status, next_run_at) where status = 'active';

create trigger conversations_updated_at before update on public.conversations
for each row execute function public.set_updated_at();
create trigger briefs_updated_at before update on public.briefs
for each row execute function public.set_updated_at();
create trigger processes_updated_at before update on public.processes
for each row execute function public.set_updated_at();
create trigger resources_updated_at before update on public.resource_definitions
for each row execute function public.set_updated_at();
create trigger artifacts_updated_at before update on public.artifacts
for each row execute function public.set_updated_at();
create trigger automations_updated_at before update on public.automations
for each row execute function public.set_updated_at();

create trigger brief_versions_immutable before update or delete on public.brief_versions
for each row execute function public.reject_immutable_mutation();
create trigger artifact_versions_immutable before update or delete on public.artifact_versions
for each row execute function public.reject_immutable_mutation();
create trigger execution_events_immutable before update or delete on public.execution_events
for each row execute function public.reject_immutable_mutation();
create trigger reviews_immutable before update or delete on public.reviews
for each row execute function public.reject_immutable_mutation();

create or replace function public.protect_execution_snapshot()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.workspace_id is distinct from old.workspace_id
    or new.brief_id is distinct from old.brief_id
    or new.brief_version_id is distinct from old.brief_version_id
    or new.approval_id is distinct from old.approval_id
    or new.requested_by is distinct from old.requested_by
    or new.plan_snapshot is distinct from old.plan_snapshot
    or new.created_at is distinct from old.created_at then
    raise exception 'Execution run identity and approved plan snapshot are immutable';
  end if;
  return new;
end;
$$;

create trigger execution_runs_snapshot_immutable before update on public.execution_runs
for each row execute function public.protect_execution_snapshot();

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'conversations', 'messages', 'context_references', 'message_context_references', 'briefs', 'brief_versions',
    'approvals', 'execution_runs', 'processes', 'process_dependencies',
    'resource_definitions', 'resource_sessions', 'execution_events',
    'artifacts', 'artifact_versions', 'reviews', 'automations'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))',
      table_name || '_member_select', table_name
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (public.is_workspace_member(workspace_id))',
      table_name || '_member_insert', table_name
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id))',
      table_name || '_member_update', table_name
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (public.is_workspace_member(workspace_id))',
      table_name || '_member_delete', table_name
    );
    execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
  end loop;
end $$;

create policy workspaces_member_select on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));
create policy workspaces_owner_insert on public.workspaces
  for insert to authenticated with check (owner_user_id = auth.uid());
create policy workspaces_owner_update on public.workspaces
  for update to authenticated using (public.is_workspace_admin(id)) with check (public.is_workspace_admin(id));
create policy workspaces_owner_delete on public.workspaces
  for delete to authenticated using (owner_user_id = auth.uid());

create policy workspace_members_member_select on public.workspace_members
  for select to authenticated using (user_id = auth.uid() or public.is_workspace_admin(workspace_id));
create policy workspace_members_admin_insert on public.workspace_members
  for insert to authenticated with check (public.is_workspace_admin(workspace_id));
create policy workspace_members_admin_update on public.workspace_members
  for update to authenticated using (public.is_workspace_admin(workspace_id)) with check (public.is_workspace_admin(workspace_id));
create policy workspace_members_admin_delete on public.workspace_members
  for delete to authenticated using (public.is_workspace_admin(workspace_id));

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.workspace_members to authenticated;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.is_workspace_admin(uuid) to authenticated;

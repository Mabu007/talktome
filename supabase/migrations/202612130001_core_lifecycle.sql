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
  -- Allow a parent workspace/account deletion to cascade while rejecting
  -- direct deletion of retained history by an authenticated member.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  raise exception '% records are immutable; create a new version or event instead', tg_table_name;
end;
$;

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
  creation_method text not null default 'manual' check (creation_method in ('conversation', 'manual', 'existing_work')),
  source_conversation_id uuid,
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'scheduled', 'archived')),
  current_version_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, source_conversation_id)
    references public.conversations(workspace_id, id) on delete set null (source_conversation_id)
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

create or replace function public.protect_approval_record()
returns trigger language plpgsql set search_path = public
as $
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Approval records are retained; revoke an approval instead of deleting it';
  end if;
  if new.id is distinct from old.id
    or new.workspace_id is distinct from old.workspace_id
    or new.brief_id is distinct from old.brief_id
    or new.brief_version_id is distinct from old.brief_version_id
    or new.approved_by is distinct from old.approved_by
    or new.approved_at is distinct from old.approved_at
    or new.permissions is distinct from old.permissions
    or new.notes is distinct from old.notes
    or old.status <> 'approved'
    or new.status <> 'revoked' then
    raise exception 'Approval identity is immutable; only approved → revoked is allowed';
  end if;
  return new;
end;
$;

create trigger approvals_protected before update or delete on public.approvals
for each row execute function public.protect_approval_record();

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
end $;

-- Approving a brief is a privileged workspace operation. Ordinary members
-- may draft and edit, but only owners/admins may create or revoke approvals.
drop policy if exists approvals_member_insert on public.approvals;
drop policy if exists approvals_member_update on public.approvals;
drop policy if exists approvals_member_delete on public.approvals;
create policy approvals_admin_insert on public.approvals
  for insert to authenticated with check (public.is_workspace_admin(workspace_id));
create policy approvals_admin_update on public.approvals
  for update to authenticated using (public.is_workspace_admin(workspace_id))
  with check (public.is_workspace_admin(workspace_id));
revoke delete on public.approvals from authenticated;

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


-- Transactional RPCs: each operation creates one coherent lifecycle change.
create or replace function public.validate_proposed_processes(p_processes jsonb)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
  v_distinct integer;
begin
  if jsonb_typeof(p_processes) <> 'array' then
    raise exception 'The proposed process plan must be an array';
  end if;
  select count(*), count(distinct item->>'key')
    into v_count, v_distinct
  from jsonb_array_elements(p_processes) as item;
  if v_count = 0 then raise exception 'At least one process is required before approval'; end if;
  if v_count <> v_distinct then raise exception 'Process keys must be unique'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_processes) as item
    where coalesce(nullif(item->>'key',''),'') = ''
       or coalesce(nullif(item->>'name',''),'') = ''
       or coalesce(nullif(item->>'description',''),'') = ''
       or jsonb_typeof(coalesce(item->'dependsOnKeys','[]'::jsonb)) <> 'array'
  ) then
    raise exception 'Every process needs a key, name, description and dependency list';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_processes) as item
    cross join lateral jsonb_array_elements_text(coalesce(item->'dependsOnKeys','[]'::jsonb)) as dependency(value)
    where dependency.value = item->>'key'
       or not exists (
         select 1 from jsonb_array_elements(p_processes) as candidate
         where candidate->>'key' = dependency.value
       )
  ) then
    raise exception 'A process dependency refers to itself or an unknown process';
  end if;
  if exists (
    with recursive edges(source_key, destination_key) as (
      select item->>'key', dependency.value
      from jsonb_array_elements(p_processes) as item
      cross join lateral jsonb_array_elements_text(coalesce(item->'dependsOnKeys','[]'::jsonb)) as dependency(value)
    ),
    walk(origin_key, current_key, path, cycle_found) as (
      select source_key, destination_key, array[source_key, destination_key], source_key = destination_key
      from edges
      union all
      select walk.origin_key, edges.destination_key, walk.path || edges.destination_key,
             edges.destination_key = any(walk.path)
      from walk
      join edges on edges.source_key = walk.current_key
      where not walk.cycle_found
    )
    select 1 from walk where cycle_found
  ) then
    raise exception 'The proposed process plan contains a dependency cycle';
  end if;
end;
$$;

create or replace function public.create_brief_with_version(
  p_workspace_id uuid,
  p_title text,
  p_objective text,
  p_background text,
  p_requirements jsonb,
  p_constraints jsonb,
  p_deliverables jsonb,
  p_proposed_processes jsonb,
  p_required_resources jsonb,
  p_success_criteria jsonb,
  p_approval_requirements jsonb,
  p_execution_config jsonb,
  p_creation_method text default 'manual',
  p_source_conversation_id uuid default null
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_brief_id uuid := gen_random_uuid();
  v_version_id uuid := gen_random_uuid();
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'Workspace access denied';
  end if;
  if nullif(trim(p_title),'') is null or nullif(trim(p_objective),'') is null then
    raise exception 'Brief title and objective are required';
  end if;
  if p_creation_method not in ('conversation','manual','existing_work') then
    raise exception 'Invalid brief creation method';
  end if;
  if jsonb_typeof(p_requirements) <> 'array'
    or jsonb_typeof(p_constraints) <> 'array'
    or jsonb_typeof(p_deliverables) <> 'array'
    or jsonb_typeof(p_proposed_processes) <> 'array'
    or jsonb_typeof(p_required_resources) <> 'array'
    or jsonb_typeof(p_success_criteria) <> 'array'
    or jsonb_typeof(p_approval_requirements) <> 'array'
    or jsonb_typeof(p_execution_config) <> 'object' then
    raise exception 'Brief list fields must be arrays and execution configuration must be an object';
  end if;

  insert into public.briefs (
    id, workspace_id, title, creation_method, source_conversation_id,
    status, current_version_id, created_by
  ) values (
    v_brief_id, p_workspace_id, trim(p_title), p_creation_method,
    p_source_conversation_id, 'draft', null, v_user_id
  );

  insert into public.brief_versions (
    id, workspace_id, brief_id, version_number, title, objective, background,
    requirements, constraints, deliverables, proposed_processes, required_resources,
    success_criteria, approval_requirements, execution_config, change_summary, created_by
  ) values (
    v_version_id, p_workspace_id, v_brief_id, 1, trim(p_title), trim(p_objective),
    coalesce(p_background,''), p_requirements, p_constraints, p_deliverables,
    p_proposed_processes, p_required_resources, p_success_criteria,
    p_approval_requirements, p_execution_config, 'Initial brief', v_user_id
  );

  update public.briefs
  set current_version_id = v_version_id
  where id = v_brief_id and workspace_id = p_workspace_id;

  return jsonb_build_object(
    'briefId', v_brief_id, 'briefVersionId', v_version_id, 'version', 1
  );
end;
$$;

create or replace function public.edit_brief_version(
  p_workspace_id uuid,
  p_brief_id uuid,
  p_expected_version_id uuid,
  p_changes jsonb,
  p_change_summary text default 'Updated brief'
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_brief public.briefs%rowtype;
  v_current public.brief_versions%rowtype;
  v_version_id uuid := gen_random_uuid();
  v_title text;
  v_objective text;
  v_background text;
  v_requirements jsonb;
  v_constraints jsonb;
  v_deliverables jsonb;
  v_processes jsonb;
  v_resources jsonb;
  v_success jsonb;
  v_approvals jsonb;
  v_config jsonb;
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'Workspace access denied';
  end if;
  select * into v_brief from public.briefs
  where id = p_brief_id and workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Brief not found'; end if;
  if v_brief.current_version_id <> p_expected_version_id then
    raise exception 'The brief changed. Reload the latest version before editing';
  end if;
  select * into v_current from public.brief_versions
  where id = p_expected_version_id and brief_id = p_brief_id and workspace_id = p_workspace_id;
  if not found then raise exception 'Brief version not found'; end if;

  v_title := case when p_changes ? 'title' then p_changes->>'title' else v_current.title end;
  v_objective := case when p_changes ? 'objective' then p_changes->>'objective' else v_current.objective end;
  v_background := case when p_changes ? 'background' then p_changes->>'background' else v_current.background end;
  v_requirements := case when p_changes ? 'requirements' then p_changes->'requirements' else v_current.requirements end;
  v_constraints := case when p_changes ? 'constraints' then p_changes->'constraints' else v_current.constraints end;
  v_deliverables := case when p_changes ? 'deliverables' then p_changes->'deliverables' else v_current.deliverables end;
  v_processes := case when p_changes ? 'proposedProcesses' then p_changes->'proposedProcesses' else v_current.proposed_processes end;
  v_resources := case when p_changes ? 'requiredResources' then p_changes->'requiredResources' else v_current.required_resources end;
  v_success := case when p_changes ? 'successCriteria' then p_changes->'successCriteria' else v_current.success_criteria end;
  v_approvals := case when p_changes ? 'approvalRequirements' then p_changes->'approvalRequirements' else v_current.approval_requirements end;
  v_config := case when p_changes ? 'executionConfig' then p_changes->'executionConfig' else v_current.execution_config end;

  if nullif(trim(v_title),'') is null or nullif(trim(v_objective),'') is null then
    raise exception 'Brief title and objective are required';
  end if;
  if jsonb_typeof(v_requirements) <> 'array'
    or jsonb_typeof(v_constraints) <> 'array'
    or jsonb_typeof(v_deliverables) <> 'array'
    or jsonb_typeof(v_processes) <> 'array'
    or jsonb_typeof(v_resources) <> 'array'
    or jsonb_typeof(v_success) <> 'array'
    or jsonb_typeof(v_approvals) <> 'array'
    or jsonb_typeof(v_config) <> 'object' then
    raise exception 'Brief list fields must be arrays and execution configuration must be an object';
  end if;

  insert into public.brief_versions (
    id, workspace_id, brief_id, version_number, title, objective, background,
    requirements, constraints, deliverables, proposed_processes, required_resources,
    success_criteria, approval_requirements, execution_config, change_summary, created_by
  ) values (
    v_version_id, p_workspace_id, p_brief_id, v_current.version_number + 1,
    trim(v_title), trim(v_objective), coalesce(v_background,''),
    v_requirements, v_constraints, v_deliverables, v_processes, v_resources,
    v_success, v_approvals, v_config, coalesce(nullif(trim(p_change_summary),''),'Updated brief'), v_user_id
  );

  update public.briefs
  set title = trim(v_title), current_version_id = v_version_id, status = 'draft'
  where id = p_brief_id and workspace_id = p_workspace_id;

  return jsonb_build_object('briefId', p_brief_id, 'briefVersionId', v_version_id, 'version', v_current.version_number + 1);
end;
$$;

create or replace function public.approve_brief_version(
  p_workspace_id uuid,
  p_brief_id uuid,
  p_brief_version_id uuid,
  p_permissions jsonb default '[]'::jsonb,
  p_notes text default null
)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_brief public.briefs%rowtype;
  v_version public.brief_versions%rowtype;
  v_approval_id uuid := gen_random_uuid();
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not public.is_workspace_admin(p_workspace_id) then
    raise exception 'Workspace administrator approval is required';
  end if;
  select * into v_brief from public.briefs
  where id = p_brief_id and workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Brief not found'; end if;
  if v_brief.current_version_id <> p_brief_version_id then
    raise exception 'Only the current brief version can be approved';
  end if;
  if v_brief.status not in ('draft','pending_approval') then
    raise exception 'Brief is not awaiting approval';
  end if;
  select * into v_version from public.brief_versions
  where id = p_brief_version_id and brief_id = p_brief_id and workspace_id = p_workspace_id;
  if not found then raise exception 'Brief version not found'; end if;
  perform public.validate_proposed_processes(v_version.proposed_processes);
  if jsonb_typeof(p_permissions) <> 'array' then raise exception 'Approval permissions must be an array'; end if;

  insert into public.approvals (
    id, workspace_id, brief_id, brief_version_id, status,
    approved_by, permissions, notes
  ) values (
    v_approval_id, p_workspace_id, p_brief_id, p_brief_version_id, 'approved',
    v_user_id, p_permissions, p_notes
  );
  update public.briefs set status = 'approved'
  where id = p_brief_id and workspace_id = p_workspace_id;
  return v_approval_id;
end;
$$;

create or replace function public.create_execution_run(
  p_workspace_id uuid,
  p_brief_id uuid,
  p_brief_version_id uuid,
  p_approval_id uuid
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_brief public.briefs%rowtype;
  v_version public.brief_versions%rowtype;
  v_approval public.approvals%rowtype;
  v_run_id uuid := gen_random_uuid();
  v_process_id uuid;
  v_dependency_id uuid;
  v_key text;
  v_dependency_key text;
  v_process jsonb;
  v_process_ids jsonb := '{}'::jsonb;
  v_snapshot jsonb;
  v_count integer := 0;
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'Workspace access denied';
  end if;
  select * into v_brief from public.briefs
  where id = p_brief_id and workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Brief not found'; end if;
  if v_brief.current_version_id <> p_brief_version_id
    or v_brief.status not in ('approved','scheduled') then
    raise exception 'The current brief version must be approved before execution';
  end if;
  select * into v_version from public.brief_versions
  where id = p_brief_version_id and brief_id = p_brief_id and workspace_id = p_workspace_id;
  select * into v_approval from public.approvals
  where id = p_approval_id and workspace_id = p_workspace_id
    and brief_id = p_brief_id and brief_version_id = p_brief_version_id and status = 'approved';
  if not found then raise exception 'A valid approval for this exact brief version is required'; end if;
  perform public.validate_proposed_processes(v_version.proposed_processes);

  v_snapshot := jsonb_build_object(
    'briefTitle', v_version.title,
    'objective', v_version.objective,
    'background', v_version.background,
    'briefVersion', v_version.version_number,
    'requirements', v_version.requirements,
    'constraints', v_version.constraints,
    'deliverables', v_version.deliverables,
    'processes', v_version.proposed_processes,
    'requiredResources', v_version.required_resources,
    'successCriteria', v_version.success_criteria,
    'approvalRequirements', v_version.approval_requirements,
    'executionConfig', v_version.execution_config
  );

  insert into public.execution_runs (
    id, workspace_id, brief_id, brief_version_id, approval_id,
    status, plan_snapshot, requested_by
  ) values (
    v_run_id, p_workspace_id, p_brief_id, p_brief_version_id, p_approval_id,
    'queued', v_snapshot, v_user_id
  );

  for v_process in select value from jsonb_array_elements(v_version.proposed_processes)
  loop
    v_key := v_process->>'key';
    v_process_id := gen_random_uuid();
    v_process_ids := v_process_ids || jsonb_build_object(v_key, v_process_id::text);
    insert into public.processes (
      id, workspace_id, execution_run_id, brief_id, brief_version_id,
      process_key, name, description, inputs, expected_outputs, required_resources,
      status, progress
    ) values (
      v_process_id, p_workspace_id, v_run_id, p_brief_id, p_brief_version_id,
      v_key, v_process->>'name', v_process->>'description',
      jsonb_build_object('requiredInputs', coalesce(v_process->'inputs','[]'::jsonb)),
      coalesce(v_process->'expectedOutputs','[]'::jsonb),
      coalesce(v_process->'requiredResources','[]'::jsonb),
      case when jsonb_array_length(coalesce(v_process->'dependsOnKeys','[]'::jsonb)) > 0 then 'blocked' else 'queued' end,
      jsonb_build_object('percent',null,'currentActivity','Queued for execution','completedUnits',null,'totalUnits',null,'updatedAt',extract(epoch from now()) * 1000)
    );
    v_count := v_count + 1;
  end loop;

  for v_process in select value from jsonb_array_elements(v_version.proposed_processes)
  loop
    v_key := v_process->>'key';
    v_process_id := (v_process_ids->>v_key)::uuid;
    for v_dependency_key in
      select jsonb_array_elements_text(coalesce(v_process->'dependsOnKeys','[]'::jsonb))
    loop
      v_dependency_id := (v_process_ids->>v_dependency_key)::uuid;
      if v_dependency_id is null then raise exception 'Unknown process dependency: %', v_dependency_key; end if;
      insert into public.process_dependencies (
        workspace_id, process_id, depends_on_process_id, execution_run_id, dependency_kind
      ) values (
        p_workspace_id, v_process_id, v_dependency_id, v_run_id, 'completion'
      );
    end loop;
  end loop;

  insert into public.execution_events (
    workspace_id, execution_run_id, process_id, event_type, level, message, payload
  ) values (
    p_workspace_id, v_run_id, null, 'execution.queued', 'info',
    'Execution run created from the approved brief version',
    jsonb_build_object('briefId', p_brief_id, 'briefVersionId', p_brief_version_id, 'processCount', v_count)
  );

  return jsonb_build_object('executionRunId', v_run_id, 'processCount', v_count, 'status', 'queued');
end;
$$;

grant execute on function public.create_brief_with_version(uuid,text,text,text,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text,uuid) to authenticated;
grant execute on function public.edit_brief_version(uuid,uuid,uuid,jsonb,text) to authenticated;
grant execute on function public.approve_brief_version(uuid,uuid,uuid,jsonb,text) to authenticated;
grant execute on function public.create_execution_run(uuid,uuid,uuid,uuid) to authenticated;

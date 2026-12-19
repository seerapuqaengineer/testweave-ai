-- ============================================================================
-- TestWeave AI — Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Run this complete script in Supabase Dashboard -> SQL Editor -> New Query.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Profiles (mirrored automatically from auth.users)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, ''), '@', 1)),
    lower(coalesce(new.email, ''))
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = case
          when coalesce(public.profiles.full_name, '') = '' then excluded.full_name
          else public.profiles.full_name
        end,
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Backfill any auth.users accounts created before schema.sql was executed
insert into public.profiles (id, full_name, email)
select
  u.id,
  coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(u.email, ''), '@', 1)),
  lower(coalesce(u.email, ''))
from auth.users u
on conflict (id) do update
  set email = excluded.email,
      full_name = case
        when coalesce(public.profiles.full_name, '') = '' then excluded.full_name
        else public.profiles.full_name
      end,
      updated_at = now();

-- ----------------------------------------------------------------------------
-- 2. Projects & Memberships
-- ----------------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null,
  description text not null default '',
  release_version text not null default 'v1.0.0',
  environment_urls jsonb not null default '{}'::jsonb,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.project_members (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('admin', 'member', 'viewer')),
  joined_at timestamptz not null default now(),
  unique (project_id, user_id)
);

create table if not exists public.project_invitations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'member', 'viewer')),
  token uuid not null unique default gen_random_uuid(),
  invited_by uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days')
);

create index if not exists idx_project_members_user on public.project_members(user_id);
create index if not exists idx_project_members_project on public.project_members(project_id);
create index if not exists idx_project_invitations_token on public.project_invitations(token);
create index if not exists idx_project_invitations_email on public.project_invitations(lower(email));

-- Automatically insert project creator as Admin in project_members
create or replace function public.handle_new_project()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.project_members (project_id, user_id, role)
  values (new.id, new.owner_id, 'admin')
  on conflict (project_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_project_created on public.projects;
create trigger on_project_created
  after insert on public.projects
  for each row execute procedure public.handle_new_project();

-- ----------------------------------------------------------------------------
-- 3. Full Project Workspace Snapshot + Normalized QA Data Tables
-- ----------------------------------------------------------------------------
create table if not exists public.project_workspaces (
  project_id uuid primary key references public.projects(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  created_by uuid not null references public.profiles(id) on delete cascade,
  updated_at timestamptz not null default now()
);

create table if not exists public.requirements (
  id text not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  status text not null default 'Draft',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

create table if not exists public.test_cases (
  id text not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  suite_id text not null default '',
  title text not null,
  category text not null default 'positive',
  priority text not null default 'P1',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

create table if not exists public.test_data (
  id text not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

create table if not exists public.test_plans (
  id text not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  status text not null default 'Active',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

create table if not exists public.test_cycles (
  id text not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  status text not null default 'In Progress',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

create table if not exists public.test_runs (
  id text not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  status text not null default 'In Progress',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

create table if not exists public.bugs (
  id text not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  severity text not null default 'Medium',
  status text not null default 'Open',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

-- ----------------------------------------------------------------------------
-- 4. SECURITY DEFINER Membership Helper Functions (prevents RLS recursion)
-- ----------------------------------------------------------------------------
create or replace function public.is_project_member(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project_id and p.owner_id = auth.uid()
  ) or exists (
    select 1 from public.project_members pm
    where pm.project_id = p_project_id and pm.user_id = auth.uid()
  );
$$;

create or replace function public.is_project_writer(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project_id and p.owner_id = auth.uid()
  ) or exists (
    select 1 from public.project_members pm
    where pm.project_id = p_project_id
      and pm.user_id = auth.uid()
      and pm.role in ('admin', 'member')
  );
$$;

create or replace function public.is_project_admin(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.id = p_project_id and p.owner_id = auth.uid()
  ) or exists (
    select 1 from public.project_members pm
    where pm.project_id = p_project_id
      and pm.user_id = auth.uid()
      and pm.role = 'admin'
  );
$$;

-- ----------------------------------------------------------------------------
-- 5. Enable Mandatory Row Level Security (RLS) on EVERY Table
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_invitations enable row level security;
alter table public.project_workspaces enable row level security;
alter table public.requirements enable row level security;
alter table public.test_cases enable row level security;
alter table public.test_data enable row level security;
alter table public.test_plans enable row level security;
alter table public.test_cycles enable row level security;
alter table public.test_runs enable row level security;
alter table public.bugs enable row level security;

-- Profiles policies
drop policy if exists "profiles_select_self_or_teammate" on public.profiles;
create policy "profiles_select_self_or_teammate"
  on public.profiles for select
  using (
    id = auth.uid()
    or exists (
      select 1
      from public.project_members pm_self
      join public.project_members pm_other on pm_self.project_id = pm_other.project_id
      where pm_self.user_id = auth.uid()
        and pm_other.user_id = profiles.id
    )
  );

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
  on public.profiles for insert
  with check (id = auth.uid());

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- Projects policies
drop policy if exists "projects_select_member" on public.projects;
create policy "projects_select_member"
  on public.projects for select
  using (owner_id = auth.uid() or public.is_project_member(id));

drop policy if exists "projects_insert_owner" on public.projects;
create policy "projects_insert_owner"
  on public.projects for insert
  with check (owner_id = auth.uid());

drop policy if exists "projects_update_admin" on public.projects;
create policy "projects_update_admin"
  on public.projects for update
  using (public.is_project_admin(id))
  with check (public.is_project_admin(id));

drop policy if exists "projects_delete_admin" on public.projects;
create policy "projects_delete_admin"
  on public.projects for delete
  using (public.is_project_admin(id));

-- Project Members policies
drop policy if exists "project_members_select" on public.project_members;
create policy "project_members_select"
  on public.project_members for select
  using (user_id = auth.uid() or public.is_project_member(project_id));

drop policy if exists "project_members_insert_admin" on public.project_members;
create policy "project_members_insert_admin"
  on public.project_members for insert
  with check (public.is_project_admin(project_id));

drop policy if exists "project_members_update_admin" on public.project_members;
create policy "project_members_update_admin"
  on public.project_members for update
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

drop policy if exists "project_members_delete_admin" on public.project_members;
create policy "project_members_delete_admin"
  on public.project_members for delete
  using (
    public.is_project_admin(project_id)
    and user_id <> (select p.owner_id from public.projects p where p.id = project_members.project_id)
  );

-- Project Invitations policies
drop policy if exists "project_invitations_select" on public.project_invitations;
create policy "project_invitations_select"
  on public.project_invitations for select
  using (
    public.is_project_admin(project_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "project_invitations_insert_admin" on public.project_invitations;
create policy "project_invitations_insert_admin"
  on public.project_invitations for insert
  with check (public.is_project_admin(project_id) and invited_by = auth.uid());

drop policy if exists "project_invitations_update_admin" on public.project_invitations;
create policy "project_invitations_update_admin"
  on public.project_invitations for update
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

drop policy if exists "project_invitations_delete_admin" on public.project_invitations;
create policy "project_invitations_delete_admin"
  on public.project_invitations for delete
  using (public.is_project_admin(project_id));

-- Helper macro policies for all QA data tables (SELECT: member, INSERT/UPDATE/DELETE: admin|member)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'project_workspaces',
    'requirements',
    'test_cases',
    'test_data',
    'test_plans',
    'test_cycles',
    'test_runs',
    'bugs'
  ] loop
    execute format('drop policy if exists "%1$s_select" on public.%1$s;', tbl);
    execute format(
      'create policy "%1$s_select" on public.%1$s for select using (public.is_project_member(project_id));',
      tbl
    );

    execute format('drop policy if exists "%1$s_insert" on public.%1$s;', tbl);
    execute format(
      'create policy "%1$s_insert" on public.%1$s for insert with check (public.is_project_writer(project_id) and created_by = auth.uid());',
      tbl
    );

    execute format('drop policy if exists "%1$s_update" on public.%1$s;', tbl);
    execute format(
      'create policy "%1$s_update" on public.%1$s for update using (public.is_project_writer(project_id)) with check (public.is_project_writer(project_id));',
      tbl
    );

    execute format('drop policy if exists "%1$s_delete" on public.%1$s;', tbl);
    execute format(
      'create policy "%1$s_delete" on public.%1$s for delete using (public.is_project_writer(project_id));',
      tbl
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 6. Safe Invitation Preview & Acceptance RPC Functions
-- ----------------------------------------------------------------------------
create or replace function public.get_invitation_preview(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv record;
begin
  select
    pi.id,
    pi.project_id,
    pi.email,
    pi.role,
    pi.status,
    pi.expires_at,
    p.name as project_name,
    p.code as project_code
  into v_inv
  from public.project_invitations pi
  join public.projects p on p.id = pi.project_id
  where pi.token = p_token
  limit 1;

  if not found then
    return jsonb_build_object('valid', false, 'reason', 'Invitation link not found.');
  end if;

  if v_inv.status <> 'pending' then
    return jsonb_build_object(
      'valid', false,
      'status', v_inv.status,
      'reason', case when v_inv.status = 'accepted' then 'Invitation has already been accepted.' else 'Invitation was revoked.' end
    );
  end if;

  if v_inv.expires_at < now() then
    return jsonb_build_object('valid', false, 'reason', 'Invitation has expired.');
  end if;

  return jsonb_build_object(
    'valid', true,
    'projectId', v_inv.project_id,
    'projectName', v_inv.project_name,
    'projectCode', v_inv.project_code,
    'email', v_inv.email,
    'role', v_inv.role,
    'status', v_inv.status,
    'expiresAt', v_inv.expires_at
  );
end;
$$;

grant execute on function public.get_invitation_preview(uuid) to anon, authenticated;

create or replace function public.accept_project_invitation(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_inv record;
begin
  if v_uid is null then
    raise exception 'Authentication required to accept invitation.';
  end if;

  select *
  into v_inv
  from public.project_invitations
  where token = p_token
  limit 1;

  if not found then
    raise exception 'Invitation not found.';
  end if;

  if v_inv.status <> 'pending' then
    raise exception 'Invitation is no longer pending (status: %).', v_inv.status;
  end if;

  if v_inv.expires_at < now() then
    raise exception 'Invitation has expired.';
  end if;

  if lower(v_inv.email) <> v_email then
    raise exception 'This invitation was sent to %, but you are signed in as %.', v_inv.email, v_email;
  end if;

  insert into public.project_members (project_id, user_id, role)
  values (v_inv.project_id, v_uid, v_inv.role)
  on conflict (project_id, user_id) do update
    set role = excluded.role;

  update public.project_invitations
  set status = 'accepted'
  where id = v_inv.id;

  return jsonb_build_object(
    'projectId', v_inv.project_id,
    'role', v_inv.role
  );
end;
$$;

grant execute on function public.accept_project_invitation(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Explicit Table & Helper Function Privileges (RLS still enforces row access)
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on table
  public.profiles,
  public.projects,
  public.project_members,
  public.project_invitations,
  public.project_workspaces,
  public.requirements,
  public.test_cases,
  public.test_data,
  public.test_plans,
  public.test_cycles,
  public.test_runs,
  public.bugs
to authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

grant execute on function public.is_project_member(uuid) to authenticated;
grant execute on function public.is_project_writer(uuid) to authenticated;
grant execute on function public.is_project_admin(uuid) to authenticated;

-- Refresh PostgREST schema cache immediately so tables and RPCs are available right away
notify pgrst, 'reload schema';

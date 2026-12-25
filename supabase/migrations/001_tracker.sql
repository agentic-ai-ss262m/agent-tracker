-- Agent tracker schema. Run once in Supabase: SQL Editor -> paste -> Run.
-- Then add yourself:  insert into public.allowed_users (email) values ('you@example.com');

-- People who may use the tracker. Everyone else sees nothing, even when signed in.
create table if not exists public.allowed_users (
  email text primary key check (email = lower(email))
);

create or replace function public.is_allowed() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.allowed_users
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- One row per GitHub repo the agents work on ("owner/repo").
create table if not exists public.projects (
  id text primary key check (id ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$' and id !~ '/\.\.?$'),
  created_at timestamptz not null default now(),
  last_activity timestamptz not null default now()
);

-- One row per issue the agents handle.
create table if not exists public.tasks (
  id bigint generated always as identity primary key,
  project text not null references public.projects(id) on delete cascade,
  issue integer not null check (issue > 0),
  title text not null default '',
  -- planning | plan_ready | approved | coding | pr_review | merged | failed
  status text not null default 'planning',
  pr_url text,
  review text,                  -- approve | request_changes | null
  attempts integer not null default 0,
  cost_usd numeric(10,4) not null default 0,
  last_step text,
  last_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project, issue)
);
create index if not exists tasks_updated_idx on public.tasks (updated_at desc);

-- One row per orchestrator run (a plan run or a code run).
create table if not exists public.runs (
  id text primary key,          -- the orchestrator's run_id
  task_id bigint not null references public.tasks(id) on delete cascade,
  kind text not null default 'code',   -- plan | code
  status text not null default 'running',  -- running | needs_review | failed
  cost_usd numeric(10,4) not null default 0,
  attempts integer not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists runs_started_idx on public.runs (started_at desc);

-- Every step event the orchestrator sends.
create table if not exists public.events (
  id text primary key,          -- the orchestrator's event id (makes retries harmless)
  run_id text not null,
  task_id bigint references public.tasks(id) on delete cascade,
  project text not null,
  issue integer not null default 0,
  step text not null,
  status text not null,
  message text not null default '',
  data jsonb not null default '{}'::jsonb,
  ts timestamptz not null default now()
);
create index if not exists events_task_idx on public.events (task_id, ts);

-- Render jobs sent to your PC through the render-farm repo.
create table if not exists public.renders (
  id bigint generated always as identity primary key,
  project text not null,
  preset text not null,
  ref text not null default 'main',
  status text not null default 'queued',  -- queued | running | succeeded | failed
  message text not null default '',
  output text,
  gh_run_url text,
  requested_by text,
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists renders_requested_idx on public.renders (requested_at desc);

-- Audit log of every button you press in the tracker.
create table if not exists public.actions_log (
  id bigint generated always as identity primary key,
  user_email text not null,
  action text not null,
  project text,
  issue integer,
  payload jsonb not null default '{}'::jsonb,
  ok boolean not null,
  error text,
  at timestamptz not null default now()
);

-- Row level security: signed-in allowed users can read; nobody can write from the browser.
-- All writes go through the Edge Functions, which use the service role.
alter table public.allowed_users enable row level security;
alter table public.projects     enable row level security;
alter table public.tasks        enable row level security;
alter table public.runs         enable row level security;
alter table public.events       enable row level security;
alter table public.renders      enable row level security;
alter table public.actions_log  enable row level security;

drop policy if exists "read projects" on public.projects;
drop policy if exists "read tasks" on public.tasks;
drop policy if exists "read runs" on public.runs;
drop policy if exists "read events" on public.events;
drop policy if exists "read renders" on public.renders;
drop policy if exists "read actions" on public.actions_log;
create policy "read projects" on public.projects    for select to authenticated using (public.is_allowed());
create policy "read tasks"    on public.tasks       for select to authenticated using (public.is_allowed());
create policy "read runs"     on public.runs        for select to authenticated using (public.is_allowed());
create policy "read events"   on public.events      for select to authenticated using (public.is_allowed());
create policy "read renders"  on public.renders     for select to authenticated using (public.is_allowed());
create policy "read actions"  on public.actions_log for select to authenticated using (public.is_allowed());
-- allowed_users has no policies at all: invisible to the browser.

-- Live updates in the app.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.tasks;   exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.events;  exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.renders; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.runs;    exception when duplicate_object then null; end;
  end if;
end $$;

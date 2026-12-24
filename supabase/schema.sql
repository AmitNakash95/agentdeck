-- AgentDeck cloud backend on Supabase. Run once in the project's SQL editor.
-- Use a Supabase project only for this team: the project key you give AgentDeck works as the team password.

create table if not exists learnings (
  id          uuid primary key,
  repo        text not null,
  text        text not null check (length(text) <= 4000),
  author      text not null,
  session     text not null,
  agent       text not null check (agent in ('claude', 'codex', 'gemini', 'shell')),
  created_at  timestamptz not null default now()
);
create index if not exists learnings_repo on learnings (repo, created_at);

create table if not exists presence (
  id          text primary key,
  repo        text not null,
  user_name   text not null,
  machine     text not null,
  title       text not null,
  branch      text not null,
  agent       text not null check (agent in ('claude', 'codex', 'gemini', 'shell')),
  status      text not null check (status in ('running', 'waiting', 'exited')),
  updated_at  timestamptz not null default now()
);
create index if not exists presence_repo on presence (repo, updated_at);
-- The tickets each session works on. Run this file again on an existing project.
alter table presence add column if not exists tickets text[] not null default '{}';

-- Row level security: the API key used by AgentDeck may read and add learnings (never delete them; the suggested lessons
-- block below lets it change a lesson's status and text) and manage presence rows.
alter table learnings enable row level security;
alter table presence enable row level security;

drop policy if exists "team reads learnings" on learnings;
drop policy if exists "team adds learnings" on learnings;
drop policy if exists "team manages presence" on presence;
create policy "team reads learnings" on learnings for select to anon, authenticated using (true);
create policy "team adds learnings" on learnings for insert to anon, authenticated with check (true);
create policy "team manages presence" on presence for all to anon, authenticated using (true) with check (true);

grant select, insert on learnings to anon, authenticated;
grant select, insert, update, delete on presence to anon, authenticated;

-- Suggested lessons and the decision history (AgentDeck 0.1.0).
-- A lesson an AI agent saves waits as 'suggested' until a person approves it in AgentDeck; a rejected one is kept so the same
-- text is not suggested again. No status (null) means approved, which every lesson saved before this is.
-- UPGRADING an existing project: run everything from here to the end of this block once in the SQL editor. Until you do,
-- AgentDeck keeps working for approved lessons, but suggestions, approvals and the history wait in its outbox (the
-- team's status line says why) and nothing is lost.
alter table learnings add column if not exists status text check (status in ('suggested', 'rejected'));
-- Approving, editing and rejecting change only these two columns, and only the app does.
drop policy if exists "team reviews learnings" on learnings;
create policy "team reviews learnings" on learnings for update to anon, authenticated using (true) with check (true);
grant update (status, text) on learnings to anon, authenticated;

-- The decision history of each project: who suggested, saved, approved, edited, rejected or removed a lesson, and the
-- project decisions agents and people wrote down. Insert and read only: there is no policy or grant to change or delete one.
create table if not exists decisions (
  id          text primary key,
  repo        text not null,
  kind        text not null check (kind in ('suggested', 'saved', 'approved', 'edited', 'rejected', 'removed', 'decision')),
  subject     text not null,
  text        text not null default '' check (length(text) <= 4000),
  before_text text check (length(before_text) <= 4000),
  actor       text not null,
  actor_type  text not null check (actor_type in ('person', 'agent')),
  agent       text,
  session     text,
  created_at  timestamptz not null default now()
);
create index if not exists decisions_repo on decisions (repo, created_at);
alter table decisions enable row level security;
drop policy if exists "team reads decisions" on decisions;
drop policy if exists "team adds decisions" on decisions;
create policy "team reads decisions" on decisions for select to anon, authenticated using (true);
create policy "team adds decisions" on decisions for insert to anon, authenticated with check (true);
grant select, insert on decisions to anon, authenticated;

-- Clean up presence nobody refreshed for a day (needs the pg_cron extension, optional).
-- select cron.schedule('agentdeck-presence', '0 * * * *', $$delete from presence where updated_at < now() - interval '1 day'$$);

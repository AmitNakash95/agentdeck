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

-- Row level security: the API key used by AgentDeck may read and add learnings (never edit or delete them)
-- and manage presence rows.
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

-- Clean up presence nobody refreshed for a day (needs the pg_cron extension, optional).
-- select cron.schedule('agentdeck-presence', '0 * * * *', $$delete from presence where updated_at < now() - interval '1 day'$$);

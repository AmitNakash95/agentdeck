-- AgentDeck team server schema. Applied automatically at startup; safe to run again.
create table if not exists learnings (
  id          uuid primary key,
  repo        text not null,
  text        text not null check (length(text) <= 4000),
  author      text not null,
  session     text not null,
  agent       text not null,
  created_at  timestamptz not null
);
create index if not exists learnings_repo on learnings (repo, created_at);

create table if not exists presence (
  id          text primary key,
  repo        text not null,
  user_name   text not null,
  machine     text not null,
  title       text not null,
  branch      text not null,
  agent       text not null,
  status      text not null,
  updated_at  timestamptz not null
);
create index if not exists presence_repo on presence (repo, updated_at);
-- Who may change a row: the member id that created it, or 'admin'. Rows from before this column have none.
alter table presence add column if not exists owner text;

create table if not exists members (
  id          uuid primary key,
  name        text not null,
  token_hash  text not null unique,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);
-- 'admin' members are promoted by the team's creator (the holder of the server's own admin token); everyone else is 'member'.
alter table members add column if not exists role text not null default 'member' check (role in ('admin', 'member'));

-- Team skills: an agent skill folder (SKILL.md and its files). A member's share waits as 'proposed' until an admin
-- approves it; approved skills reach every teammate's sessions.
create table if not exists skills (
  id          uuid primary key,
  name        text not null,
  description text not null,
  files       jsonb not null,
  author      text not null,
  author_id   text not null,
  status      text not null check (status in ('proposed', 'approved')),
  created_at  timestamptz not null default now(),
  decided_by  text,
  decided_at  timestamptz
);
create index if not exists skills_name on skills (name, status);

-- Team tools: a command (a script in .agentdeck/bin) or a note (a line in .agentdeck/TOOLS.md) for one project.
-- A member's share waits as 'proposed' until an admin approves it. A command runs on each teammate's computer only
-- after that person trusts its exact content (sha256), in AgentDeck.
create table if not exists team_tools (
  id          uuid primary key,
  repo_key    text not null,
  repo_name   text not null,
  type        text not null check (type in ('command', 'note')),
  name        text not null,
  description text not null,
  content     text not null,
  sha256      text not null,
  author      text not null,
  author_id   text not null,
  status      text not null check (status in ('proposed', 'approved')),
  created_at  timestamptz not null default now(),
  decided_by  text,
  decided_at  timestamptz
);
create index if not exists team_tools_name on team_tools (repo_key, name, status);

-- Repositories this team accepts: 'host/owner/name', or 'host/owner/*' for every repository of an owner. Empty means
-- any repository (as before). Once there is one, the server refuses sessions, lessons and tools from any other.
create table if not exists repo_rules (
  pattern     text primary key,
  created_by  text not null,
  created_at  timestamptz not null default now()
);

-- Initial context: a standing preprompt and reference files (text, as JSON) for the team (scope 'team') or one project
-- (scope: its repository key), given to every new agent session. The admin's set is approved at once; a member's waits as
-- 'proposed'. One approved set per scope.
create table if not exists initial_context (
  id          uuid primary key,
  scope       text not null,
  mode        text not null check (mode in ('extend', 'replace')),
  prompt      text not null,
  files       jsonb not null,
  author      text not null,
  author_id   text not null,
  status      text not null check (status in ('proposed', 'approved')),
  created_at  timestamptz not null default now(),
  decided_by  text,
  decided_at  timestamptz
);
create index if not exists initial_context_scope on initial_context (scope, status);

-- Suggested lessons: a lesson an AI agent saves waits as 'suggested' until an admin approves it; a rejected one is kept so
-- the same text is not suggested again. No status (null) means approved, which every lesson saved before this is.
alter table learnings add column if not exists status text check (status in ('suggested', 'rejected'));

-- The decision history of each project: who suggested, saved, approved, edited, rejected or removed a lesson, and the
-- project decisions agents and people wrote down. Append-only: the database refuses to change or delete an entry.
create table if not exists decisions (
  id          uuid primary key,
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
create or replace function decisions_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'the decision history is append-only';
end
$$;
drop trigger if exists decisions_no_change on decisions;
create trigger decisions_no_change before update or delete on decisions for each row execute function decisions_append_only();

-- Team settings the creator changes. review_by: who may approve, reject and remove suggested lessons: 'admin' (the default:
-- admins and the creator) or 'members' (every member).
create table if not exists team_settings (
  key         text primary key,
  value       text not null
);

-- Token savers (small read-only scripts built into the AgentDeck app) the admin switched on for the whole team. Only
-- the ids are stored: the scripts always come from each member's own app, never from the server.
create table if not exists team_savers (
  id          text primary key,
  enabled_by  text not null,
  enabled_at  timestamptz not null default now()
);

-- Shared task queues: private to the owner and the invited members. owner and member are a member id, or 'admin' for
-- the team's creator. Each member writes only their own reply (approved or declined, and how their tasks are going).
create table if not exists team_queues (
  id          text primary key,
  owner       text not null,
  doc         jsonb not null,
  updated_at  timestamptz not null default now()
);
create table if not exists team_queue_replies (
  queue_id    text not null references team_queues (id) on delete cascade,
  member      text not null,
  answer      text not null check (answer in ('approved', 'declined')),
  tasks       jsonb not null default '{}',
  hash        text not null default '',
  primary key (queue_id, member)
);
alter table team_queue_replies add column if not exists reports jsonb not null default '{}';
create table if not exists team_queue_claims (
  queue_id    text not null references team_queues (id) on delete cascade,
  task_id     text not null,
  member      text not null,
  primary key (queue_id, task_id)
);

-- Approving a new version keeps the one it replaces, as 'superseded': kept for the record, never sent to anyone.
alter table skills drop constraint if exists skills_status_check;
alter table skills add constraint skills_status_check check (status in ('proposed', 'approved', 'superseded'));
alter table team_tools drop constraint if exists team_tools_status_check;
alter table team_tools add constraint team_tools_status_check check (status in ('proposed', 'approved', 'superseded'));
alter table initial_context drop constraint if exists initial_context_status_check;
alter table initial_context add constraint initial_context_status_check check (status in ('proposed', 'approved', 'superseded'));

-- The tickets each session works on (Linear ids or GitHub issues).
alter table presence add column if not exists tickets text[] not null default '{}';

-- One person per ticket. Renewed while their session is live; after 24 hours without that, anyone may take it.
create table if not exists ticket_claims (
  ticket      text primary key,
  repo        text not null,
  member      text not null,
  user_name   text not null,
  session     text not null,
  agent       text not null,
  claimed_at  timestamptz not null default now(),
  renewed_at  timestamptz not null default now()
);

-- What happened, for the team's history and for other tools. No free text.
create table if not exists work_events (
  seq         bigserial primary key,
  at          timestamptz not null default now(),
  type        text not null,
  repo        text not null,
  user_name   text not null,
  session     text not null,
  agent       text not null,
  status      text,
  tickets     text[] not null default '{}'
);
create index if not exists work_events_tickets on work_events using gin (tickets);

-- Tokens for remote agents: the owner's name without their rights. member_id is null for the admin's, which carry the hash of
-- the admin token they were made with so that changing it revokes them.
create table if not exists agent_tokens (
  token_hash text primary key,
  member_id  uuid references members(id) on delete cascade,
  admin_hash text,
  name       text not null default '',
  created_at timestamptz not null default now()
);
-- 'agent' reports presence; 'feed' only reads the claims and the events (POST /v1/feed-token).
alter table agent_tokens add column if not exists kind text not null default 'agent';

-- A person's own agents (name, checklist, instructions), kept only when they switch backup on. Private to the owner:
-- the server's routes never return another owner's rows.
create table if not exists agent_defs (
  owner       text not null,
  id          text not null,
  def         jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (owner, id)
);

create table if not exists profile_defs (
  owner       text not null,
  id          text not null,
  def         jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (owner, id)
);

-- The team board: one row per ticket session, kept after it ends. No free text. Tokens are shown to their owner per ticket, and to
-- others only as totals over several people (server/board.mjs).
create table if not exists session_work (
  session     text primary key,
  repo        text not null,
  member      text not null,
  user_name   text not null,
  agent       text not null,
  tickets     text[] not null,
  pr          jsonb,
  tokens      jsonb,
  updated_at  timestamptz not null default now()
);
create index if not exists session_work_recent on session_work (updated_at);
alter table work_events add column if not exists pr jsonb;

-- Sign-ins for the board page: a one-time link code, or the read-only session it becomes. Only hashes are stored.
create table if not exists board_keys (
  hash        text primary key,
  member_id   uuid,
  admin_hash  text,
  name        text not null,
  expires_at  timestamptz not null
);

-- A lesson's optional details (title, source, commit, checkedOn, repos, topics) and who wrote it.
alter table learnings add column if not exists meta jsonb;
alter table learnings add column if not exists author_id text;

-- Which lessons a session was given, and what its agent said of each. Marks carry no text.
create table if not exists lesson_given (
  session   text not null,
  lesson    uuid not null references learnings (id) on delete cascade,
  ticket    text not null,
  repo      text not null,
  member    text not null,
  n         int not null,
  mark      text check (mark in ('helped', 'not_needed', 'wrong')),
  kept      boolean not null default false,
  given_at  timestamptz not null default now(),
  primary key (session, ticket, lesson)
);
create index if not exists lesson_given_lesson on lesson_given (lesson);
alter table work_events add column if not exists lessons uuid[];
alter table work_events add column if not exists mark text;

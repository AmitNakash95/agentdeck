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

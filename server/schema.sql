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

-- Workspaces: one server, several teams. Every team's data carries its team_id; rows from before belong to the
-- 'default' team (named after TEAM_NAME), so nothing changes for a server that never adds a team.
create table if not exists teams (
  id          text primary key,
  name        text not null,
  created_at  timestamptz not null default now()
);
create unique index if not exists teams_name on teams (lower(name));

alter table learnings  add column if not exists team_id text not null default 'default';
alter table presence   add column if not exists team_id text not null default 'default';
alter table skills     add column if not exists team_id text not null default 'default';
alter table team_tools add column if not exists team_id text not null default 'default';
alter table repo_rules add column if not exists team_id text not null default 'default';
create index if not exists learnings_team on learnings (team_id, repo, created_at);
create index if not exists presence_team on presence (team_id, updated_at);
create index if not exists skills_team on skills (team_id, name, status);
create index if not exists team_tools_team on team_tools (team_id, repo_key, name, status);

-- A repository rule belongs to one team: the same repository may be listed by different teams.
do $$ begin
  perform pg_advisory_xact_lock(7301);
  if exists (select 1 from pg_index i where i.indrelid = 'repo_rules'::regclass and i.indisprimary and i.indnatts = 1) then
    alter table repo_rules drop constraint repo_rules_pkey;
    alter table repo_rules add primary key (team_id, pattern);
  end if;
end $$;

-- A person's place in a team. A member with no row here is in no team (the workspace owner needs none).
create table if not exists team_members (
  team_id     text not null references teams (id) on delete cascade,
  member_id   uuid not null references members (id) on delete cascade,
  role        text not null check (role in ('admin', 'member')),
  created_at  timestamptz not null default now(),
  primary key (team_id, member_id)
);
create index if not exists team_members_member on team_members (member_id);

-- Named credentials a person's machines and agents sign in with, instead of one token for everything:
-- 'device' (a computer or phone) and 'agent' (CI, a cloud session; bound to one team). They expire, and each can be
-- revoked alone. Members' original tokens (members.token_hash) keep working as they are.
create table if not exists credentials (
  id          uuid primary key,
  member_id   uuid not null references members (id) on delete cascade,
  kind        text not null check (kind in ('device', 'agent')),
  name        text not null,
  team_id     text references teams (id) on delete cascade,
  token_hash  text not null unique,
  created_at  timestamptz not null default now(),
  created_by  text not null,
  expires_at  timestamptz not null,
  last_seen   timestamptz,
  revoked_at  timestamptz
);
create index if not exists credentials_member on credentials (member_id);

-- One-time steps (so a restart does not repeat them).
create table if not exists meta (
  key         text primary key,
  done_at     timestamptz not null default now()
);

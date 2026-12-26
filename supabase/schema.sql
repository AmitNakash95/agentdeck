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
-- Supabase grants every right on a new table by default: take them back first, or the line below limits nothing.
revoke update, delete, truncate on learnings from anon, authenticated;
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
revoke update, delete, truncate on decisions from anon, authenticated;
grant select, insert on decisions to anon, authenticated;

-- Clean up presence nobody refreshed for a day (needs the pg_cron extension, optional).
-- select cron.schedule('agentdeck-presence', '0 * * * *', $$delete from presence where updated_at < now() - interval '1 day'$$);

-- Ticket claims and the work history. Run this whole file again on an existing project.
-- One person per ticket: claimed by the first session on it, renewed while it is live, free again after 24 hours without.
create table if not exists ticket_claims (
  ticket      text primary key,
  repo        text not null,
  user_name   text not null,
  session     text not null,
  agent       text not null,
  claimed_at  timestamptz not null default now(),
  renewed_at  timestamptz not null default now()
);
-- What happened, without free text. Read it at /rest/v1/work_events?seq=gt.<last seen>&order=seq.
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

-- The database records both from presence, so no app has to. These run as their owner: the project key cannot write
-- events itself.
create or replace function agentdeck_presence_work() returns trigger language plpgsql security definer set search_path = public as $$
declare
  t text;
  fresh boolean;
begin
  if tg_op = 'DELETE' then
    insert into work_events (type, repo, user_name, session, agent, tickets) values ('session.ended', old.repo, old.user_name, old.id, old.agent, old.tickets);
    return old;
  end if;
  if tg_op = 'INSERT' then
    insert into work_events (type, repo, user_name, session, agent, status, tickets) values ('session.started', new.repo, new.user_name, new.id, new.agent, new.status, new.tickets);
  elsif new.status is distinct from old.status or new.tickets is distinct from old.tickets then
    insert into work_events (type, repo, user_name, session, agent, status, tickets) values ('session.status', new.repo, new.user_name, new.id, new.agent, new.status, new.tickets);
  end if;
  foreach t in array new.tickets loop
    insert into ticket_claims as c (ticket, repo, user_name, session, agent) values (t, new.repo, new.user_name, new.id, new.agent)
      on conflict (ticket) do update set repo = excluded.repo, user_name = excluded.user_name, session = excluded.session, agent = excluded.agent, renewed_at = now(),
        claimed_at = case when c.user_name = excluded.user_name then c.claimed_at else now() end
      where c.user_name = excluded.user_name or c.renewed_at <= now() - interval '24 hours'
      returning claimed_at = now() into fresh;
    if found and fresh then
      insert into work_events (type, repo, user_name, session, agent, status, tickets) values ('ticket.claimed', new.repo, new.user_name, new.id, new.agent, new.status, array[t]);
    end if;
  end loop;
  return new;
end
$$;
drop trigger if exists presence_work on presence;
create trigger presence_work after insert or update or delete on presence for each row execute function agentdeck_presence_work();

create or replace function agentdeck_claim_released() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into work_events (type, repo, user_name, session, agent, tickets) values ('ticket.released', old.repo, old.user_name, old.session, old.agent, array[old.ticket]);
  return old;
end
$$;
drop trigger if exists claim_released on ticket_claims;
create trigger claim_released after delete on ticket_claims for each row execute function agentdeck_claim_released();

alter table ticket_claims enable row level security;
alter table work_events enable row level security;
drop policy if exists "team reads claims" on ticket_claims;
drop policy if exists "team releases claims" on ticket_claims;
drop policy if exists "team reads events" on work_events;
create policy "team reads claims" on ticket_claims for select to anon, authenticated using (true);
create policy "team releases claims" on ticket_claims for delete to anon, authenticated using (true);
create policy "team reads events" on work_events for select to anon, authenticated using (true);
revoke all on ticket_claims, work_events from anon, authenticated;
grant select, delete on ticket_claims to anon, authenticated;
grant select on work_events to anon, authenticated;

-- A lesson's optional details (title, source, commit, checkedOn, repos, topics).
alter table learnings add column if not exists meta jsonb;

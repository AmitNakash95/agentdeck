# Design: suggested lessons and the decision history

Decided by the owner on 2026-12-21.

## Problem

Agents write lessons: every local session has its own `save_lesson` tool, always on, backed by its project's team; a remote agent gets
the same tool over a team server's MCP endpoint; and, independently, with the knowledge vault on, as `type: lesson` notes (`knowledge_save`).
All of these went straight into `LEARNINGS.md`, so one agent's wrong guess became an instruction-like note that every later session reads
first. People need to see what agents learned, and to decide what the team enforces. They also want to know, per project, who decided what
and when.

## Rules

1. A lesson **a person** saves ("Save learning", a note marked `share: team`) is **approved** at once.
2. A lesson **an AI agent** writes is saved as **suggested**: kept, visible, never lost, but **not** in `.agentdeck/LEARNINGS.md`, not
   imported into the vault, not in what MCP `team_lessons` returns, until a person approves it.
3. **No status means approved**, so old data, old servers and old clients keep working. The type is
   `status?: 'suggested' | 'rejected'` on `Learning`.
4. A person can **approve**, **edit then approve**, or **reject**. Rejecting an approved lesson **removes** it from future sessions.
   A rejected lesson keeps its text, so the same text is **not suggested again** (compared ignoring case and spacing).
5. Limits per agent: **5 suggestions per agent session and 20 per agent per rolling 24 hours**. Beyond that the suggestion is declined
   (MCP says so; a vault note is tried again later, so it is never lost).
6. Who decides: on a team server the **admins** (the creator is one) by default, or **every member** when the creator chooses so
   (Team → Approving lessons; `team_settings.review_by`, `POST /v1/settings/review`, creator only; whoami reports `reviewBy`).
   The history names whoever decided. On Personal and Supabase, you (Supabase has no roles). No auto-accept / off mode in this
   version: review first is the only mode. The Overview tab carries a badge with the number of suggestions waiting.

   ![The Review dialog](../review-light.png)

## Where the status lives

| Backend | Lessons | History |
|---|---|---|
| Personal (`local.ts`) | `status` in the lesson's JSON line; approving rewrites the line | `~/.agentdeck/team/decisions/<repo>.jsonl`, appended only |
| Team server (`selfhosted.ts`, `server/`) | `learnings.status` (`add column if not exists`); `POST /v1/learnings/decide` (admin only) | `decisions` table; a trigger refuses `update` and `delete`; the server writes lesson entries itself from the token |
| Supabase (`cloud.ts`) | `learnings.status`, sent only when set; an update policy limited to `status` and `text` | `decisions` table with insert and select policies only |

An **older app reading a newer team server** asks without `review=1`, and the server then sends approved lessons only, so it never
puts a suggestion into a session. A **newer app talking to an older server** checks `GET /v1/whoami` for `review: true` before sending a
suggestion; if it is missing the suggestion waits in the outbox (still suggested, still visible in Review) and the status line says to
update the server. Supabase cannot hold rows back from an older app: update every computer after running the upgrade SQL.

## The decisions audit, as interpreted

The owner asked for "an audit of decisions made by agents and users for each project, synced". It is built as:

- **An append-only log per project (and team)**: `Decision { id, repo, kind, subject, text, before?, actor, by, agent?, session?, at }`.
  `kind` is `suggested`, `saved`, `approved`, `edited`, `rejected`, `removed` (lesson decisions) or `decision` (a project decision).
  `edited` keeps the text before and after. Never edited, never deleted.
- **Lesson review events first**: every suggestion and every person's decision is an entry, with who (the person, or the agent and the
  person behind it) and which agent session.
- **Project decisions second**: a `type: decision` vault note with a project is written once to the log (author, agent, text as first seen).
  Later edits of the note are not logged.
- **Synced** through the same backends as lessons; **in backups** (a `## Decisions` section, restored idempotently by id); **shown** in
  Tools → Lesson review → History, filterable by project. A team server gives every member the same history.
- On a team server the **server** writes lesson entries from the signed-in token, so a member cannot forge another name; members may add
  `decision` entries (under their own name); only the admin may restore other kinds from a backup. On Supabase there is one shared key.

## Monitoring

A banner in the Overview with the pending count; in Review a table per agent (suggested, approved, edited, rejected, waiting), who and
which session suggested each lesson, and the history. No notifications for suggestions (they would carry lesson text).

## Known limits

- A note an agent writes into the vault is in the vault folder at once (the user's own folder). Only the **team copy** is held back.
- Later edits to a `type: decision` note are not logged.
- A backup restored by a member (not the admin) goes through the normal suggestion rules, so a restored suggestion can be declined by a limit.
- Counting limits on Personal and Supabase uses the history, so it cannot be bypassed by deleting lessons, but anyone with the Supabase key
  can bypass the app entirely.

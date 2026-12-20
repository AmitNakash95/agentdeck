# Design: workspaces (a company, its teams and projects)

Status: **built** · 2026-12-20 · server only, no company sign-in. Decisions taken by the owner: one server with many
teams; no sign-in provider (no OIDC, Microsoft or Google sign-in, group mapping or extra dependency).

## Problem

Today a team is one server, one admin token, and members who each hold a long-lived token that someone pasted to
them inside an invite code (`adk1_...`). For a company that means:

- A company has several teams, and each is a separate server and a separate invite.
- A token belongs to a person but not to a machine: a token in a CI job, a laptop and a phone are all "member
  Dana", they never expire, and revoking one means revoking all.

## Goals

- One server holds a **workspace**: several **teams**, each with its own members, lessons, sessions, skills, tools
  and repository list (its projects).
- Roles: owner, team admin, member.
- Every machine and agent gets its own **named, expiring, revocable credential**, owned by a person, built on the
  same bearer tokens the server already uses.
- Everything that exists keeps working: Personal, single-team servers, invite codes, the MCP endpoint, repository
  locks, old app versions.

## Non-goals

Any company sign-in (identity providers, OIDC, directory or group sync), changes to the app, and styling.

## 1. Model

```
workspace            one per server
 ├─ team             "Platform", "Payments": its own members, lessons, skills, tools, sessions
 │    ├─ project     a repository the team accepts (its repository list: host/owner/name or host/owner/*)
 │    └─ member      a person with a role in this team
 └─ person           a member row (name, original token)
      └─ credential  a machine or an agent: named, expiring, revocable
```

| Before | Now |
|---|---|
| A team server (`TEAM_NAME`, Postgres) | A workspace server. Its existing team is the team `default`, named after `TEAM_NAME` |
| `repo_rules` of the server | The `default` team's repository list; every team has its own |
| `members` row with a token | The same, plus a place in teams (existing members are put in `default` once) |
| `TEAM_TOKEN` admin token | The workspace **owner**: an admin in every team |
| Personal | Unchanged: local only, never part of a workspace |

## 2. Roles

| Role | Can |
|---|---|
| **Owner** (`TEAM_TOKEN`) | Everything: create teams, act as admin in any team, revoke a person everywhere |
| **Team admin** | Today's admin, inside one team: add people to the team and set their role, approve skills and tools, set the repository list, make machine credentials for the team's people, remove people from the team |
| **Member** | Today's member: see the team, share lessons, propose skills and tools, make agent credentials for themself |
| **Agent** | A credential, not a role: acts as its person in one team as a member, never an admin, cannot create credentials or add people |

A person can be in several teams with a different role in each.

## 3. Which team a request is for

The `AgentDeck-Team` header (a team id or name). Without it: the default team if the person is in it, else their
only team. So old app versions, old invite codes and existing MCP setups, which send no header, keep working. A
person in several teams (none the default) must send it. An agent credential is bound to one team and may not ask
for another; it stops working if its person leaves that team.

## 4. Credentials

Table `credentials`: `id, member_id, kind, name, team_id (agents), token_hash, created_by, expires_at, last_seen,
revoked_at`. Tokens are shown once and stored hashed.

| Kind | Prefix | Lifetime | Made by | Renewal |
|---|---|---|---|---|
| **device** (a computer, a phone) | `add_` | 30 days by default, 90 at most | a team admin, for a person in the team | renews itself (`POST /v1/credentials/renew`); one not used for its lifetime runs out |
| **agent** (CI, a cloud session) | `ada_` | 90 days by default, 365 at most | a member for themself, or a team admin | reissued, never renewed |

The server's existing lookup accepts them with the same `Authorization: Bearer` header, so the MCP endpoint and
every `/v1` route work with them unchanged, as does `claude mcp add ... --header "Authorization: Bearer ..."`.
Members' original tokens keep working. A credential stops when it expires, is revoked (alone, by its person or a team
admin), or when its person is revoked.

## 5. Server API

New, under the existing `/v1` (JSON, bearer):

- `GET /v1/teams` (the teams you are in), `POST /v1/teams` (owner).
- `POST /v1/teams/members` (add a person to the team, or change their role), `POST /v1/teams/members/remove`.
- `GET /v1/credentials` (yours; `?all=1` for a team admin), `POST /v1/credentials`, `POST /v1/credentials/renew`,
  `POST /v1/credentials/revoke`.

Changed: every data route and every MCP tool is scoped to the request's team. `GET /v1/members` lists the team's
people with their role. `GET /v1/whoami` also returns `teamId` and `owner`. A team admin who revokes a person (HTTP
or MCP `remove_member`) now removes them from that team; the owner revokes everywhere, so a one-admin-token setup
behaves as before.

## 6. Migration

Additive and automatic at start-up, as the existing schema is: create `teams`, `team_members`, `credentials`; add
`team_id` (default `'default'`) to lessons, sessions, skills, tools and repository rules; make a repository rule
unique per team; create the `default` team from `TEAM_NAME` (it follows `TEAM_NAME` if renamed); put every existing
member in it, once. A server that never adds a team behaves exactly as before. Verified by upgrading a database made
with the previous schema.

## 7. Tests

- `src/main/team/workspace.test.ts`: which team a request is for, roles, credential lifetimes and limits, who may
  issue what, team ids (in `npm run check`).
- `scripts/team-test/workspace.ts`: 47 checks against a real server and Postgres: teams, isolation of lessons,
  sessions, repository lists and skills, the old-client behaviour, MCP, roles, every credential rule, revocation.
  Part of `npm run test:team` (Docker), or alone: `node scripts/team-test/workspace.mjs <url> <owner token>`.

## 8. Left open

1. **The app.** It does not yet send `AgentDeck-Team`, renew machine credentials, or show teams and credentials.
   Until it does, a credential works by pasting it as the token of a team, and a machine credential stops after its
   lifetime. Small, but it touches `src/main/team/` and `TeamDialog.tsx`: a decision of its own.
2. **Existing members** are all put in the `default` team; an owner moves them with `POST /v1/teams/members`. No
   screen for it yet.
3. **Not built, no plan:** a workspace-wide repository ceiling, `workspace/team` names in `.agentdeck.json`.

## 9. Risks

- **Cross-team leakage** is the worst bug this can have. Every query takes the team from one place (`identify()`),
  never from the request body, and the integration checks assert isolation for lessons, sessions, repository lists
  and skills.
- **Migration on a live server.** Additive only; `team_id` has a default so an older server image keeps writing to
  the default team.

## Possible later

A company sign-in (an identity provider chosen by the organisation) could replace handing out tokens, with team
membership mapped from the provider's groups, and would give remote control from a phone a way to know which
machines belong to which person. It is out of scope and nothing here depends on it.

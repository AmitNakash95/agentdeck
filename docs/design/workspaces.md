# Design: workspaces (a company, its teams and projects, one sign-in)

Status: **first slice built, without sign-in** (section 8) · 2026-12-20. Decisions taken: one server with many teams (1), the company's own server runs sign-in (2). Sign-in itself, and group-claim mapping with it, is the next slice, deliberately not built yet (3, 4).

## Problem

Today a team is one server, one admin token, and members who each hold a long-lived token that someone pasted to
them inside an invite code (`adk1_...`). That works for five people. For a company it breaks down:

- Joining and leaving are manual. Nobody removes a leaver's token when their company account is disabled.
- A company has several teams and many repositories. Each team is a separate server and a separate invite, and
  nothing says which people belong to the company at all.
- Tokens are tied to nobody. A token in a CI job, a laptop and a phone are all "member Dana", and revoking one means
  revoking all of them.
- The roadmap item "remote control from your phone" has no answer to "who is allowed to control which machine".
  Hand-shared codes cannot express "my own machines".

## Goals

- A company creates (or joins) a **workspace**: one address, already segmented into **teams** and **projects**.
- People sign in with the company's identity provider: Microsoft Entra, Google Workspace, or any OIDC provider.
  No invite codes to hand around, no token to paste.
- Every machine and agent is a **named, revocable credential owned by a person**. Disable the person and all of
  theirs stop working.
- Everything that exists keeps working: Personal, single self-hosted teams, invite codes, the MCP endpoint, the
  repository locks, old app versions.

## Non-goals (this design)

- SCIM provisioning and directory-group sync (see question 3).
- A hosted AgentDeck sign-in broker run by us (see question 2).
- Building remote control itself. Section 7 shows how the identity layer makes it possible, nothing more.
- Any change to styling.

## 1. Model

```
workspace            one per server: name, sign-in provider(s), accepted-repository ceiling
 ├─ team             "Platform", "Payments": its own members, lessons, skills, tools, presence
 │    ├─ project     a repository (host/owner/name) the team works on, with an optional display name
 │    └─ member      a person with a role in this team
 └─ person           one real human, found by the identity provider's (issuer, subject)
      └─ credential  a machine, a phone or an agent: named, expiring, revocable
```

Mapping onto what exists:

| Today | In a workspace |
|---|---|
| A team server (`TEAM_NAME`, Postgres) | A workspace server. Its existing team becomes the team called `TEAM_NAME` |
| `repo_rules` of the team | The team's projects (same `host/owner/name` and `host/owner/*` patterns) |
| `members` row with a token hash | A person plus a `legacy` credential (still accepted) |
| `TEAM_TOKEN` admin token | The workspace **owner** token: break-glass, never expires, kept |
| `.agentdeck.json` `{"teams": [...]}` | Same, and a name may now be `workspace/team` |
| Personal | Unchanged. Local only, never part of a workspace |

A repository belongs to **one team** inside a workspace. If two patterns match, the most specific wins, and an
exact tie is refused when it is saved. (Two teams that need the same repository is a real case, but it is the
cause of most mistakes the lock feature exists to prevent. Start strict.)

The workspace has an optional **ceiling**: a list of accepted repositories like a team's. A team's list must sit
inside it, so a company can say "nothing outside `github.com/acme/*` ever reaches any team server" once.

## 2. Roles

| Role | Can |
|---|---|
| **Owner** (workspace) | Everything: sign-in settings, create teams, assign anyone anywhere, set the ceiling. The `TEAM_TOKEN` is an owner. |
| **Team admin** | Today's admin, inside one team: approve skills and tools, set projects, add and remove that team's members |
| **Member** | Today's member: see the team, share lessons, propose skills and tools |
| **Agent** | A credential, not a role: acts as its owner's person, limited to one team, cannot invite or approve |

A person can be a member of several teams with different roles. Owner is a property of the person, set by an
owner or by the bootstrap token. Roles live in AgentDeck, not in the identity provider (question 3).

## 3. Sign-in

The **server** is the OpenID Connect client. The company registers one application in their identity provider,
with one redirect address: `https://<server>/auth/callback`. Nothing is installed or registered per machine.

Providers are configured on the server (environment first, a settings page later):

| Preset | Issuer | Checked on every sign-in |
|---|---|---|
| Microsoft | `https://login.microsoftonline.com/<tenant-id>/v2.0` | `tid` equals the tenant; the multi-tenant `common` issuer is refused |
| Google | `https://accounts.google.com` | `hd` (hosted domain) is in the allowed list and `email_verified` is true; `hd` alone is not enough, it is checked server-side |
| Any OIDC | Any issuer that serves `/.well-known/openid-configuration` | Allowed email domains, if set |

Common rules: authorization-code flow with PKCE, `state` and `nonce`; the ID token's signature (JWKS), `iss`,
`aud`, `exp` and `nonce` are verified; a person is identified by **(issuer, subject)**, never by email (emails get
reused and renamed). Email is kept for display and for matching pre-invites.

**The device flow** is the one flow for desktop, SSH sessions and phones (RFC 8628 shape), so there is no local
callback port to open:

1. The app asks the server for a sign-in: `POST /v1/auth/device {machine}` and gets a code and a link.
2. It opens the link in the user's browser (or prints it and the short code when there is no browser).
3. The server sends the browser to the identity provider, verifies the answer at `/auth/callback`, finds or
   creates the person, and approves the code.
4. The app, polling `POST /v1/auth/token`, receives its credential. It never saw the provider's tokens.

**How a sign-in becomes a member** (decided by the workspace, in this order):

1. The person exists already: sign in.
2. An owner or team admin **pre-invited their email** to teams: the person is linked on first sign-in and gets
   those teams and roles. This is the normal path, and also how existing members are linked.
3. The email's domain is on the workspace's **auto-join** list: they become a member of the listed default
   team(s) only.
4. Otherwise: refused, with a message that names who to ask. (Nothing is created.)

Existing token members are linked only by an explicit pre-invite of their email by an admin, never by name or
by guess.

## 4. Credentials: machines and agents

Table `credentials`: `id, person, kind (device | agent | legacy), name, team (agents only), token_hash,
expires_at, last_seen, revoked_at`.

- **Device** (a computer or a phone): issued at sign-in, named after the machine (`AgentDeck`'s existing
  `hostname()`), short access token plus a rotating refresh token, so a leaked token ages out.
- **Agent** (CI, a cloud session): created by a person in *Team → Connect a remote agent*, bound to one team,
  with a required expiry (default 90 days), shown once. It is still a static bearer header, so
  `claude mcp add ... --header "Authorization: Bearer ..."` works as written today.
- **Legacy**: today's member tokens, until they are replaced.

All three are looked up by hash in the same `identify()` the server uses now, so the MCP endpoint and every
`/v1` route accept them without changes. A person's page lists their credentials; "sign out everywhere" and
"deactivate person" revoke them at once. Deactivating the person (an admin action in v1) is how a leaver loses
access (question 3 covers making that automatic).

## 5. One server, several teams

Every table that holds team data (`learnings`, `presence`, `skills`, `team_tools`, `repo_rules`) gains `team_id`.
Requests say which team they mean with a header, `AgentDeck-Team: <id>`. **No header means the workspace's
default team**, which is how old app versions and existing MCP clients keep working unchanged against an
upgraded server.

New routes (all under the existing `/v1`, the existing JSON-and-bearer style):

- `GET /v1/auth/config` (public): workspace name, sign-in providers. Lets the app show "Sign in with Microsoft".
- `POST /v1/auth/device`, `POST /v1/auth/token`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`; browser pages
  `GET /auth/verify`, `GET /auth/callback`.
- `GET /v1/teams` (mine, with my role in each), `POST /v1/teams` (owner).
- `GET/POST /v1/people`, `POST /v1/people/deactivate`, team membership changes (owner or team admin).
- `GET/POST /v1/credentials` (mine; admins can list any person's).

## 6. Migration

**An existing self-hosted team server.** The schema migration is additive and runs at startup like the current
one: create the workspace, create the default team named after `TEAM_NAME`, set `team_id` on every existing row
to it, copy `members` into people plus `legacy` credentials, copy `repo_rules` into the team's projects. Nothing
is deleted. With no `OIDC_*` settings the server behaves exactly as today, so upgrading changes nothing until an
owner turns sign-in on. Turning it on is: set the provider settings, restart, pre-invite emails.

**The app.** `teams.json` and each team's `config.json` are untouched. A workspace is stored next to them
(`~/.agentdeck/workspaces/<id>/`: address, name, credentials, mode 0600). Signing in creates one ordinary `Team`
per team you belong to, with its `config` pointing at the workspace and carrying the team id, so every existing
code path (publish, presence, lessons, locks, MCP endpoint) is reused. The app polls `/v1/teams` and adds or
removes those teams as you are added or removed; a removed team is treated like **Leave**: its sessions move to
Personal and nothing is sent anywhere.

**Personal.** Stays local and is never moved into a workspace. Assigning a repository to a workspace team is the
same action as today (it is the existing per-repository team choice, with the lock checks first).

**Joining.** Instead of an invite code: the person types the workspace address (or opens `agentdeck://join/<address>`,
which carries no secret) and signs in. Invite codes keep working for everything else.

## 7. Remote control

Not built here. What the identity layer gives it:

- Each machine already has a credential with a person and a name, and presence rows carry that machine id, so
  "which machines are mine" is a query.
- The phone signs in with the same flow and gets a `device` credential. Authorization is "the caller's person
  owns the target machine", with no pairing code.
- Transport: each machine keeps an outbound connection to the server (long poll or server-sent events), so no
  inbound port or VPN. The phone sends a command (answer, approve, deny, stop) addressed to a machine; the server
  checks ownership and relays it.
- The first version carries **state and prompts only** (what a session is waiting for, the answer you give), not
  the raw terminal stream, so terminal contents never sit on the server. Viewing someone else's machine is a
  separate, explicit admin feature, off by default.

## 8. First slice (built): teams, roles and credentials, no sign-in

Decided with the owner: no sign-in provider yet. Everything in sections 1, 2, 4, 5 and 6 that does not need one is
built, in `server/` only. Sign-in (section 3) and group-claim mapping are the next slice.

**What works now**

- **Several teams on one server.** `teams`, and `team_id` on lessons, sessions, skills, tools and repository lists.
  A team's data never shows in another: every query takes the team from one place (`identify()`), never from the
  request body. Repository lists are per team (the same repository may be on two teams' lists).
- **Additive migration.** The existing team becomes the team `default`, named after `TEAM_NAME` (it follows
  `TEAM_NAME` if you rename it). Rows get `team_id = 'default'`, and existing members are put in it once. A server
  that never adds a team behaves exactly as before; tested by upgrading a database made by the previous schema.
- **Which team.** The `AgentDeck-Team` header (an id or a name). Without it: the default team, else the person's
  only team. So old apps, old invite codes and existing MCP setups keep working; a person in several teams (none the
  default) must send the header.
- **Roles.** Owner (the `TEAM_TOKEN`; an admin in every team, the only one who creates teams or revokes a person
  everywhere), team admin, member, and agent (never an admin). `POST /v1/teams`, `GET /v1/teams`,
  `POST /v1/teams/members` (add someone or change their role), `POST /v1/teams/members/remove`.
- **Named, expiring credentials.** `credentials` table; `POST /v1/credentials` {name, kind, days, member_id},
  `GET /v1/credentials` (yours, or `?all=1` for a team admin), `POST /v1/credentials/renew`, `POST
  /v1/credentials/revoke`. A **device** credential (`add_...`) lasts 30 days by default, 90 at most, and renews
  itself; only a team admin issues it. An **agent** credential (`ada_...`) lasts 90 days by default, 365 at most, is
  bound to one team, and a member can make one for themself. Shown once, stored hashed, `last_seen` kept, revoked one
  by one, and all stop when the person is revoked. Members' original tokens keep working.
- **MCP** follows the same team and roles; `invite_member` and `remove_member` follow the new rules.

**Behaviour that changed** (worth knowing before upgrading a live server)

- `POST /v1/members/revoke` and MCP `remove_member` by a *team admin* now remove the person from that team
  (they are locked out of it) rather than from the whole server. The owner still revokes everywhere, so the single
  admin-token setup is unchanged.
- `GET /v1/members` lists the current team's people, with their role.
- `GET /v1/whoami` also returns `teamId` and `owner`.

**Not built, on purpose**

- Everything in section 3 (sign-in), group-claim mapping, SCIM, the workspace ceiling, `workspace/team` in
  `.agentdeck.json`, remote control.
- **Nothing in the app.** The app does not send `AgentDeck-Team`, does not renew machine credentials and has no screen
  for teams or credentials. A credential works today by pasting it as the token of a team (*Add a team by URL and
  token*), but a machine credential then stops after its lifetime because nothing renews it.

**Gaps this leaves** (each needs a decision, not a guess)

1. **How people get in.** Without sign-in, a person still receives a secret from an admin (an invite code or a
   credential). This slice makes those secrets named, expiring and revocable per machine, but does not remove the
   hand-over. That is what section 3 is for.
2. **The app side.** Using a second team on the same server needs the app to send the team header, and a machine
   credential needs the app to renew it. Small, but it touches `src/main/team/` and `TeamDialog.tsx`. Do you want
   that before sign-in, or together with it?
3. **Auto-join of existing members.** They are all placed in the default team. If your members belong in different
   teams after the upgrade, an owner moves them with `POST /v1/teams/members`; there is no screen for it yet.

Tests: `src/main/team/workspace.test.ts` (rules, in `npm run check`) and `scripts/team-test/workspace.ts` (47
checks against a real server and Postgres; part of `npm run test:team`, or alone with `node
scripts/team-test/workspace.mjs <url> <owner token>`).

## 8b. Next slice (proposed): sign-in

As in section 3: the server as OIDC client (Microsoft, Google, generic), the device flow, pre-invites and domain
auto-join, then group-claim mapping (a provider group becomes a team and role) once a provider is in place. One new
server dependency, `jose`. Remote control (section 7) follows it.

## 9. Decisions (answered)

Answers from the owner: **1** one server, many teams; **2** the company's own server runs sign-in; **3** group-claim
mapping (needs a provider, so it moves with sign-in to the next slice); **4** no sign-in provider in the first slice.
The original questions and options stay below for the record.

**1. One server for many teams, or a directory over many servers?**
- *One server, `team_id` on every table (recommended).* One address, one sign-in, one backup, per-team data kept
  apart by a column the server enforces. Cost: a bigger server change and a schema migration.
- *A directory over many existing servers.* Smaller server change, but every team is still a separate server and
  database to run, sign-in has to be repeated or federated across them, and "one workspace" becomes a client
  illusion. Not recommended.

**2. Who runs the sign-in?**
- *Each workspace server is its own OIDC client (recommended).* The company registers one application in their
  provider. No third party sees their identities, matching how this project treats self-hosting.
- *An AgentDeck-run broker.* The company registers nothing, and could later be a paid cloud option. Cost: a
  central service that handles every customer's identities, which this project does not run today.
  This can be added later without changing the credential model.

**3. How automatic should provisioning and leaving be?**
- *Manual roles plus domain or tenant allowlist plus pre-invites (recommended for v1).* An admin deactivates a
  leaver; device credentials are short-lived, so a leaver is out within hours of an admin action or at most
  the refresh lifetime.
- *Next, IdP re-check:* the server asks the provider whether the person is still active when a credential
  refreshes (stores the provider's refresh token, encrypted). Leavers lose access without an admin action.
- *Later, group-claim mapping* (a Microsoft or Google group becomes a team and role) and **SCIM** (the provider
  pushes users and groups). SCIM is a large, provider-specific surface; I would build it only for a customer
  who needs it.

**4. Scope of the first slice.** Is "server plus app join and sign-in" (section 8) the right first piece, with
remote control as its own design afterwards? The alternative is a server-only slice first (no app changes), which
is smaller but cannot be tried by a person.

## 10. Risks

- **Migration on a live server.** Mitigation: additive only, `team_id` added with a default and backfilled before it
  is made required; an old app keeps working through the default team.
- **Cross-team leakage** is the worst bug this feature can have. Mitigation: every query takes the team id from a
  single resolved context, never from the request body, with a test per route that a team-B credential cannot see
  team-A rows.
- **Provider quirks** (Microsoft multi-tenant issuers, Google `hd`, unverified emails) are where sign-in
  vulnerabilities come from. Mitigation: the rules in section 3 are written as tests first.
- **The break-glass owner token** is a standing secret. Kept, because losing the provider must not lock a company
  out of its own server; documented as "store it offline".

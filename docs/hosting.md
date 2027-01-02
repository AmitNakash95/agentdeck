# Hosting the team server yourself

Most teams don't need this page. `server/setup.sh`, the buttons in the app and the scripts in `deploy/` run the team
server on Docker and Postgres, and that stays the default.

This page is for a web service that wants to be the team server itself: under its own address, with its own sign-in, on
its own database. The app, the hook reporter and MCP agents connect to it the same way, with an address and a token.

**D1 storage is experimental.** It is tested on a stand-in over SQLite, not yet on Cloudflare itself, and may change.
Postgres is the supported storage.

| | AgentDeck's own server | Your service |
|---|---|---|
| Runs on | Docker, or any cloud in `deploy/` | anything that runs JavaScript, such as Cloudflare Workers |
| Database | Postgres | Postgres, or Cloudflare D1 (experimental) |
| Sign-in | tokens AgentDeck makes | those, your own, or both |
| Rules, routes, board, MCP | `server/core.mjs` | the same file |

## The smallest host

```js
import { teamServer } from 'agentdeck-server'
import { d1 } from 'agentdeck-server/d1'

let team
const server = (env) => (team ??= teamServer({ pool: d1(env.DB), adminTokens: [env.TEAM_TOKEN], teamName: 'Acme' }))

export default {
  fetch: (request, env) => server(env).fetch(request, { address: request.headers.get('cf-connecting-ip') }),
  scheduled: (_event, env) => server(env).cleanUp()
}
```

The package is not on npm yet: take the `server/` folder of a release tag, unchanged. On Workers, turn on the
`nodejs_compat` flag (the server uses `node:crypto` and `node:buffer`) and apply `server/migrations/d1/` as D1 migrations.

When the database already has a table with one of these names, give ours another: `d1(env.DB, { tables: { members:
'deck_members' } })`, and write your copy of the migrations with `renamed(sql, tables)`, which `d1.mjs` exports.

`server/index.mjs` is the full example: the same call with Postgres, a port and a timer.

## What the host gives it

Only `pool` is required.

| Option | What it is |
|---|---|
| `pool` | Where everything is kept: `d1(binding)`, `await postgres({ url })`, or your own (below) |
| `adminTokens` | The creator's tokens, 16 characters or more (a shorter one is an error). Leave it out if your own sign-in names an owner |
| `signIn(token)` | Your sign-in, asked about a bearer token AgentDeck does not know. Answers `{ id, name, role, owner }` or `null`. `id` is that person's row in `members`; `role` is `admin` or `member`; an `owner` can also change the team's settings |
| `keyStands(hash)` | Whether your own token with this SHA-256 (hex) still signs somebody in. The agent, feed and board tokens a person makes are tied to the token they made them with, and end when this answers `false`. Without it they end when the person's row is revoked |
| `hostMembers` | `true` when your service decides who is in the team. Inviting, removing and promoting are then refused, and the app hides them. Everyone's sessions and lessons, an admin's too, are listed under the name `signIn` gives; only an admin restoring a backup keeps the names in it. A project decision an admin writes is under that name too; history entries restored from a backup keep theirs. The web console has no **Connect** tab. Keep `members` up to date yourself: an agent token stops working when its owner's row has `revoked_at` |
| `ticketsOnly` | `true` to list only sessions on a ticket, under the ticket: no title and no branch name is kept, and a session without a ticket is not kept at all. The computer's name stays while the session is listed, as the app tells its own sessions by it. A lesson a person or an agent saves keeps the title of the session it came from |
| `reposOf(who)` | The repositories one person sees, for a service with its own groups: `null` for all of them, or a list of `host/owner/name` and `host/owner/*`. An empty list is none. Without it everyone in the team sees everything. [Who sees what](#who-sees-what) |
| `readOnly(who)` | `true` for somebody who reads lessons and the board but saves nothing. [Who only reads](#who-only-reads) |
| `historyDays` | Delete [activity history](#activity-history) older than this many days, 30 or more, when `cleanUp()` runs. Without it everything is kept |
| `teamName`, `publicUrl` | The team's name, and the address people use, for invite codes made over MCP. By default the address the request came to |
| `pages` | The board's page, `{ '/board': { type, text }, … }`, from `server/web/`. `boardPages()` in `http.mjs` reads it from disk; on Workers, put the files in your bundle as text. Without it the app doesn't offer the board |
| `attempts` | Counts wrong tokens per address: `{ limited(address), failed(address) }`. By default in memory, 30 a minute |
| `webhookUrl`, `webhookSecret` | [The webhook](events.md) |
| `background(promise)` | Work that outlives its request. On Workers, pass `waitUntil` |
| `onAnswer({ who, address, method, path, tools, status })` | Told about each answered request, for your own audit log. `address` is what you called `fetch` with. `tools` names what an agent did over MCP, never what it sent and not what was refused. Never holds the token, nor its hash. If it fails, `onError` is told and the answer stays as it was |
| `onError(error)` | An unexpected error; `console.error` by default |

`signIn`, `reposOf` and `onAnswer` may be asynchronous, and the answer waits for them.

## What it gives the host

- `fetch(request, { prefix, address })` answers a web standard `Request` with a `Response`. `prefix` is the path the server
  is under, such as `/api/agentdeck`; people then connect to `https://hub.example.com/api/agentdeck`. `address` is the
  client's address, for the wrong-token limit.
- `handle(req, { address })` is the same for a Node request, and answers `{ status, headers, body }`.
- `cleanUp()` removes sessions nobody refreshed for a day, and with `historyDays` older [activity history](#activity-history). Run
  it about once an hour.
- `routes` lists every route with its `method`, `path`, whether it `writes`, and which limited sign-ins may use it
  (`agent`, `feed`, `board`), so you can check them against your own rules.
- `work` reads who is on which ticket (`claims`) and what happened (`events`), for a page of your own.

## Who sees what

A team is one circle: everyone in it sees all of its work. A service with its own groups can narrow that with `reposOf`.
Each person then gets only the repositories you name, in the app, on the board, over REST and over MCP:

```js
// `repositoriesOf` is yours. It answers ['github.com/acme/shop', 'github.com/acme-labs/*'], or [] for somebody in no group.
const reposOf = (who) => (who.id ? repositoriesOf(who.id) : null)
```

- **What it covers:** sessions, the board, tickets, events, lessons, decisions, tools, project context, work plans and
  review requests. Anything about another repository is left out of every answer, and refused when it is sent.
- **Admins see everything,** and you are not asked about them. Their agent, board and feed are members, so you are asked
  about those: `who.id` is the person behind them. No `id` means the team's creator, or a route you run yourself.
- **You are asked once a request.** If `reposOf` fails or answers anything else, the request fails too. It never falls
  back to every repository.
- **Still for the whole team:** skills, token savers, the context for every project, people's names and the settings. An
  admin approves what is shared there.
- **A lesson for several projects** is read in each of them, and names only the ones the reader sees. Where members may
  approve lessons, only somebody who sees all of them can decide it.
- **A work plan** stays with the one who made it: when they no longer see its repository they can still delete it, not
  read or change it.
- **A ticket held on another project** looks free in the app. An agent that starts on it is told that someone on another
  project has it, without a name.
- **A GitHub issue** (`owner/name#12`) is claimed only for somebody who sees that repository, on github.com or on the
  session's own host. A Linear ticket names no repository, and is claimed as before.
- **A folder without a git remote** has no address to name, so only people without a limit can share work on it.
- **Event numbers** count the whole team's events. From `next` and `latest` a reader can tell how much happens elsewhere,
  never what or whose.
- **What you read yourself is not cut:** `work`, the webhook and the Slack digest carry the whole team's work.

## Who only reads

A service that manages its own users can give some of them a sign-in that reads and saves nothing:

```js
const readOnly = (who) => !mayWrite(who.id) // true or false; anything else fails the request
```

It is asked like `reposOf`: once a request, about everybody who is not an admin, also for their agent, feed and board
tokens. Such a sign-in reads lessons, the board and history, and its sessions are still listed (title and branch
included). It cannot save or suggest lessons or decisions, approve, share skills, tools or context, make work plans or
review requests, hold a ticket, or ask for or give help. Over MCP it is offered only the tools that save nothing. A route added later
is closed to it until listed.

## Keys, and erasing

The server refuses keys and passwords it recognises in anything a signed-in person or agent sends to be kept, from the
app and over MCP, with a message naming the field and never repeating the value. It knows common shapes only, so it is a
help and not a guarantee. A git remote's sign-in part is not looked at, as only the repository's name is kept.

An admin can erase the words of a lesson or a history entry for good: **Erase text** in **Tools → Lesson review**
(lessons also in the web console), or `POST /v1/erase` with `{ "kind": "lesson" | "history", "id": "…" }`. The lesson stops
reaching sessions, the history keeps who did what and when, a line says who erased it, and restoring an older backup over
it does nothing. The same words saved again as a new lesson are a new lesson. It does not reach backups, exports or copies already on people's computers; a key that was stored should
still be revoked.

D1 hosts apply `server/migrations/d1/0012_erasures.sql`.

## Signing in from a browser

With `hostMembers`, nobody has an invite code, so the web console and an assistant's connect page are off. A host that
already signs browsers in (a session cookie, a proxy that adds a header) can turn them on:

```js
teamServer({
  ...options,
  hostMembers: true,
  // Who is this request from? { id, name, role } of someone in the members table, or null.
  browserUser: ({ headers }) => personFromMyOwnSession(headers),
  reposOf
})
```

- Answer only for a sign-in you trust. Behind a proxy that sets a header, make sure nobody can reach the server around it.
- The person must be in the `members` table (add them there as you do for `signIn`), and their row's role is the one used.
- Claude's connect page shows one **Connect** button and the person's name. Only this server's own page can press it, so
  another site cannot connect an assistant using somebody's cookie. An assistant gets the person's lessons and board,
  never their admin rights.
- **It ends.** Setting `revoked_at` on the member ends their sign-ins at once. Without that, an assistant asks the browser
  again after a day (`browserDays`, 1 to 30), and the web console after 12 hours.
- `reposOf` applies as it does to every other sign-in. It is asked with `{ id, name, role }`.


## Storage

A storage has two functions:

- `query(text, params)` answers `{ rows, rowCount }`.
- `batch(statements, { lock })` runs several `[text, params]` in one transaction and answers their results in order. Two
  batches with the same `lock` never run at the same time.

The queries are written once, in the small part of Postgres's SQL that `d1.mjs` can turn into SQLite's. It refuses
anything else, so a query that would work on only one of them fails the tests.

**Tables.** `postgres()` applies `schema.sql` each time it starts. On D1 the host applies the files in
`server/migrations/d1/`, in order and once each. A released file never changes; a new version adds another. Apply new
files before the new server takes requests: for 0.18.0 those are `0006` to `0013`, and signing in and saving a lesson fail
without them.

**Limits on D1.** A Worker may make about 1,000 database queries for one request on Cloudflare's paid plan and 50 on the
free one. A computer's report of its live sessions makes two to six for each session, so one report may hold about 150
sessions on the paid plan and 8 on the free one. A value may be 2 MB and a database 10 GB.

## Checking a host

The team tests are the same for every host:

```bash
npm run test:team                                    # AgentDeck's own server, in Docker
npm run test:team:d1                                 # D1's storage, on a stand-in over SQLite
TEAM_TEST_D1=./open.mjs npm run test:team:d1         # a real D1: open() answers the database, with its tables made
TEAM_TEST_URL=https://… npm run test:team -- url     # a server that is already running
```

The last one signs in with the admin token in `scripts/team-test/stacks.ts` and fills the server with test data, so point
it at an empty test server, never at your team's. It expects AgentDeck's own members, so it is not for a server with
`hostMembers`.

## Security

- Serve it over HTTPS only. Tokens are the sign-in.
- `signIn` decides who gets in. Answer `null` for anyone who has left, and never answer a wider role than the token has.
- If your tokens can end or be revoked, give `keyStands` too, so what was made with one ends with it.
- The board page sends its own strict `content-security-policy`. If your service adds headers to every answer, keep these.
- Backups are yours: `server/backup.sh` is for the Docker server.

## Sign-ins, invites and tokens

Invite codes work once and run out; the app's sign-in rotates by itself (see [SECURITY.md](../SECURITY.md)). The defaults can be changed on the server:

| Variable | Default | Meaning |
|---|---|---|
| `INVITE_MINUTES` | 60 | How long an unused invite code works (up to 1440, a day). |
| `SESSION_IDLE_DAYS` | 30 | A sign-in not used for this long ends. |
| `SESSION_MAX_DAYS` | 180 | A sign-in ends after this long in any case; the person needs a new code. |
| `AGENT_TOKEN_DAYS` | 30 | How long a remote agent's or CI job's token works. Make a new one before then. |
| `FEED_TOKEN_DAYS` | 90 | The same for a read-only feed token. |

**Updating an existing server.** Members' apps swap their old token for a rotating sign-in the first time they connect. Update the apps first: an app from before this cannot join with the new codes. Agent and feed tokens older than their limit stop working at once, so make new ones for CI. On D1 hosts, apply `server/migrations/d1/0003_sso.sql` and `0004_sessions.sql`.

## Behind a proxy

Failed sign-ins are counted per address. Set `TRUSTED_PROXIES` to the number of proxies in front of the server that add
to `X-Forwarded-For`, so one caller's mistakes do not hold back everyone's. Leave it unset when the server is reached
directly: a caller could write any address. The Google Cloud and AWS deploys set it; on Railway or your own proxy, set it
once you know what the proxy adds. With Docker, add it to `server/.env` and run
`docker compose -p agentdeck up -d --build --wait` in `server/`. `DATABASE_POOL` (connections to the database, 10) is set the
same way.

`DATABASE_SSL` is empty (not encrypted), `require` (encrypted) or `verify`; any other word stops the server. `verify` checks a managed database's certificate, against the system's authorities or the PEM in
`DATABASE_CA`. The AWS deploy does this with Amazon's authorities for its region. The Docker server does not read either: its
database is the container beside it.

## Limits

Admins change these in the web console (`<server>/board`, **Settings**) or in the desktop app (**Sharing rules**). An
empty box is the standard value.

| Limit, per person | Standard | Most | Variable for a lower maximum (Docker) |
| --- | --- | --- | --- |
| Lessons added a minute | 30 | 1,000 | `MAX_LESSONS_PER_MINUTE` |
| Lessons added a day (UTC) | 1,000 | 100,000 | `MAX_LESSONS_PER_DAY` |
| Suggestions waiting for review | 200 | 5,000 | `MAX_SUGGESTIONS_WAITING` |

With `teamServer`, pass `lessonMaximums: { lessonsPerMinute, lessonsPerDay, suggestionsWaiting }`. The team's creator can
also set how many days of activity history are kept (30 or more), never longer than `HISTORY_DAYS` when that is set.

## Activity history

A team server keeps everything unless you say otherwise. To delete activity history after a while, set `HISTORY_DAYS` to
a number of days, 30 or more (the board shows the last 30, and a lesson can be marked for as long). With Docker, add it
to `server/.env` and run `docker compose -p agentdeck up -d --build --wait` in `server/` (`agentdeck` is
the name `setup.sh` and the app give it; without `-p` you would start a second, empty server). On Railway, Google Cloud or AWS, run the deploy
script with it, as in `HISTORY_DAYS=90 ./deploy.sh`; on Google Cloud and AWS give it on every deploy, since a deploy
without it keeps everything again. A host of its own passes `historyDays` to `teamServer` and runs `cleanUp()`.

The server deletes when it starts and then about once an hour. **What is deleted cannot be brought back**, except from a
database backup made before.

| Deleted when older than `HISTORY_DAYS` | Never deleted by this |
|---|---|
| Work events (`/v1/events`, a ticket's history, the activity export), except the newest one | Lessons, and suggestions waiting or rejected |
| The board's work reports: a session's ticket, pull request and token counts, by when it last reported | The decision history of lessons and projects |
| Which lessons a session was given, and what was marked | A `wrong` mark nobody has answered, which keeps the lesson flagged |
| | Work plans, skills, team tools, initial context, members, sign-ins and settings |

Sessions that stopped reporting are removed from the live list after a day, as before. The activity export and the
totals on the board reach back only as far as what is kept.

## Several teams on one server

A workplace with more than one team can run them on one server. The server you have today becomes its first team, with
the same address, members, invites and data.

**How it works.** Each further team lives at its own address, `https://your-server/t/<name>`, with its own tables: its
own members, lessons, board, repositories, settings and history. On Postgres that is one schema per team
(`team_<name>`), so no query of one team can read another's rows, and a sign-in from one team means nothing in another.
An invite carries the team's address, so the desktop app, agents and the web console work with it as they do today.

**Who does what.**

- The **server owner** (the holder of `TEAM_TOKEN`) creates and closes teams, and sets the server-wide standard values
  and maximums, and turns team help on. In the web console of the first team: **Teams & server**. In AgentDeck:
  **Team** → **Whole server**. Settings are sent only when you press **Save changes**. The owner can sign in to
  every team's console with the same code, and invites each team's first admin there.
- Each **team's admins** set their own limits, within the server's maximums. A limit they leave empty follows the
  server's standard value.

Server-wide settings: lessons a person can add in a minute and in a day, suggestions waiting, and days of history.
The environment variables (`MAX_LESSONS_PER_DAY`, `HISTORY_DAYS` and the others) still cap everything.

Closing a team stops its address from answering and keeps its data. Nothing here deletes a team.

**Database.** Each team in use takes up to 2 more connections per server instance, so check the limit of a small
database before adding many. The server refuses to start a team if `DATABASE_URL` sets its own `options`, or a pooler
drops them, because the team's schema would be lost. An address whose schema is still in the database, say after
restoring an older backup, cannot be used for a new team.

**A host's own hooks.** The first team asks them as a single team does. A further team also says which team it is:
`signIn(token, { team })`, `reposOf(who, { team })`, `browserUser({ headers, team })`, and `team` in what `onAnswer` is
told. There, `signIn` and `browserUser` let in only someone in that team's `members` table and not revoked, with the role
in that row, never as its owner.

**Only the first team** has single sign-on, the Slack digest and the webhook, because each is one environment setting.
Failed sign-ins are counted for the whole server, not per team.

**Hosts that embed `core.mjs`** get one team, as before, until they use `teamsServer` from `teams.mjs` and give it a
storage for each team (`open(name)`): on D1, a database per team with the same migrations.

## Updating a server

Update the app first. Then:

| The server was made with | To update it |
|---|---|
| The app, on this computer or over SSH | **Update server** in the team window, shown when the server is older than the app. Over SSH, only the team's creator has it |
| `server/setup.sh`, in a clone | `cd server && ./upgrade.sh` |
| A deploy script | From a clone, `git pull`. The app's own copy, `~/.agentdeck/kit`, is renewed when the app starts. Then run the same `deploy.sh` from the same folder: it keeps the region and team name, and stops if you give another region |

Both **Update server** and `upgrade.sh` back up the database first (to `~/.agentdeck/server-backups` on the computer that runs
the server), then restart and check it. The team is offline for a few minutes. `.env`, with the tokens and who can reach the
server, stays as it is. `upgrade.sh` also prints how to go back, and says so when the files were not newer. The button stops waiting after 15 minutes; the update may still be going on then, so
look again before you repeat it.

`upgrade.sh` fetches newer files only in a clone of AgentDeck. Anywhere else, put the new `server/` files over the old ones
(keep `.env`) and run `./upgrade.sh --no-pull`.

**On Windows** the button cannot update a server on the same computer, because the script needs a Unix shell. In WSL or Git
Bash, run `~/.agentdeck/kit/server/upgrade.sh --no-pull` (the `.agentdeck` folder is in your Windows user folder).

**Health.** Neither address needs a token. `GET /health` answers 200 while the server process is up; load balancers use it,
so a database outage does not replace the server. `GET /ready` also asks the database, and answers 503 when it has not within
two seconds; Docker's health check uses it.

**A lost `.env`.** `setup.sh` will not make new secrets over a database that is already there: put the server's own `.env`
back in `server/`.

**Restoring.** `./restore.sh file.sql` works on a stopped server too, and refuses a file that is not a team server's backup.
It also takes a backup made by an older version: it clears what is there and puts the backup
back, all or nothing. A further team that is not in the file keeps its data in the database, but its address stops answering
and cannot be used again; the script names such teams. To get one back, restore a backup that has it.

**A second server on one computer** needs its own copy of the repository, since `.env` belongs to one server:
`AGENTDECK_PROJECT=other PORT=8788 ./setup.sh "Other team"` there.

A deploy script knows its server by the state file beside it (`terraform.tfstate`, or `.railway-team`). In another copy of
AgentDeck it would start a new one.

## Single sign-on

Let teammates join with their company account (Google Workspace, Microsoft Entra ID, Okta, or any OpenID Connect provider) instead of passing invite codes around. It is off until you set it up.

1. At your provider, register an app of the **desktop** (native) kind. It must allow the redirect address `http://127.0.0.1` on any port, with PKCE.
2. Set these on the server and restart it:

| Variable | Meaning |
|---|---|
| `OIDC_ISSUER` | The provider's issuer address, such as `https://accounts.google.com` or `https://login.microsoftonline.com/<tenant id>/v2.0`. |
| `OIDC_CLIENT_ID` | The app's client id. |
| `OIDC_CLIENT_SECRET` | Only if the provider requires one for desktop apps (Google does). The server hands it to anyone who asks, which is how desktop apps work: never use a web app's secret here. |
| `OIDC_DOMAINS` | Required. Email domains that may join, separated by commas. |
| `OIDC_SESSION_DAYS` | How long a sign-in lasts (default 30). |
| `OIDC_TRUST_EMAIL` | `true` if your provider does not say `email_verified` (Entra ID does not). Only with a single-tenant issuer. |

**What it does.** The first sign-in makes a member; later ones find the same person by the provider's own id, not by email. Removing a member in AgentDeck cuts them off at once. Disabling them at the provider stops new sign-ins, and their current one runs out within `OIDC_SESSION_DAYS`. Invite codes keep working alongside it. Only connect to a server address your admin gave you.

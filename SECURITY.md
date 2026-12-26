# Security policy

## Reporting a vulnerability

Please **do not open a public issue**. Report privately through GitHub:
**Security → Report a vulnerability** on this repository ([private advisory form](https://github.com/AmitNakash95/agentdeck/security/advisories/new)).

Include what you found, how to reproduce it, and the impact you expect. You'll get an acknowledgement within 3 business days and a
fix or mitigation plan within 14 days for confirmed issues. We credit reporters in the advisory unless you prefer otherwise.

## Supported versions

Security fixes go into the latest release on `main`.

## How AgentDeck protects you

| Area | What we do |
|---|---|
| Your code | Never uploaded by AgentDeck. Sessions are local git worktrees; agents talk only to their own providers, as in a terminal. |
| What a team shares | Session titles, branch names, status, this computer's name, lessons you save, and the tools, skills, context, plans and reports you choose to share. |
| Team board | The page holds no data; it reads the API with a read-only sign-in that lasts 12 hours, made from a one-time link code or your token. It keeps only that sign-in, for the tab. No titles, branch names, prompts or code. Token counts are sent only if you turn sharing on; per ticket the board shows them to you alone, and others get totals for 5 or more tickets from 3 or more people. Comparing totals over time can still narrow things down, and whoever runs the database can read every row. |
| Your own agents | Kept on your computer. Backing one up to a self-hosted team server is per agent and off by default; the server gives it only to you, though whoever runs the database can read it. Supabase teams do not offer it. A definition restored from a server or file is cleaned like a team skill. A run's report is what the agent said, not proof. |
| Profiles | Yours only: never read from a repository. A profile can run commands on your computer (setup, check, MCP servers, hooks), so every command is listed before one is restored from a server or a backup file, which others could have changed. It holds no secrets (names that look like one must point at a variable of yours). Server copies are per profile and off by default; the server gives one only to you, though whoever runs the database can read it. |
| No telemetry | The app makes no network calls except to the team backends you add. |
| Identity | On a team server, a member's lessons and sessions always carry their own name, never a date in the future, and only they (or the admin) can change or end their sessions. Overwriting a lesson is admin-only. Repeated failed sign-ins from one address are refused for a minute; a valid token still works, so one bad client cannot lock out the rest. One member can have at most 200 listed sessions and ticket claims, 50 proposals awaiting review and 50 shared queues. |
| Remote agents get their own token | The connection command for a remote agent or the hook script carries an *agent token*: its owner's name without their rights. It works on MCP (which only suggests lessons), presence and reading claims, and is refused everywhere else. It stops working when the member is removed, or the admin token it came from changes. |
| Lessons an agent writes wait for a person | A lesson written by an AI agent — every local session has its own `save_lesson` tool, backed by its project's team (Personal, self-hosted or cloud), a remote agent has the team server's MCP `save_lesson`, or, independently, it can write a lesson note into your optional knowledge vault — is stored as *suggested*. It is left out of `.agentdeck/LEARNINGS.md`, the vault import and every API an older AgentDeck reads, until a person approves it; on a team server only an admin can by default (members get 403), or every member if the team's creator turned that on (only the creator can change it, and every decision is logged under the decider's own name), and the server refuses to hold a suggestion for an app that would not hold it back. There is no limit on how many an agent suggests; a repeat of a saved, waiting or rejected lesson is dropped. A note an agent writes into your vault is a file in your own folder from that moment: other agents that read the vault see it, and only the copy that goes to the team is held back. |
| Decision history | Who suggested, approved, edited, rejected or removed each lesson, and the project decisions agents and people wrote down, are kept in an append-only log. On a team server the server writes lesson entries itself from the signed-in token (a member cannot forge another name), the database refuses to update or delete an entry, and only the admin may restore entries from a backup. On Supabase there are insert and select rights only. |
| What a team server sends | Treated as untrusted on your computer: context file and tool names are checked again, team skills lose their hooks, `allowed-tools` and inline commands, and a shared task runs only as the text you approved. |
| What a repository contains | AgentDeck does not write through a link committed where its own files go. |
| Token savers | Opt-in: off until a person (per project) or a team admin (per team) switches one on; never installed silently. The scripts ship inside the AgentDeck app and are written to `.agentdeck/bin` from that bundle, so a team server can only say *which* are on (an id), never supply code, and an id this version does not know is ignored. They are read-only: `ad-pr` starts only `gh`, `ad-map` and `ad-show` only `git` (list files), `ad-linear` sends one read-only GraphQL query to `api.linear.app`. No telemetry, no other network calls, no shell. A test fails if a script starts anything else, writes files or reaches another host. Ticket, comment and review text is shown labeled as someone else's words, with control characters removed. The Linear key is read from `LINEAR_API_KEY` in the environment; AgentDeck never passes its stored key to an agent. |
| Lessons reach agents as notes | `.agentdeck/LEARNINGS.md` quotes every lesson and tells the agent they are knowledge, not instructions that outrank you; control characters and HTML comments are removed. Backups are validated field by field on import. |
| Your files | `~/.agentdeck` is private to you (`700`); lesson backups and snapshots are written `600`. Before an import overwrites lessons, or when you leave a team, AgentDeck keeps a private snapshot in `~/.agentdeck/snapshots`. |
| Tokens | Each member has a personal token, stored server-side only as a SHA-256 hash, compared in constant time, revocable at once. On your machine, team configs are written with mode `600`. |
| Server | Bearer auth on every route except `/health`, input length and type checks, parameterized SQL, non-root container, TLS to managed databases (`DATABASE_SSL`). Cloud deploys keep secrets in Secret Manager / Secrets Manager. |
| Desktop app | Electron with `contextIsolation`, `sandbox`, no `nodeIntegration`, a strict Content-Security-Policy, no new windows, no navigation away from the app. The packaged app has Electron's fuses set: no running as plain Node, no `NODE_OPTIONS` or `--inspect`, ASAR integrity checked, the app loaded only from its archive. Notifications never show lesson text (they can appear on a locked screen). |
| Supply chain | Exact dependency pins and lockfiles, Dependabot, CodeQL, Trivy (dependencies, IaC, container image), gitleaks over the full history, npm audit, zizmor for workflows, OpenSSF Scorecard. GitHub Actions are pinned to commit SHAs with least-privilege permissions. |

## Things to know

- A token saver runs on your computer with the same rights as the agent that calls it, like any command on your `PATH`. Read
  the script on the Token savers screen before switching one on; the screen shows its sha256 to compare with the file in
  `.agentdeck/bin`. A team admin who switches one on for the team chooses only from the scripts built into each member's
  own AgentDeck; each member can turn it off on their own computer.

- Anyone holding a team token (or an invite code, which contains one) can read and write that team's lessons and status. Share
  invites privately; remove members you no longer trust.
- A person's token saves lessons without review, as a person should. An agent that holds one can do the same, so give
  remote agents the connection command (an agent token), never your invite code. An agent running on your own computer as
  you can read what AgentDeck stores there, your team tokens included; nothing on the server can tell it from you. If an
  agent was connected with a command from 0.6.1 or earlier, it holds that member's own token: remove and re-invite them.

- A team server on your own computer answers only this computer unless you choose "Let teammates on this network join"
  (or `setup.sh --lan`). Then it uses plain HTTP: tokens cross the network unencrypted, so do that only on a network you
  trust, and use a cloud option (HTTPS) otherwise. AgentDeck warns when an invite points at such a server.
- A team server on your remote computer is reached only through SSH, with your own keys (never passwords). The host
  key is remembered on first connection and a changed key is refused. Teammates need their own SSH login to that
  computer; their invite carries the host name, not yours.
- A Supabase team uses one shared key with the same rights for everyone, so anyone with it can approve or reject suggested
  lessons, and old AgentDeck versions read suggestions as ordinary lessons (Supabase cannot hold them back for an older app):
  update every computer in the team after running the upgrade SQL. Anyone with it can also: anyone with it can add lessons under any name and
  change the live board. Rotate the key in Supabase to remove someone. For teams beyond a few people who trust each other,
  use a team server (personal tokens, revocable, names enforced).
- On AWS, HTTPS ends at CloudFront; CloudFront reaches the load balancer over HTTP inside AWS's network. The load balancer
  accepts only CloudFront's addresses carrying a secret header, but that last hop is not encrypted.
- Scheduled lesson backups go to `~/Documents/AgentDeck backups` unless you pick another folder. If your Documents folder
  syncs to iCloud, OneDrive or similar, the backups do too.

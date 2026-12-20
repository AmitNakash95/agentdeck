<p align="center">
  <img src="assets/brand/logo.svg" alt="AgentDeck: Deal your agents in." width="720">
</p>

<p align="center">
  <b>Run Claude Code, Codex and Gemini side by side, each on its own branch.<br>Share what they learn with your whole team.</b>
</p>

<p align="center">
  <a href="https://github.com/AmitNakash95/agentdeck/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/AmitNakash95/agentdeck/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/AmitNakash95/agentdeck/actions/workflows/security.yml"><img alt="Security" src="https://github.com/AmitNakash95/agentdeck/actions/workflows/security.yml/badge.svg"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/AmitNakash95/agentdeck"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/AmitNakash95/agentdeck/badge"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="macOS, Linux, Windows" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-ready-6aa9ff">
  <img alt="No telemetry" src="https://img.shields.io/badge/telemetry-none-brightgreen">
</p>

<p align="center"><img src="docs/screenshot.png" alt="AgentDeck: your sessions grouped by team and project, a terminal running tests, teammates and a remote CI agent in the sidebar" width="900"></p>

## Why AgentDeck?

One agent in one terminal is easy. Five agents across three repos and two teammates gets messy fast: they overwrite each other's files, you forget which one is waiting for you, and the bug one agent figured out on Monday gets figured out again on Tuesday.

AgentDeck deals each agent its own hand:

| | Without | With AgentDeck |
|---|---|---|
| 🃏 **Parallel agents** | They edit the same checkout and collide | Each session gets its own git worktree and branch, automatically |
| 👀 **Who needs me?** | Tab through terminals | 🟢 working · 🟠 waiting for you · ⚫ done, plus a desktop ping |
| 🧠 **Lessons** | Lost when the chat ends | "Save learning" once and every future session, yours or a teammate's, starts with it |
| 👥 **Teams** | "Is anyone on the checkout bug?" | Teammates' live sessions show up next to yours, grouped by team and project. Be in as many teams as you like |
| 🌐 **Remote agents** | Cloud and CI agents are invisible and start from zero | Over MCP they register sessions that show up in everyone's sidebar, read and save lessons, and see who is on what |
| 📊 **Overview** | Status meetings and Slack pings | One screen: what waits for you and since when, what changed and needs review, who is on which project, what the team just learned |
| ✅ **Review** | `git diff` gymnastics | A Changes tab shows everything since the branch began; commit in one click |
| 🔒 **Privacy** | n/a | No account, no telemetry; code stays in git. Team data is only titles, statuses and lessons |

### The Overview

Press **⌘0** (Ctrl+0) for the whole picture: who is waiting on you and since when, what each session changed and how big it is, who (people and agents) is on which project right now, and what the team just learned. Click anything to jump to it.

<p align="center"><img src="docs/overview.png" alt="The Overview: sessions waiting for you, changes to review sized in lines, who is on which project with teammates and a remote CI agent, and recent lessons" width="900"></p>

## Quick start

```bash
git clone https://github.com/AmitNakash95/agentdeck && cd agentdeck
npm install
npm run dev
```

Press **⌘N**, pick a repo, an agent and a task name, and go. Runs on **macOS, Linux and Windows**. You need Node 22+, git, a C++ toolchain for the terminal module (Xcode Command Line Tools · `build-essential` + `python3` · Visual Studio Build Tools), and the agent CLIs you want (`claude`, `codex`, `gemini`) signed in. AgentDeck finds them on your `PATH` (through your login shell on macOS and Linux, PowerShell on Windows).

Prefer an installer? `npm run dist:mac`, `dist:linux` (AppImage, .deb) or `dist:win` (setup .exe).

## Play as a team (about two minutes)

1. **Create.** Click **Team** (bottom left) → **Create a team** and pick a home for it. The app checks your tools and tells you how to fix anything missing.
2. **Invite.** As admin, type a teammate's name and send them the `adk1_…` code it makes.
3. **Join.** They click **Team → Join a team** and paste it. No URLs, no tokens.

Everyone has their own code, so **Remove** locks out one person without touching the rest.

| Home | How | Cost |
|---|---|---|
| 💻 This computer | One click in the app (Docker Desktop) or `server/setup.sh` | free |
| 🚂 Railway | `deploy/railway/deploy.sh "Team name"` | ~$5/mo |
| ☁️ Google Cloud | `deploy/gcp/deploy.sh <project-id>` (Cloud Run + Cloud SQL) | a few $/mo |
| 🟧 AWS | `deploy/aws/deploy.sh` (ECS + RDS + CloudFront) | ~$30/mo |
| ⚡ Supabase | 3 guided steps in the app | free tier |

Each deploy script checks your tools and sign-in, asks before creating anything, and ends by printing your admin invite code. Running it again updates the same server. Offline? Lessons wait in an outbox and upload when you're back. (Deploy scripts are bash: on Windows run them in WSL or Git Bash.)

### Connect remote agents over MCP

Every team server also speaks [MCP](https://modelcontextprotocol.io) at `/mcp`, so agents outside AgentDeck (a cloud session, a CI job, a teammate's other machine) share the same memory. **Team → your team → Connect a remote agent** gives you the command, e.g.:

```bash
claude mcp add --transport http agentdeck https://your-team.example.com/mcp --header "Authorization: Bearer <token>"
```

| Tool | What the agent can do |
|---|---|
| `start_session` / `update_session` / `end_session` | Register its work on a project: it appears in every teammate's sidebar (tagged *remote*) and Overview, with status (working or waiting for a person), title and branch, until it ends |
| `list_sessions` / `list_projects` | See who (people and agents) is on what, before starting duplicate work |
| `team_lessons` / `save_lesson` | Read the team's lessons for a repo, and save new ones |
| `team_info` | Team name, its own name and role |
| `invite_member` / `remove_member` | Admin tokens only: add or remove members and their agents |

An agent can only change its own sessions. Give a shared or CI agent its own invite, so you can remove it on its own.

## Features

- **Sessions in worktrees**: `agent/<task>-<id>` under `~/.agentdeck/worktrees`, in a real terminal (xterm.js + node-pty).
- **Status and notifications**: the sidebar badge counts sessions waiting on you.
- **Changes and commit**: commits, edits and new files since the branch began, committed in one click.
- **Shared learnings**: `.agentdeck/LEARNINGS.md` in every worktree, kept out of git; Claude Code is told to read it first.
- **Resume** after a restart (`claude --continue`, `codex resume --last`), and **Archive** removes the worktree and, if you want, the branch.
- **Teams**: Personal plus any number of teams. Each session belongs to one; the sidebar groups Team › Project › sessions, collapsible, with teammates inline. "Share with" picks the team per session.
- **Team presence** by repo, matched on the `origin` URL (SSH and HTTPS count as the same repo).
- **Overview** (`⌘0` / `Ctrl+0`): sessions waiting for you, longest first; changes to review per session, sized in lines; who is on which project across your teams, people and remote agents, with overlaps flagged; the latest lessons.
- **MCP endpoint** on every team server: remote agents do what a person in AgentDeck does.
- **Shortcuts**: `⌘N` / `Ctrl+N` new session, `⌘1`–`⌘9` / `Ctrl+1`–`9` switch session, `⌘0` / `Ctrl+0` Overview.

## Trust and security

- **Your code stays yours.** AgentDeck never uploads it; worktrees are local and agents talk only to their own providers.
- **No telemetry, no account.** The only network calls go to team backends you add.
- **Least privilege.** Per-member tokens (hashed on the server, revocable at once); agents over MCP can change only their own sessions; a sandboxed Electron renderer with a strict CSP.
- **Small attack surface.** The team server image is Alpine with Node and the app only (no npm), scanned for vulnerabilities on every change.
- **Checked on every change.** CI on macOS, Linux and Windows; CodeQL, Trivy, gitleaks, npm audit, zizmor and OpenSSF Scorecard; Dependabot; actions pinned to SHAs.

Details and how to report a vulnerability: [SECURITY.md](SECURITY.md).

## For hackers

```bash
npm run check          # type check + unit tests (Vitest)
npm run smoke          # session engine end to end: worktree, PTY, diff, commit, archive
npm run test:team      # every team backend in Docker, invites, MCP, multiple teams, offline outbox
npm run simulate:team  # each team benefit, against a running server
npm run dist           # unsigned, unpacked app for this OS in dist/
```

### Under the hood

| Part | File |
|---|---|
| Electron main: window, IPC, notifications | `src/main/index.ts` |
| Sessions: worktrees, PTYs, status, resume | `src/main/sessions.ts` |
| Git helpers: worktree, diff since base, commit | `src/main/git.ts` |
| State in `~/.agentdeck/state.json` | `src/main/store.ts` |
| Teams registry, storage backends, invites, outbox, presence | `src/main/team/` |
| OS differences (shells, links, lookups) | `src/main/platform.ts` |
| Team server (Node + Postgres) and its MCP endpoint | `server/index.mjs`, `server/mcp.mjs` |
| Supabase schema | `supabase/schema.sql` |
| Cloud deploys (Railway, GCP and AWS via Terraform) | `deploy/` |
| UI (React + xterm.js); the Overview | `src/renderer/src/`, `src/renderer/src/Dashboard.tsx` |

### Next up

Status from Claude Code hooks · open a PR from a session · search across sessions · per-repo setup scripts · split view · signed releases.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE). Brand assets are in `assets/brand/`.

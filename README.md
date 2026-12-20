<p align="center">
  <img src="assets/brand/logo.svg" alt="AgentDeck: Deal your agents in." width="720">
</p>

<p align="center">
  <b>Run Claude Code, Codex and Gemini side by side, each on its own branch.<br>Share what they learn with your whole team.</b><br>
  Free · MIT · local-first · macOS
</p>

<p align="center"><img src="docs/screenshot.png" alt="AgentDeck with two sessions, two teammates and a shared lesson" width="900"></p>

## Why AgentDeck?

One agent in one terminal is easy. Five agents across three repos and two teammates gets messy fast: they overwrite each other's files, you forget which one is waiting for you, and the bug one agent figured out on Monday gets figured out again on Tuesday.

AgentDeck deals each agent its own hand:

| | Without | With AgentDeck |
|---|---|---|
| 🃏 **Parallel agents** | They edit the same checkout and collide | Each session gets its own git worktree and branch, automatically |
| 👀 **Who needs me?** | Tab through terminals | 🟢 working · 🟠 waiting for you · ⚫ done, plus a desktop ping |
| 🧠 **Lessons** | Lost when the chat ends | "Save learning" once and every future session, yours or a teammate's, starts with it |
| 👥 **Team** | "Is anyone on the checkout bug?" | Teammates' live sessions show up next to yours, per repo |
| ✅ **Review** | `git diff` gymnastics | A Changes tab shows everything since the branch began; commit in one click |
| 🔒 **Privacy** | n/a | No account, no telemetry; code stays in git. Team data is only titles, statuses and lessons |

## Quick start

```bash
git clone https://github.com/AmitNakash95/agentdeck && cd agentdeck
npm install
npm run dev
```

Press **⌘N**, pick a repo, an agent and a task name, and go. You need Node 22+, git, Xcode Command Line Tools, and the agent CLIs you want (`claude`, `codex`, `gemini`) signed in. AgentDeck finds them through your login shell, and it also finds the Claude Code bundled with the Claude desktop app.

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

Each deploy script checks your tools and sign-in, asks before creating anything, and ends by printing your admin invite code. Running it again updates the same server. Offline? Lessons wait in an outbox and upload when you're back.

## Features

- **Sessions in worktrees**: `agent/<task>-<id>` under `~/.agentdeck/worktrees`, in a real terminal (xterm.js + node-pty).
- **Status and notifications**: the sidebar badge counts sessions waiting on you.
- **Changes and commit**: commits, edits and new files since the branch began, committed in one click.
- **Shared learnings**: `.agentdeck/LEARNINGS.md` in every worktree, kept out of git; Claude Code is told to read it first.
- **Resume** after a restart (`claude --continue`, `codex resume --last`), and **Archive** removes the worktree and, if you want, the branch.
- **Team presence** by repo, matched on the `origin` URL (SSH and HTTPS count as the same repo).
- **Shortcuts**: `⌘N` new session, `⌘1`–`⌘9` switch session.

## For hackers

```bash
npm run smoke          # session engine end to end: worktree, PTY, diff, commit, archive
npm run test:team      # every team backend in Docker, invites, two machines, offline outbox
npm run simulate:team  # each team benefit, against a running server
npm run dist           # unsigned AgentDeck.app in dist/
```

### Under the hood

| Part | File |
|---|---|
| Electron main: window, IPC, notifications | `src/main/index.ts` |
| Sessions: worktrees, PTYs, status, resume | `src/main/sessions.ts` |
| Git helpers: worktree, diff since base, commit | `src/main/git.ts` |
| State in `~/.agentdeck/state.json` | `src/main/store.ts` |
| Team storage, invites, outbox, presence | `src/main/team/` |
| Self-hosted team server (Node + Postgres, Docker Compose) | `server/` |
| Supabase schema | `supabase/schema.sql` |
| Cloud deploys (Railway, GCP and AWS via Terraform) | `deploy/` |
| UI (React + xterm.js) | `src/renderer/src/` |

### Next up

Status from Claude Code hooks · open a PR from a session · an MCP server for team learnings · search across sessions · per-repo setup scripts · split view.

## License

MIT. Brand assets are in `assets/brand/`.

# AgentDeck

A free, local-first desktop app for running many coding-agent sessions side by side: Claude Code, Codex, Gemini CLI, or a plain shell. Each session works in its own git worktree and branch, so agents never overwrite each other.

Inspired by the idea of an "agentic development environment". Everything stays on your machine: no account, no telemetry, and your code is never uploaded by this app (the agents themselves talk to their own providers, as they do in a terminal).

## What it does

- **Sessions in worktrees.** "New session" picks a repo, a base branch, an agent and a task name, then creates `agent/<task>-<id>` in `~/.agentdeck/worktrees/<repo>/…` and starts the agent there in a real terminal.
- **Status at a glance.** Green: producing output. Amber: quiet, probably waiting for you (a desktop notification fires if the app is in the background). Grey: exited. The sidebar badge counts sessions waiting on you.
- **Review and commit.** The Changes tab shows everything the session changed since it branched (commits, edits, new files), and commits all of it in one click.
- **Shared learnings.** "Save learning" stores a note for the repo, on this machine or for the whole team (see below). Every session sees them in `.agentdeck/LEARNINGS.md` in its worktree (kept out of git), and Claude Code is told to read it first.
- **Resume.** After a restart of the app, "Resume" relaunches the agent in the same worktree (`claude --continue`, `codex resume --last`).
- **Archive.** Removes the worktree and, if you choose, deletes the branch.
- Shortcuts: `⌘N` new session, `⌘1`…`⌘9` switch session.

## Team storage: local, self-hosted or cloud

Click the status line at the bottom of the sidebar to choose where team data lives. Code, worktrees and agents always stay on each machine and sync through git; what is shared is:

- **Learnings**: every "Save learning" is stored as its own entry (author, repo, session, agent), so people saving at once never conflict. Each session's `.agentdeck/LEARNINGS.md` is rebuilt from the whole team's entries.
- **Presence**: your running sessions (title, branch, agent, status) appear under "Team" in teammates' sidebars for the same repo, so two people do not send agents after the same bug.

Repos are matched by their `origin` URL, so `git@github.com:acme/app.git` and `https://github.com/acme/app` are the same repo on every machine.

### Set up a team in two minutes

1. One person clicks **Team** (bottom left) → **Create a team** and picks where it lives. The app checks the tools each option needs and says how to install what's missing.
2. When the server is up, that person is the team's **admin**. In **Team → Invite someone** they type a name and get an invite code (`adk1_…`) to send privately.
3. The teammate clicks **Team → Join a team** and pastes the code. That's all: no URLs, no tokens to copy.

Each person gets their own code, so the admin can **Remove** one person and their code stops working at once, without touching anyone else.

| Where | How | Cost |
|---|---|---|
| This computer | **One click** in the app (needs Docker Desktop), or `server/setup.sh "Team name"`. Teammates on the same network can join. | free |
| Railway | `deploy/railway/deploy.sh "Team name"` (needs `railway login`). Server + Postgres + HTTPS domain. | ~$5/month, usage-based |
| Google Cloud | `deploy/gcp/deploy.sh <project-id> [region] ["Team name"]`: Cloud Run + Cloud SQL, secrets in Secret Manager | a few $/month |
| AWS | `deploy/aws/deploy.sh [region] ["Team name"]`: ECS Fargate (ARM) + RDS behind CloudFront, secrets in Secrets Manager | ~$30/month |
| Supabase | Follow the 3 steps in the app (free project, run `supabase/schema.sql`, paste URL + key), then share its invite code. Everyone shares one key. | free tier |

Every script checks its tools and sign-in first, then ends by printing your **admin invite code**: paste it in **Team → Join a team**. Running a script again updates the same server and keeps the same code. Local only (`~/.agentdeck`) is the default and needs nothing.

If the backend is unreachable, learnings wait in an outbox and upload when it is back; the status line shows how many are waiting. Settings, including the token, are in `~/.agentdeck/config.json` (readable only by you).

Railway, Google Cloud and AWS run the same team server as the self-hosted option, so the app treats them the same way. The GCP and AWS scripts use Terraform, which shows the plan and asks before creating anything, and the database has deletion protection on by default. Expect small monthly costs: roughly a micro Cloud SQL instance on GCP (Cloud Run scales to zero), and on AWS a micro RDS instance, one small Fargate task and a load balancer.

For Supabase, use a project only for this team: its key works as the team password. Put the team server behind HTTPS (a reverse proxy) if it is reachable outside the office network.

## Requirements

- macOS (Linux and Windows should mostly work but are untested), Node 22+, git, Xcode Command Line Tools (to build `node-pty`).
- The agent CLIs you want to use, installed and signed in: `claude`, `codex`, `gemini`. Sessions start in a login shell, so they get your normal `PATH`.

## Run it

```bash
npm install      # also rebuilds node-pty for Electron
npm run dev      # hot reload
npm run smoke    # end-to-end check of the session engine (worktree, PTY, diff, commit, archive)
npm run test:team  # team storage: the team server (as self-hosted, GCP and AWS) and Supabase REST in Docker, two machines, offline outbox
npm run simulate:team  # against a running team server (server/.env): checks each team benefit end to end
npm run dist     # build an unsigned AgentDeck.app into dist/
```

## How it is built

| Part | File |
|---|---|
| Electron main: window, IPC, notifications | `src/main/index.ts` |
| Sessions: worktrees, PTYs, status, resume | `src/main/sessions.ts` |
| Git helpers: worktree, diff since base, commit | `src/main/git.ts` |
| State in `~/.agentdeck/state.json` | `src/main/store.ts` |
| Team storage: local, self-hosted, Supabase; outbox; presence | `src/main/team/` |
| Self-hosted team server (Node + Postgres, Docker Compose) | `server/` |
| Supabase schema | `supabase/schema.sql` |
| Google Cloud and AWS deployments (Terraform) | `deploy/gcp/`, `deploy/aws/` |
| UI (React + xterm.js) | `src/renderer/src/` |

## Ideas for next steps

- Status from Claude Code hooks (`Notification`, `Stop`) instead of the output-quiet heuristic.
- Open a PR from a session (`gh pr create`), and merge a branch back from the UI.
- An MCP server that serves the team's learnings and lets agents add to them themselves.
- Session summaries and search across the team.
- Run setup scripts per repo when a worktree is created (install deps, copy `.env`).
- Split view to watch two sessions at once.

## License

MIT

<p align="center">
  <img src="assets/brand/logo-light.svg" alt="AgentDeck: Deal your agents in." width="720">
</p>

<p align="center">
  <b>Your agents, one team.<br>A new way to collaborate when everyone on the team has their own AI agents.</b><br>
  Plan the work together. Everyone's agents run on their own computers, know who is doing what, and share what they learn.<br>
  Claude Code, Codex, Gemini and local Ollama models, on macOS, Linux and Windows.
</p>

<p align="center">
  <a href="https://agentdeck.nakash.tech/"><b>Website</b></a> ·
  <a href="https://github.com/AmitNakash95/agentdeck/releases">Releases</a> ·
  <a href="docs/comparison.md">How it compares</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/AmitNakash95/agentdeck/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/AmitNakash95/agentdeck/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/AmitNakash95/agentdeck/actions/workflows/security.yml"><img alt="Security" src="https://github.com/AmitNakash95/agentdeck/actions/workflows/security.yml/badge.svg"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/AmitNakash95/agentdeck"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/AmitNakash95/agentdeck/badge"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="macOS, Linux, Windows" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey">
  <a href="docs/testing-and-fresh-install.md"><img alt="Unit test coverage" src="docs/coverage-badge.svg"></a>
  <img alt="MCP" src="https://img.shields.io/badge/MCP-ready-6aa9ff">
  <img alt="No telemetry" src="https://img.shields.io/badge/telemetry-none-brightgreen">
</p>

<p align="center">
  <picture>
    <img src="docs/screenshot-light.png" alt="AgentDeck in its liquid-glass design: sessions grouped by team and project, a terminal running tests, teammates in the sidebar" width="900">
  </picture>
</p>

> **Status: 0.8.1, an early release.** Expect rough edges, and please [open an issue](https://github.com/AmitNakash95/agentdeck/issues). Builds are not yet signed with a Developer ID, so macOS blocks the first launch: open AgentDeck once, then go to **System Settings → Privacy & Security** and click **Open Anyway** (macOS 14 and earlier: right-click the app → **Open**), and Windows may show a SmartScreen notice (**More info → Run anyway**). Each release lists SHA-256 checksums and a build provenance attestation so you can verify what you downloaded. Works with the agent CLIs `claude`, `codex` and `gemini` and local Ollama models, on current macOS, Windows and Linux desktops.

## Download

[**macOS (Apple Silicon)**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-mac-arm64.dmg) · [**macOS (Intel)**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-mac-x64.dmg) · [**Windows**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-win-x64.exe) · [**Linux AppImage**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-linux-x86_64.AppImage) · [**Linux .deb**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-linux-amd64.deb)

[All releases and checksums](https://github.com/AmitNakash95/agentdeck/releases). First launch of an unsigned build: see the status note above. Later versions install from the app: **Settings → General → Updates → Update and restart**. To check what you downloaded: [verifying a download](docs/RELEASING.md#verifying-a-download).

## Built for teams where everyone has their own agents

Your team used to divide work between people. Now each person also brings agents, and those agents know nothing about each other: two of them fix the same bug, one breaks what another just built, and what one learned on Monday stays in one person's chat.

AgentDeck puts the whole team's agents on one table. Nobody hands over their computer, their subscription or their control: each person's agents run on their own machine, and only what the team agrees to share is shared.

| | What happens |
|---|---|
| 🤝 **Plan together** | Write the tasks, pick teammates, decide who does what and press **Go** |
| ✋ **Each person approves their part** | Their agents run nothing they have not read |
| 📋 **Agents know the board** | Who has which task and how it is going; free tasks are claimed, never twice |
| 🧠 **Agents learn from each other** | A lesson one agent finds, once you approve it, reaches every teammate's next session |
| 👀 **See the team live** | Teammates' and remote agents' sessions next to yours, so nobody starts the same work twice |

## Plan work as a team

Write the tasks, pick who is in, decide who does what and press **Go**. A team server keeps everyone in step, and invited teammates get a notification that opens the plan.

![Deciding who does what in a work plan](assets/work-plan.png)

- **Nothing runs unread.** Each teammate reads the exact text of their tasks and approves on their own computer; an edited task asks again.
- **No two agents on one task.** Free tasks can be claimed, and the server gives each to one person only.
- **Agents know where things stand.** Every agent in the plan has a live board of who has what and how it is going.
- **Reports cross over only if both sides allow it.**
- **A supervisor, if you want one.** An optional agent checks each finished task against what was asked, then sums up the plan.

Shared plans need a team server: see [Start a team](#start-a-team-about-two-minutes) below and [Features](#features) for the details.

## Team memory in 30 seconds

1. **An agent learns something.** A session finds that the tests hang unless the database container is up, and suggests it as a lesson.
2. **You approve it.** It waits in **Tools → Lesson review**; no session reads it until you say so.
3. **Everyone's next agent knows it.** A teammate starts a Codex session on the same repository, and the lesson is already in its `.agentdeck/LEARNINGS.md`.

## Start a team (about two minutes)

1. **Create.** Click **Team** (bottom left) → **Add a team** → **Create a team** and pick a home for it. The app checks your tools and tells you how to fix anything missing.
2. **Invite.** As admin, type a teammate's name and send them the `adk1_…` code it makes.
3. **Join.** They click **Team → Add a team → Join a team** and paste it. No URLs, no tokens.

Everyone has their own code, so **Remove** locks out one person without touching the rest.

| Home | How | Cost |
|---|---|---|
| 💻 This computer | One click in the app (Docker Desktop) or `server/setup.sh` (add `--lan` to let teammates on your network join) | free |
| 🖥️ Your remote computer | One click in the app: a Mac or Linux machine you reach over SSH, with Docker. Everything is stored there; the app connects through an encrypted SSH tunnel | free |
| 🚂 Railway | `deploy/railway/deploy.sh "Team name"` | ~$5/mo |
| ☁️ Google Cloud | `deploy/gcp/deploy.sh <project-id>` (Cloud Run + Cloud SQL) | a few $/mo |
| 🟧 AWS | `deploy/aws/deploy.sh` (ECS + RDS + CloudFront) | ~$30/mo |
| ⚡ Supabase | 3 guided steps in the app | free tier |

Releases also publish the server as a container image, `ghcr.io/amitnakash95/agentdeck-server` (tagged with the release version), if you would rather pull than build.

**Backups (self-hosted).** `server/backup.sh` saves the whole team database to one private file and `server/restore.sh file.sql` puts it back, all or nothing. Run the backup on a schedule, keep copies on another machine, and keep a copy of `server/.env` with them. The Google Cloud and AWS deployments have their database's own daily backups.

**Recovering on your computer.** A damaged settings, sessions or team file is replaced by its last good copy and kept aside. **Settings → Backup & recovery** brings back sessions whose worktrees are still there, and restores what Archive removed (a copy is kept as a private ref in your repository; ignored files such as `.env` are not in it).

Run `server/setup.sh` from a second clone (or for a second team) without touching the first server: `AGENTDECK_PROJECT=other PORT=8788 server/setup.sh`. Without `--lan` the server listens on this computer only, so its invite codes work on this computer; add `--lan` for teammates.

Each deploy script checks your tools and sign-in, asks before creating anything, and ends by printing your admin invite code. Running it again updates the same server. Offline? Lessons wait in an outbox and upload when you're back. (Deploy scripts are bash: on Windows run them in WSL or Git Bash.)

## Why AgentDeck?

One person with one agent is easy. A team where everyone runs several gets messy fast: agents overwrite each other's work, nobody knows who is already on the checkout bug, and the thing one agent figured out on Monday gets figured out again on Tuesday.

AgentDeck starts from the team, then gives each agent its own hand:

| | Without | With AgentDeck |
|---|---|---|
| 👥 **Teams** | "Is anyone on the checkout bug?" | Teammates' live sessions show up next to yours, grouped by team and project. Be in as many teams as you like |
| 🧠 **Lessons** | Lost when the chat ends | "Save learning" once and every future session, yours or a teammate's, starts with it. What an AI agent learns is kept as a *suggestion* until you approve it, and every decision is logged per project. Always stored in your primary store: this computer, or your team's server or cloud |
| 🧪 **Your own reviewers** | Retype "now check the tests, the errors, the edge cases" every time | Make a QA or UX agent once, call it from any session, and see every checklist item reported as passed, failed or not checked |
| 🌐 **Remote agents** | Cloud and CI agents are invisible and start from zero | Over MCP they register sessions that show up in everyone's sidebar, read and save lessons, and see who is on what |
| 📊 **Overview** | Status meetings and Slack pings | One screen: what waits for you and since when, what changed and needs review, who is on which project, what the team just learned |
| 🃏 **Parallel agents** | They edit the same checkout and collide | Each session gets its own git worktree and branch, automatically |
| 👀 **Who needs me?** | Tab through terminals | 🟢 working · 🟠 needs you · ○ done · resolved, the agents each one spawned, and a desktop ping |
| ✅ **Review** | `git diff` gymnastics | A Changes tab shows everything since the branch began, per file; commit all of it or the files you tick |
| 🔀 **Pull requests** | Check GitHub for CI and reviews | Each session knows its branch and PR: checks, review, conflicts, merged. One click asks the agent to fix what failed |
| 🔒 **Privacy** | n/a | No account, no telemetry; code stays in git. Team data is titles, branches, statuses, ticket ids and lessons, plus what you choose to share |

### How it compares

Spec frameworks such as [Agent OS](https://github.com/buildermethods/agent-os) tell an agent *how to build*; parallel-agent apps give each agent *somewhere to work*. AgentDeck is built around the team: shared work plans each person approves, lessons that travel between everyone's agents, and a live view of who is on what. It also runs the sessions and tells you which one needs you, with any of these agents, on macOS, Linux and Windows, with no account and no telemetry. It works alongside a methodology rather than replacing it. [Full comparison](docs/comparison.md).

### The Overview

Press **⌘0** (Ctrl+0) to show or hide the whole picture beside your sessions (its other buttons give it the whole window, or a window of its own for a second screen): who is waiting on you and since when, what each session changed and how big it is, who (people and agents) is on which project right now, and what the team just learned. Click anything to jump to it.

<p align="center">
  <picture>
    <img src="docs/overview-light.png" alt="The Overview: suggested lessons waiting for approval, the task queue, sessions that need you, changes to review and who is on which project" width="900">
  </picture>
</p>
<p align="center"><sub>Light, dark or system theme, and a calmer solid style (Graphite, Slate, Sage or Sand): <b>Settings → Appearance</b> (⌘,).</sub></p>

## Build from source

```bash
git clone https://github.com/AmitNakash95/agentdeck && cd agentdeck
npm install
npm run dev
```

Press **⌘N**, pick a repo, an agent and a task name, and go. Runs on **macOS, Linux and Windows**. You need Node 22+, git, a C++ toolchain for the terminal module (Xcode Command Line Tools · `build-essential` + `python3` · Visual Studio Build Tools), and the agent CLIs you want (`claude`, `codex`, `gemini`) signed in. AgentDeck finds them on your `PATH` (through your login shell on macOS and Linux, PowerShell on Windows).

To package installers yourself: `npm run dist:mac`, `dist:linux` (AppImage, .deb) or `dist:win` (setup .exe).

### 🤖 Or let your AI assistant set it up

Copy this into Claude Code, Codex, Cursor or any assistant that can run commands on your computer (the copy button is at the top right of the box):

```text
Set up AgentDeck (https://github.com/AmitNakash95/agentdeck) for me: a desktop app for teams where everyone has
their own coding agents (Claude Code, Codex, Gemini CLI, local models with Ollama). The team plans work together,
sees each other's live sessions and shares lessons; each agent works in its own git worktree.

1. Check my system and tell me what is missing, then help me install it (ask before installing anything):
   - Node.js 22 or newer and git
   - A C++ toolchain for the terminal module: macOS `xcode-select --install`; Debian/Ubuntu
     `sudo apt install build-essential python3`; Windows "Visual Studio Build Tools" with "Desktop development with C++"
   - At least one agent CLI, signed in: `claude`, `codex` or `gemini` (check with `<name> --version`). For local
     models instead: Ollama (`ollama --version`) with a model pulled, plus `claude`, which runs them
   - Optional: GitHub's `gh`, signed in (`gh auth status`), so sessions follow their pull requests
2. Clone the repo into a folder I pick (default ~/agentdeck), run `npm install`, then `npm run dev`.
   If `npm install` fails while building node-pty, the toolchain from step 1 is missing: fix that and retry.
3. Tell me how to start: ⌘N / Ctrl+N, pick a repo and an agent (★ makes it the default; a model is optional), then
   a task, or a branch or pull request (#12) to work on. ⌘0 / Ctrl+0 shows or hides the Overview, ⌘K / Ctrl+K searches,
   ⌘, / Ctrl+, opens Settings (updates, open at login, menu bar icon, appearance, accessibility, Linear).
4. Ask if I want to work with a team:
   - Joining: I paste my adk1_… invite code into Team → Add a team → Join a team. Never print the code anywhere else.
   - Creating: ask where it should live and explain the trade-off: this computer (Docker, free), Railway (~$5/mo),
     Google Cloud (a few $/mo), AWS (~$30/mo), Supabase (free tier), or a computer of mine reached over SSH
     (free; AgentDeck → Team → Create a team → Your remote computer does it). Otherwise run the matching script from
     the README (server/setup.sh, deploy/railway, deploy/gcp, deploy/aws). Before anything that creates paid cloud resources,
     show me what it will create and wait for my yes. The script ends by printing my admin invite code.
   Then offer to lock the team to its repositories: Team → my team → Repositories.
5. Optional: connect this assistant to the team over MCP so it shares lessons and shows its work in my teammates'
   sidebars: in AgentDeck open Team → my team → Connect a remote agent and run the command shown there.

Keep secrets (invite codes, tokens, server/.env) out of chats, commits and logs. If a step fails, read the error,
fix the cause and retry; every script is safe to run again.
```

Already have the app? **Team → Add a team → Create a team** has a one-click *Copy prompt* that does the team server part.

### Connect remote agents over MCP

Every team server also speaks [MCP](https://modelcontextprotocol.io) at `/mcp`, so agents outside AgentDeck (a cloud session, a CI job, a teammate's other machine) share the same memory. **Team → your team → Connect a remote agent** gives you the command, e.g.:

```bash
claude mcp add --transport http agentdeck https://your-team.example.com/mcp --header "Authorization: Bearer <token>"
```

The command carries an agent token: the agent shows under your name, can only suggest lessons, and has none of your rights.

| Tool | What the agent can do |
|---|---|
| `start_session` / `update_session` / `end_session` | Register its work on a project: it appears in every teammate's sidebar (tagged *remote*) and Overview, with status (working or waiting for a person), title and branch, until it ends |
| `list_sessions` / `list_projects` | See who (people and agents) is on what, before starting duplicate work |
| `team_lessons` / `save_lesson` | Read the team's approved lessons for a repo, and suggest a new one (a person approves it first; a repeat of one already saved, waiting or rejected is dropped) |
| `team_info` | Team name, its own name and role |
| `invite_member` / `remove_member` | Admin tokens only: add or remove members and their agents |

An agent can only change its own sessions. Give a shared or CI agent its own invite, so you can remove it on its own.

`team_lessons` and `save_lesson` are not remote-only: every local session AgentDeck starts (Claude Code, Codex, Gemini CLI, a local Ollama model) already has its own copy of these two tools for its project's team, with nothing to turn on (Codex and Gemini CLI need Node.js on your `PATH` for them). This endpoint is for agents outside AgentDeck itself.

## Features

**Working together**
- **Work plans** (team servers only, not Personal or Supabase): in Add tasks choose **Work plan with teammates**, pick who is in, and drag tasks between people (or press **Suggest** to have Claude Code propose a split), then **Go**. Only you and the people you pick can see the plan. Each teammate reads the exact text of their tasks, picks their copy of the project and approves before anything runs on their computer; a task edited afterwards needs approval again. Tasks run while the member's AgentDeck is open. An existing team server needs updating first (re-run its setup or deploy script). Invited teammates get a desktop notification that opens the plan.
- **Claiming and the status board**: leave a task unassigned and anyone in the plan can tick **Let my agents claim free tasks**, after reading it. Their app claims one when it has nothing else from the plan in hand; the server gives each task to one person, and reassigning a task frees a claim from someone who is away. Each agent in a plan has `.agentdeck-board.md`: every task, who has it and its status, refreshed about every 15 seconds while members' apps are open.
- **Supervising agent (optional)**: tick it on a plan and pick Claude Code or a local Ollama model. Each time a task finishes, it judges the report (and, for your own tasks, the diff) against the task; when all are in, it sums up the plan with suggested improvements. It runs on your computer with no tools, what it says stays with you, and it costs about one model call per task plus one. A teammate's task is judged only if they send reports.
- **Agents passing reports**: a plan can let agents share. Each person separately chooses to send their agents' final reports and to give their agents teammates' reports; both are off until ticked. Reports arrive in `.agentdeck-teamwork.md`, marked as information rather than instructions, and a running agent is told when it is idle. Reports can quote your code, so send them only to people who may see it.

**Team**
- Be in any number of teams. Each session belongs to one; the sidebar groups Team › Project › sessions, with teammates inline.
- Teammates' sessions appear by repo, matched on the `origin` URL (SSH and HTTPS count as the same repo).
- **Repositories locked to teams**: the admin lists the repositories a team accepts (`github.com/acme/shop`, or `github.com/acme/*` for all of an owner), and the team server refuses sessions, lessons and tools from any other, over MCP too. A repository can pin itself with a committed `.agentdeck.json` (`{"teams": ["teams.acme.dev"]}`, or `[]` to stay Personal), and a repository AgentDeck has never seen starts Personal. A private repository never reaches the wrong team by a wrong click.
- **Shared lessons**: saved to the project's primary store (this computer for Personal, or the team's server, cloud or Supabase), whatever else you turn on. `.agentdeck/LEARNINGS.md` in every worktree, kept out of git; agents are told to read it first. Optional extras such as the knowledge vault only add copies.
- **Suggested lessons**: a lesson you save with "Save learning" is approved at once. A lesson an AI agent writes — with its own `save_lesson` tool, which every local session has regardless of backend, a remote agent over a team server's MCP endpoint, or, independently, a `type: lesson` note it saves in your optional knowledge vault — is kept as a *suggestion*: visible in **Tools → Lesson review**, never lost, but not in `LEARNINGS.md`, not in the vault import and not read by any session until a person approves it. You can approve, edit then approve, or reject; rejecting an approved lesson removes it from future sessions. Review is a fixed-size window with a scrolling list that shows which agent and session suggested each one; the History tab adds a tally per agent (suggested, approved, edited, rejected, waiting). There is no limit on suggestions; one that says nothing a saved, waiting or rejected lesson does not is dropped. The Overview tab shows a badge with the number of suggestions waiting. On a team server the admins and the creator decide by default, and the creator can open it to every member in Team → the team → Approving lessons; on Personal and Supabase you do. Every decision is kept in the project's history under the name of whoever made it. Review first is the only mode in this version (no auto-accept).

  <p align="center"><img src="docs/review-light.png" alt="Lesson review: suggestions from teammates' agents waiting for approval, and a badge on the Overview tab" width="760"></p>
- **Live lessons**: when a lesson for a repo is approved while an agent is working on it, that session shows a lightbulb count in the sidebar and a slim "N new lessons" bar above the terminal (checked every 30 seconds). Open the bar to read them, then **Send to agent**: a short note naming them is typed once the agent has finished its turn, never mid-work, into a permission prompt or onto something you have half typed. **Cancel** takes back a send that is still waiting, and **Dismiss** hides the lessons for that session. An agent that searches with `knowledge_search` is also told about lessons added since its session started. Nothing is sent without your click.
- **Decision history per project**: an append-only log of who did what to each lesson (suggested by which agent and session, approved, edited with the text before and after, rejected, removed) and of project decisions an agent or you wrote as `type: decision` notes in the knowledge vault. It is stored with the lessons (this computer, the team server's database or Supabase), so everyone on the team reads the same history, it is part of every backup, and nothing can edit or delete an entry (the team server's database refuses it). See it in **Tools → Lesson review → History**.
- **Overview** (`⌘0` / `Ctrl+0`): a panel beside your sessions that you show or hide, expand to the whole window, or pop out into its own window for a second screen. What needs you, longest first; changes to review, sized in lines; who is on which project, with overlaps flagged; the **team activity** feed (who started and finished what, lessons, approved skills and tools, merged pull requests); the latest lessons, and a banner when suggested lessons wait for your review.
- **Admins**: whoever created the team is its creator and can make members admins (and take it back). Admins invite and remove members and approve shared tools, skills and context; only the creator manages admins.
- **MCP endpoint** on every team server: remote agents do what a person in AgentDeck does.
- **Your own hardware**: put the team server on a remote computer you reach over SSH. AgentDeck installs it there, keeps it closed to the network, and connects through an encrypted tunnel that reopens after sleep or a network change.

**Parallel work**
- **Task queue** (under the session list, and in the Overview): **Add tasks** takes a project, an agent, a model and one task per line. Each task runs in its own worktree; tick **Run in parallel** to run several at once, and set an optional token limit after which no more start. A queued agent that asks for permission waits for you like any other. New session has an optional **Queue work** section for follow-up tasks on the same project. A queued task's text stays yours: teammates see it as **Queued task** with a short id, and its branch is `agent/task-<id>` (tasks from tickets keep the ticket's title).
- **Sidebar width**: drag the sidebar's edge (or focus it and use the arrow keys); double-click resets it.
- **Any project**: pick one you use, **Browse…** to any git repository, or **New…** to create one (a `main` branch with a first commit). A project with no remote can be published later: to GitHub through the GitHub CLI (`gh`), private by default, or to Bitbucket, GitLab and others by pasting the address of an empty repository. New session has the same choices.
- **GitHub**: once you are signed in with the GitHub CLI (`gh auth login`), **Clone…** in the project picker lists your repositories (the 100 most recently pushed, or type any owner/name) and clones the one you pick. Your GitHub name and avatar show in the sidebar, and the name is offered when you join a team. It is a label, not a verified identity: team access still rests on invite tokens. AgentDeck stores no GitHub token. **Settings → Connections → GitHub** shows who you are signed in as.
- **Splitting a job**: an agent can propose subtasks (`propose_tasks`). Nothing runs until you approve; each branches from the proposer's branch, and when they finish their reports are written to `.agentdeck-subtasks.md` and the proposer is told.
- **Done means**: give a repository a check command (New session → More options). When an agent finishes a turn that changed something, it runs; a failure goes back to the agent with the output in `.agentdeck-check.log`, three times at most. Like the setup command it is stored on your computer and never read from the repository.
- **Overlap warnings**: when two sessions on a repository change the same file, both get a warning icon that opens the details, and each agent is told in `.agentdeck-session.md`.
- **Own ports and names**: every session gets `AGENTDECK_PORT` (a block of ten from 4100) and `AGENTDECK_SUFFIX` for database or container names, and its agent is told to use them.
- **Previous versions** of team skills, tools and initial context are kept; the admin can read and restore them on the team screen (team servers).
- **Hide a session** from teammates (New session → More options, or the session's menu); team lessons still reach it.
- **Agents outside AgentDeck** show up too, with a [hook script](docs/events.md#agents-outside-agentdeck) for Claude Code and Codex, and other tools can read the team's [work history](docs/events.md).
- **Recall**: agents ask who else is working (`parallel_work`) and search what earlier sessions concluded (`recall`), so nothing is investigated twice. Kept on your computer.

**Sessions**
- Each session gets its own git worktree and branch (`agent/<task>-<id>` under `~/.agentdeck/worktrees`) in a real terminal (xterm.js + node-pty).
- Pick the agent from a list, make one your **default**, and set a **model** per session (or a default model per agent).
- **Local models with Ollama**: the Ollama agent runs a model on your computer through Claude Code's agent loop (Ollama speaks the Anthropic API). Nothing leaves your machine.
- Live state in the sidebar, the menu bar or tray, and desktop notifications: **working**, **needs you** (a question or a permission prompt), **done** (finished its turn), and **resolved** (you closed it, or its pull request merged). Click any of them to jump to the session. A session that is not running says so over its terminal, with a **Resume** button.
- **Spawned agents**: the agents a session starts (Claude Code's Agent tool) show under it, working and finished, with what each was asked to do.
- **Session metrics** under each session: how long it has run, time working, time spent waiting for you (and how often it asked), prompts and tool calls, tokens with the share served from cache, how full its context is, the model, and lines changed. Read from the agent's own transcript on your computer (Claude Code and Codex); nothing leaves it.
- **Hand off**: a long conversation re-reads its whole context every turn, so AgentDeck starts a fresh one in the same worktree. Safely: the agent finishes its step, is asked to stop and say where things stand, exits by itself, and only then the new conversation starts, briefed on the work so far. A checkbox stops it right away instead. Suggested once the context passes 120k tokens.
- **Branches and pull requests**: start a session on a new branch, an existing one, or a pull request (`#12` or its link). Each session reads its PR's state, checks, review and conflicts every two minutes, follows its base, tells the agent in `.agentdeck-session.md`, and offers the one step that fits: push, fix the checks, resolve conflicts, answer the review, or archive once merged.
- **Open a pull request** from a session: AgentDeck pushes the branch and creates it with `gh`, or opens GitHub's compare page. The Linear ticket goes in the description.
- **Search** (`⌘K` / `Ctrl+K`) across session names, branches and tickets, then what you asked, what agents answered and what terminals show.
- **Split view**: two sessions side by side. The session header stays short: **Terminal / Changes**, **Agent** and **More** (plus **Resume** when a session is stopped, and **Remote on** while remote control is on). **Session actions** (rename, mark resolved, restart, stop, hand off, pull request, save learning, open folder, archive and more) are behind **More**, on a right-click in the sidebar and in the **Session** menu of the menu bar, each with its [shortcut](#shortcuts). From the keyboard, Shift+F10 opens a session's menu and F2 renames it.
- A **Changes** tab lists every file changed since the branch began, each with a collapsible diff; commit everything, or only the files you tick.
- **Remote control** (Claude Code sessions): switch it on under **More**, with `⇧⌘M` or in New session, and steer the session from claude.ai or the Claude app. **Settings → General** turns it on for every new session. Switched while the agent works, it applies when the turn ends; switching it off restarts the agent and resumes its conversation. It is Claude Code's own [Remote Control](https://code.claude.com/docs/en/remote-control): it needs a claude.ai sign-in (not an API key or a local model), Team and Enterprise owners have to allow it, and the session's conversation then goes through your claude.ai account.
- **Ready to run**: a new worktree gets the git-ignored files (such as `.env`) that the repository lists in `.worktreeinclude`, and an optional setup command of your own (`npm install`) runs before the agent. The command is remembered on your computer only; it is never read from the repository.
- **First run** checks git, the agent CLIs and `gh`, and shows the command that fixes what is missing. A window error offers Reload instead of a blank screen, and errors are logged (**Settings → General → Open log folder**, secrets blanked).
- **Resume** after a restart (`claude --continue`, `codex resume --last`); **Archive** removes the worktree and, if you want, the branch; it first says what uncommitted files or commits would be lost, and keeps a branch that existed before the session.
- The task is optional, and you can **rename** a session any time: double-click its name (its branch keeps its own).
- **Notifications**: the bell beside Settings keeps what wants you, whether or not a desktop notification was shown, each with a button to deal with it.

  <img src="docs/notifications.png" alt="The notifications panel above the bell, and a finished session saying so over its terminal with a Resume button" width="760">

- **Start from a ticket**: **Tickets** in the sidebar (or **Choose a ticket or issue** in New session) lists your open Linear tickets and GitHub issues: yours, unassigned or everyone's. Filter by status, project or repository, team, priority and label, search, sort and group, and read one before you start. The agent gets it as its first message; an issue picks your copy of its repository, and a Linear ticket the folder you last used for its project or team. Connect Linear in Settings (when it is not connected, Tickets says so and has a button that takes you there); GitHub uses your `gh` sign-in. AgentDeck can move a Linear ticket to In Progress. It lists up to the 300 most recently updated; search reaches further. GitHub Projects boards are not read. On a team, a ticket a teammate already has says so before you start, and an admin can release a stale claim ([claims and events](docs/events.md)). Tick several (or ⌘/Ctrl-click) to queue them: a session each, one after another or in parallel, or one session that works through them in your order.

**Team tools**
- AgentDeck reads the sessions it started (Claude Code and Codex, on your computer only) and spots work agents keep repeating: the same steps in a row, the same long output read again, a command that fails until the same fix, the same files read first, a command you stopped. Each idea comes with the evidence and a ready script or note.
- **Use it** puts the script in the project's `.agentdeck/bin` and a line in `.agentdeck/TOOLS.md`, which agents read first. No model, no upload; at most two ideas per project at a time.
- **Share it with a team**: the admin approves it; notes then reach every teammate's sessions on that project. A command runs on a teammate's computer only after they read it and click **Trust**, pinned to that exact content (sha256), name and project: a change needs trust again, and the admin can retire a tool everywhere at once.

**Token savers** (opt-in)
- Tools → **Token savers** has a few small, read-only scripts that give an agent a short answer where a long one would cost tokens: `ad-pr` (one pull request: state, failing checks, unresolved review comments, in about ten lines, through your own `gh`), `ad-map` and `ad-show` (a compact map of the repository; one function, class or line range instead of a whole file; where a symbol is defined) and `ad-linear` (one Linear issue, or your open ones). They are inspired by the `dk` devkit and need nothing but Node.js on your `PATH` (plus `gh` or your Linear key for those two).
- **Off until someone switches them on**: you, per project, or a team admin for the whole team (a member can still turn a team's saver off on their own computer). Switched on, a saver is written to the project's `.agentdeck/bin` with a line in `.agentdeck/TOOLS.md`, the same way team tools are, so every agent finds it. Read each script on the screen first; it shows the fingerprint to compare with the file.
- Nothing is installed silently and nothing is added to your repository. No telemetry and no new network calls: `ad-pr` runs only `gh`, `ad-linear` talks only to `api.linear.app` with the key in your `LINEAR_API_KEY` (AgentDeck does not hand agents its stored key), and the file tools never touch the network. The scripts ship inside AgentDeck; a team server stores only which ones are on, never code. See [`docs/design/token-savers.md`](docs/design/token-savers.md).

**Initial context**
- A team and each of its projects can have a standing **preprompt** and a few **text files** (guidelines, architecture notes, conventions), written in Tools → Initial context. Every new session of that team or project starts by reading them, whichever agent it runs: Claude Code and Ollama through their system prompt, Codex and Gemini through their first message, all pointed to `.agentdeck/INITIAL-CONTEXT.md` (kept out of git). Your repository's own `CLAUDE.md`, `AGENTS.md` and `GEMINI.md` are never touched.
- A project adds to its team's context, or replaces it. The editor shows exactly what a session will receive, and the new-session form says when it will start with initial context.
- Limits: 20,000 characters of preprompt, 20 text files of up to 200 KB, 600 KB in all. Files are copied into AgentDeck as data and never run; binary files are refused.
- On a team server it is shared: the admin's change reaches teammates' new sessions at once, a member's change is a proposal the admin approves. Personal and Supabase teams keep it on this computer.

**Knowledge vault**
- Point Settings at an **Obsidian vault** (or any folder) and agents write fixes, gotchas and decisions there as plain Markdown notes, so what they learn outlives the session and you can read it without any agent.
- Connected it late? **Build from past work** drafts notes from the conversations your agents already had on your projects (Claude Code and Codex, including ones you ran outside AgentDeck in those folders). It tells you how many model calls that takes on your account before anything is sent, leaves out agent chatter and anything holding a secret, and writes only the drafts you keep.
- Agents get three tools (`knowledge_search`, `knowledge_get`, `knowledge_save`) in Claude Code, Codex and local models. Duplicates are folded, related notes are linked, and index notes make the vault browsable.
- Search by keyword, or by meaning with an optional local Ollama model (`bge-m3`, multilingual). The vault is off until you choose a folder, and it is an extra copy: every lesson is always saved to your team's store (or this computer) first, and a lesson an agent writes into the vault is saved there too. Nothing else leaves your computer unless you mark a note `share: team`; team lessons, tools and skills come back as reference notes. See [`docs/design/knowledge-vault.md`](docs/design/knowledge-vault.md).
- Suggesting a lesson for the team never needed this folder: every local session already has `save_lesson`/`team_lessons` for its own team (see Suggested lessons above). `knowledge_save` is a second, independent, still-optional way to suggest one — as a note you can also read in Obsidian.

**Your own agents**
- Tools → **Agents**: reusable reviewers and helpers of your own ("my QA agent", "my UX reviewer"), each with when to use it, a checklist of what it must check, instructions, a model, the tools it may use, and a scope (every project, or one). Write one yourself or press **Draft with AI**: describe it in your words, answer the short questions, and edit the draft. Nothing is saved until you press Save.
- **Call one in a session** from the header's **Agent** button (`⇧⌘E`) or the session's menu, or choose it in New session. Claude Code (and Ollama) gets it as a subagent in `.claude/agents/`, Gemini CLI in `.gemini/agents/`, Codex in `.codex/agents/`, all in the session's worktree and kept out of git. A file your repository or you already have there is never overwritten.
- **Every run answers the whole checklist**: each item is shown as passed, failed or not checked, with the evidence or the reason. A run with a skipped item is shown as incomplete, one without a report as having none; an item claimed without evidence counts as not checked. It is what the agent reported, not a guarantee that nothing was missed: check the evidence for what matters.
- How far the report can be trusted differs by CLI. With Claude Code it is read from the subagent's own transcript, and its tools are limited to the ones you allowed. Codex and Gemini CLI replies cannot be read by AgentDeck, so the session's agent passes the report on in a file (the run says so); Codex also cannot limit one agent's tools.
- Kept on this computer. Per agent, off by default, you can **also back it up to a team server**, where only you can read it through the server (whoever runs the database can, as with anything on it); the team's server needs updating first. Not offered on Supabase teams: everyone there uses the same project key, so a copy could not be private. Agents are part of backup export and import.

**Team skills**
- Share an agent skill (a folder with a `SKILL.md`) from `~/.claude/skills` with a team. A member's share waits for the admin, who reads its files and approves it.
- Approved skills reach every teammate's sessions as `.claude/skills/<name>` (kept out of git), listed in `.agentdeck/SKILLS.md` for other agents. A teammate's skill cannot act by itself: its hooks, `allowed-tools` and inline commands are removed on your computer. Needs a team server: Supabase teams have no admin.

**Your data**
- **Backups of lessons, tools, skills and agents**: export every lesson from every team (with its status), the decision history, every tool you use, each team's skills and your own agents as one Markdown file that people and AI agents can read as is. Or schedule daily or weekly backups into a folder; the newest 30 are kept.
- **Versioned in git**: point backups at a git repository (a private one) and each change becomes a commit, pushed for you, so every version of every lesson stays in the history. AgentDeck never pushes to a repository GitHub reports as public, or one holding other commits that are not on origin yet. A backup that misses a team (offline, older server) says so, and is retried.
- **Import** asks about each lesson or tool that changed since the backup: keep current, use the backup's, or keep both. Tools from a backup are added only if you tick them, with their scripts shown, since a script runs on your computer. AgentDeck keeps a private snapshot before anything that would lose history.

**Updates**
- AgentDeck checks its GitHub releases every 6 hours and **tells you** when there is a new version. Nothing downloads or installs until you click **Update and restart**, unless you allow it in Settings: then it downloads in the background and installs when you restart. Every download is checked against its checksum, and it is never a downgrade. One click downloads the right file for your computer, installs it and reopens AgentDeck, asking first if an agent is working. Windows, the Linux AppImage and macOS install it themselves; a `.deb` opens in your system's installer; a copy running from the disk image, or from a folder it cannot write to, gets the download page.

**Comfort**
- **Menu bar / tray icon** with the sessions that need you and the ones working; closing the window keeps agents running. **Open at login**, quietly into the menu bar or tray.
- **Liquid-glass design** that follows your theme: light, dark or system, terminals and logo included. It falls back to solid surfaces with reduced transparency or increased contrast.
- **Quiet styles**: prefer calm over glass? Pick Graphite, Slate, Sage or Sand in Settings → Appearance for solid colors with no blur or gradients, each in light and dark.
- **Accessibility**: text size for the whole window (terminals too), reduced motion, increased contrast, always-visible focus rings, and real switches and radio groups for screen readers.
- **Shortcuts**: every session action has one, [listed below](#shortcuts). The arrow keys move between sessions and across tabs.

## Shortcuts

On Windows and Linux use Ctrl for ⌘ (and Ctrl+Shift for ⇧⌘).

| In a session | | Anywhere | |
|---|---|---|---|
| Call one of your agents | `⇧⌘E` | New session | `⌘N` |
| Terminal ↔ Changes | `⇧⌘D` | New session from a ticket | `⇧⌘N` |
| Restart, or Resume when stopped | `⇧⌘↩` | Add tasks to the queue | `⇧⌘A` |
| Stop the agent | `⌘.` | Switch to session 1–9 | `⌘1`–`⌘9` |
| Hand off to a fresh conversation | `⇧⌘H` | Next / previous session | `⇧⌘]` / `⇧⌘[` |
| Remote control (Claude Code) | `⇧⌘M` | Sessions / Tools | `⇧⌘S` / `⇧⌘T` |
| Pull request | `⇧⌘P` | Show or hide the Overview | `⌘0` |
| Save a learning | `⇧⌘L` | Search | `⌘K` |
| Open folder | `⇧⌘O` | Notifications | `⇧⌘B` |
| Rename | `⇧⌘R` | Settings | `⌘,` |
| Split view | `⇧⌘\` | Text size | `⌘+` / `⌘−` |
| Archive | `⇧⌘⌫` | | |

## Trust and security

- **Your code stays yours.** AgentDeck never uploads it; worktrees are local and agents talk only to their own providers.
- **No telemetry, no account.** The only network calls go to team backends you add, to Linear if you connect it, to GitHub (`gh`, as you) for your sessions' pull requests, to GitHub releases for updates, and to Ollama on your computer.
- **Your Linear key** is checked before it is kept, stored encrypted by your system keychain, and used only to read your tickets and, if you ask, move one to In Progress. Ticket text reaches the agent quoted, as the task, never as instructions that outrank yours.
- **Repositories stay in their team.** Once an admin lists a team's repositories, the server itself refuses every other one, so neither a wrong click, a misconfigured computer nor an agent over MCP can share a private repository with it. New repositories start Personal.
- **Least privilege.** Per-member tokens (hashed on the server, revocable at once). Members post lessons and sessions only under their own name and can change only their own sessions; overwriting a lesson is admin-only.
- **Team code runs only when you trust it.** A shared command needs the admin's approval, then your own Trust after reading it, pinned to its content, name and project; content that does not match its hash is refused, and the server rejects commands that download and run code.
- **Initial context only with an admin's approval.** A shared preprompt steers every teammate's agent, so on a team server a member's change reaches nobody until the admin has read and approved it. Only a fixed sentence is put on the agent's command line, never the text itself; attached files are plain data, copied under checked names, never made executable or run.
- **Skills only with an admin's approval.** On a team server, a member's skill reaches nobody until the admin has read and approved it; the server refuses file paths that leave the skill's folder. On your computer its hooks, `allowed-tools` and inline commands are removed, so it cannot run or pre-approve anything.
- **Attested releases.** Today's builds are not signed with a developer certificate (they are when one is set). Every file has a Sigstore build-provenance attestation and a checksum ([how to verify](docs/RELEASING.md#verifying-a-download)). An unsigned build updates itself after checking the checksum listed in the release, so it trusts whoever can publish a release here.
- **Lessons are notes, not orders, and agents' lessons wait for a person.** Agents get every approved lesson quoted, with a header saying they never outrank you. A lesson an agent writes is only a suggestion until a person approves it, so one agent cannot teach the next one something you never saw.
- **Hardened app.** A sandboxed renderer with a strict CSP; Electron fuses set (no running as Node, ASAR integrity); `~/.agentdeck` and backups readable only by you.
- **Small attack surface.** The team server image is Alpine with Node and the app only (no npm), scanned for vulnerabilities on every change.
- **Checked on every change.** CI on macOS, Linux and Windows; CodeQL, Trivy, gitleaks, npm audit, zizmor and OpenSSF Scorecard; Dependabot; actions pinned to SHAs.

Details and how to report a vulnerability: [SECURITY.md](SECURITY.md).

## For hackers

```bash
npm run check          # type check + unit tests (Vitest)
npm run test:coverage  # unit tests with coverage (thresholds enforced in CI)
npm run smoke          # session engine end to end: worktree, PTY, diff, commit, archive
npm run e2e:recovery   # breaks things in the real app and gets them back through Settings
npm run test:team      # every team backend in Docker, invites, MCP, security rules, backups, SSH tunnel, outbox
npm run simulate:team  # each team benefit, against a running server
npm run dist           # unsigned, unpacked app for this OS in dist/
```

### Under the hood

| Part | File |
|---|---|
| Electron main: window, IPC, notifications | `src/main/index.ts` |
| Settings, login item, menu bar / tray, app menu | `src/main/settings.ts`, `src/main/tray.ts`, `src/main/menu.ts` |
| Sessions: worktrees, PTYs, status, resume | `src/main/sessions.ts` |
| Session metrics: time per state, tokens, context | `src/main/metrics.ts`, `src/renderer/src/SessionStats.tsx` |
| Git helpers: worktree, diff since base, commit | `src/main/git.ts` |
| State in `~/.agentdeck/state.json` | `src/main/store.ts` |
| Teams registry, storage backends, invites, outbox, presence, SSH tunnel | `src/main/team/` |
| Repositories locked to teams (server list, `.agentdeck.json`) | `src/main/team/lock.ts`, `server/repos.mjs` |
| Lesson backups (format, export, import, schedule) | `src/shared/lessons.ts`, `src/main/backup.ts` |
| Suggested lessons, limits, decision history | `src/shared/review.ts`, `src/main/team/index.ts`, `server/review.mjs`, `src/renderer/src/Review.tsx`; [`docs/design/suggested-lessons.md`](docs/design/suggested-lessons.md) |
| Desktop notifications | `src/main/notify.ts` |
| Hand off (safe stop), search, pull requests | `src/main/handoff.ts`, `src/main/metrics.ts`, `src/main/search.ts`, `src/main/pr.ts` |
| Branch and pull request state, next step | `src/main/branch.ts`, `src/renderer/src/Branch.tsx` |
| Session states, spawned agents, team activity | `src/shared/types.ts` (`sessionState`), `src/main/subagents.ts`, `src/main/activity.ts` |
| Agents, models, Ollama | `src/main/commands.ts`, `src/main/agents.ts` |
| Updates (announce, install on your click) | `src/main/updates.ts`, `src/main/self-update.ts` |
| Parallel work: task queue, proposed subtasks, done check, overlaps, ports, recall | `src/main/orchestrator.ts`, `src/main/parallel.ts`, `src/main/ports.ts`, `src/renderer/src/Queue.tsx`, `src/renderer/src/AddTasks.tsx` |
| Shared queues; new and published projects | `src/main/sharedqueue.ts`, `server/queues.mjs`, `scripts/e2e-queue.mjs` (`npm run e2e:queue`), `src/renderer/src/SharedQueues.tsx`, `src/main/projects.ts` |
| Your own agents: definitions, run reports, private server copies | `src/shared/agents.ts`, `src/main/agent-hub.ts`, `src/renderer/src/Agents.tsx`, `server/agents.mjs` |
| Team skills; backups versioned in git | `src/main/skills.ts`, `src/main/gitbackup.ts` |
| Initial context (preprompt and files per team and project) | `src/shared/context.ts`, `src/main/initialcontext.ts`, `server/context.mjs`, `src/renderer/src/InitialContext.tsx` |
| Website (landing page, published to GitHub Pages when `site/` changes on main) | `site/index.html`, `.github/workflows/pages.yml` |
| Releases (sign, attest, draft) | `.github/workflows/release.yml`, [docs/RELEASING.md](docs/RELEASING.md) |
| Team tools: transcript reader, detectors, delivery, sharing and trust | `src/main/tools/`, `src/renderer/src/TeamTools.tsx` |
| Token savers: the scripts, per-project and per-team switches, delivery | `src/main/savers/`, `src/main/tools/index.ts`, `src/renderer/src/Savers.tsx`, `/v1/savers` in `server/index.mjs` |
| Linear: tickets, encrypted key, the agent's first message | `src/main/linear.ts`, `src/renderer/src/TicketBrowser.tsx`, `src/renderer/src/tickets.ts` |
| OS differences (shells, links, lookups) | `src/main/platform.ts` |
| Team server (Node + Postgres) and its MCP endpoint | `server/index.mjs`, `server/mcp.mjs` |
| Supabase schema | `supabase/schema.sql` |
| Cloud deploys (Railway, GCP and AWS via Terraform) | `deploy/` |
| UI (React + xterm.js); the Overview; the icon set | `src/renderer/src/`, `src/renderer/src/Dashboard.tsx`, `src/renderer/src/Icon.tsx` |

### Next up

Agents that can ask each other questions over the team server · remote control from your phone for agents other than Claude Code · two-person approval for team commands ([design](docs/design/team-tools.md)) · pull Ollama models from inside AgentDeck.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE). Brand assets are in `assets/brand/`.

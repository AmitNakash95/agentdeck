<p align="center">
  <img src="assets/brand/logo-light.svg" alt="AgentDeck: Deal your agents in." width="720">
</p>

<p align="center">
  <b>Run all your coding agents in one window. Bring your team to the same table.</b><br>
  Claude Code, Codex, Gemini CLI and Atomic Chat and local Ollama models, each on its own git branch.<br>
  A free desktop app for macOS, Windows and Linux. No account, no telemetry, MIT licensed.<br>
  <b>You don't have to install it:</b> <a href="#use-it-without-installing-anything">put the team server online and keep working in your own agent</a>.
</p>

<p align="center">
  <a href="https://agentdeck.nakash.tech/"><b>Website</b></a> ·
  <a href="https://github.com/AmitNakash95/agentdeck/releases">Releases</a> ·
  <a href="docs/features.md">All features</a> ·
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

## Why you might want it

One coding agent is easy. Three at once, or a team where everyone runs their own, gets messy fast:

| When this happens | AgentDeck does this |
|---|---|
| Two agents edit the same checkout and overwrite each other | Every session gets its own git worktree and branch, automatically |
| An agent has been waiting for your answer for twenty minutes | Shows who is **working**, who **needs you** and who is **done**, with a desktop notification |
| You retype "now check the tests, the errors, the edge cases" | You make a QA or UX agent once and call it from any session |
| What an agent figured out on Monday is figured out again on Tuesday | You save it as a lesson and every later session starts with it |
| Two teammates' agents fix the same bug | You see each other's live sessions and split the work before it starts |

It does not replace your agents or your subscriptions: it runs the CLIs you already use, on your computer.

## Get started

**1. Download** [**macOS (Apple Silicon)**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-mac-arm64.dmg) · [**macOS (Intel)**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-mac-x64.dmg) · [**Windows**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-win-x64.exe) · [**Linux AppImage**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-linux-x86_64.AppImage) · [**Linux .deb**](https://github.com/AmitNakash95/agentdeck/releases/latest/download/AgentDeck-linux-amd64.deb)

**2. Open it.** Builds are not yet signed with a Developer ID, so the first launch needs one extra step. macOS: open AgentDeck once, then **System Settings → Privacy & Security → Open Anyway** (macOS 14 and earlier: right-click → **Open**). Windows: **More info → Run anyway**.

**3. Start a session.** Press **⌘N** (Ctrl+N), pick a git repository and an agent, and give it a task. You need git and at least one agent CLI signed in (`claude`, `codex` or `gemini`), or Ollama with a model and `claude`, or Atomic Chat with a model.

[All releases and checksums](https://github.com/AmitNakash95/agentdeck/releases). Later versions install from the app: **Settings → Updates → Update and restart**. To check what you downloaded: [verifying a download](docs/RELEASING.md#verifying-a-download).

> **Status: 0.18.4, an early release.** Expect rough edges, and please [open an issue](https://github.com/AmitNakash95/agentdeck/issues). Each release lists SHA-256 checksums, and the files built by its Release workflow have a build provenance attestation.

## Use it without installing anything

The desktop app is optional. Put a team server online once and work in Claude where you already do: in the browser, the
desktop or phone app, or Claude Code.

| With only a server | Also needs the desktop app |
|---|---|
| Read the team's approved lessons and suggest new ones | Run agents side by side, each on its own branch |
| See who is working on what, and list your own work | The task queue, swarms and work plans |
| Approve lessons, see the board and invite people, in the web console | Review changes and open pull requests |

1. **Someone puts the server online**, on a public HTTPS address, with one [deploy script](#start-a-team-about-two-minutes). It takes a terminal, or Claude Code to run it for you.
2. **Each person connects** at `https://your-server/connect`: add the address to Claude and paste an invite code.

[Full guide](docs/connect.md). Other agents that speak MCP can point at `https://your-server/mcp` too; they have not been tried with the browser sign-in, and ChatGPT is not supported yet.

## What you can do

### Run agents side by side
Each session is a real terminal on its own branch. Review everything it changed in the **Changes** tab, comment on lines and send the comments back, discard what you don't want, commit the rest, open the pull request, and watch its checks and review from the same place. Split view shows two sessions at once, **⌘K** searches them all, and **Hand off** starts a fresh conversation before a long one gets expensive.

### Make your own reviewers
In **Tools → Agents**, describe the reviewer you keep wishing for, or let AI draft it: what it checks, how it works, which model and tools. Call it from any session. Every item on its checklist comes back **passed, failed or not checked**, with evidence; a skipped item or a missing report is never shown as complete. It is what the agent reported, not a guarantee. [More](docs/features.md)

### Save a setup as a profile
In **Tools → Profiles**, put together how Claude Code should work for one kind of job: instructions, model, your agents, MCP servers, skills, token savers, permissions, hooks and the check the work must pass. Pick the profile in New session. It adds to your normal setup, is yours only, and writes nothing into the repository. [More](docs/features.md)

### See everything at once
**⌘0** (Ctrl+0) shows the Overview: who is waiting on you, what changed and needs review, who is on which project and what was just learned.

<p align="center"><img src="docs/overview-light.png" alt="The Overview: sessions that need you, changes to review and who is on which project" width="900"></p>

## Working with a team

Everyone's agents run on their own computer with their own subscription. The team shares only what it chooses to: who is on what, work plans, lessons, and the tools and skills an admin approves.

### Plan the work together

Write the tasks, pick who is in, decide who does what and press **Start the plan**. A team server keeps everyone in step, and invited teammates get a notification that opens the plan.

![Deciding who does what in a work plan](assets/work-plan.png)

- **Nothing runs unread.** Each teammate reads the exact text of their tasks and approves on their own computer; an edited task asks again.
- **No two agents on one task.** Free tasks can be claimed, and the server gives each to one person only.
- **Agents know where things stand.** Every agent in the plan has a live board of who has what and how it is going.
- **Reports cross over only if both sides allow it.**
- **A supervisor, if you want one.** An optional agent checks each finished task against what was asked, then sums up the plan.

Shared plans need a team server: see [Start a team](#start-a-team-about-two-minutes) below and [all features](docs/features.md) for the details.

### Follow the work on a board

A team server also serves a board at `<server>/board`: who is on which ticket, where its pull request stands, and each
ticket's history. Open it from **Team → Open team board**. It shows no titles, branch names, prompts or code. The same
page is the team's console: review suggested lessons, invite and remove people, change the team's settings, and see how to connect.
[Details](docs/board.md)

### Hear about it in Slack

If you want it, the team server posts one message a day: the tickets that moved, pull requests, who is being waited for and lessons to review. It is off until you give it a Slack webhook address. [How](docs/events.md#slack-digest)

### Let the team learn once

1. **An agent learns something.** A session finds that the tests hang unless the database container is up, and suggests it as a lesson.
2. **You approve it.** It waits in **Tools → Lesson review**; no session reads it until you say so.
3. **Everyone's next agent knows it.** A teammate starts a Codex session on the same repository, and the lesson is already in its `.agentdeck/LEARNINGS.md`.

### Start a team (about two minutes)

1. **Create.** Click **Team** (bottom left) → **Add a team** → **Create a team** and pick a home for it. The app checks your tools and tells you how to fix anything missing.
2. **Invite.** As admin, type a teammate's name and send them the `adk1_…` code it makes.
3. **Join.** They click **Team → Add a team → Join a team** and paste it. No URLs, no tokens.

Everyone has their own code, so **Remove** locks out one person without touching the rest.

| Home | How | Cost |
|---|---|---|
| 💻 This computer | One click in the app (Docker Desktop) or `server/setup.sh` (add `--lan` to let teammates on your network join) | free |
| 🖥️ Your remote computer | One click in the app: a Mac or Linux machine you reach over SSH, with Docker. Everything is stored there; the app connects through an encrypted SSH tunnel | free |
| 🚂 Railway | `deploy/railway/deploy.sh "Team name"` | ~$5/mo |
| ☁️ Google Cloud | `deploy/gcp/deploy.sh <project-id>` (Cloud Run + Cloud SQL) | ~$10/mo |
| 🟧 AWS | `deploy/aws/deploy.sh` (ECS + RDS + CloudFront) | ~$60/mo |

Cloud prices are for a small team that is always on, at list prices in December 2026 for the scripts' standard sizes. AWS is Frankfurt: load balancer, four public addresses, database and server. Google Cloud is mostly the database. Traffic and tax come on top, so check your provider's calculator.

Releases also publish the server as a container image, `ghcr.io/amitnakash95/agentdeck-server` (tagged with the release version; `latest` is the newest published release), if you would rather pull than build.

**Inside a service you already run.** The server's rules are separate from Node and Postgres, so a web service can host
them itself, with its own sign-in and on Cloudflare D1 (experimental) if it has no Postgres. [How](docs/hosting.md). Nothing above needs it.

**Updating (self-hosted).** Update the app first, then the server, by where it came from: [each case](docs/hosting.md#updating-a-server).
For a server the app set up on this computer or over SSH, press **Update server** in the team window. From a clone,
`server/upgrade.sh` gets the newer files. Both back it up first and check that it answers. For the cloud deploys, get the newer
files, then run the deploy script again from the same folder.

**Backups (self-hosted).** `server/backup.sh` saves the whole team database to one private file and `server/restore.sh file.sql` puts it back, all or nothing. Run the backup on a schedule, keep copies on another machine, and keep a copy of `server/.env` with them. The Google Cloud and AWS deployments have their database's own daily backups.

**Old activity.** The server keeps everything. To delete activity history after a while (never lessons or the decision history), set `HISTORY_DAYS`: [what it deletes](docs/hosting.md#activity-history).

**Recovering on your computer.** A damaged settings, sessions or team file is replaced by its last good copy and kept aside. **Settings → Backup & recovery** brings back sessions whose worktrees are still there, and restores what Archive removed (a copy is kept as a private ref in your repository; ignored files such as `.env` are not in it). When a copy in git cannot hold all of a worktree (another repository, worktree or submodule is in it, or git or AgentDeck cannot read or copy something in it), Archive says so and moves the whole folder to `~/.agentdeck/set-aside`. It stays a working checkout, off its branch; delete it when you no longer need it. A folder that has to be kept whole goes to `~/.agentdeck/set-aside`, or to `.set-aside` beside the worktrees when they are on another disk.

Run `server/setup.sh` from a second clone (or for a second team) without touching the first server: `AGENTDECK_PROJECT=other PORT=8788 server/setup.sh`. Without `--lan` the server listens on this computer only, so its invite codes work on this computer; add `--lan` for teammates.

The AWS and Google Cloud scripts keep Terraform's state in `deploy/<cloud>/terraform.tfstate` on the computer that ran them. It holds the admin token and the database password: keep that computer's disk encrypted, never commit or send the file, and keep a copy somewhere safe, or a later run cannot update the same server. On AWS, people reach CloudFront over HTTPS, but CloudFront reaches the load balancer over plain HTTP, because HTTPS there needs a domain and certificate of your own.

Each deploy script checks your tools and sign-in, asks before creating anything, and ends by printing your admin invite code. Running it again from the same folder updates the same server, with the region and team name it has; it stops if you name another region. Offline? Lessons wait in an outbox and upload when you're back. (Deploy scripts are bash: on Windows run them in WSL or Git Bash.)

### Connect remote agents over MCP

**Several teams?** One server can hold them all, each with its own people, lessons and settings
([how](docs/hosting.md#several-teams-on-one-server)).

**No app needed:** with just a team server, people can use it from claude.ai or Claude Code by adding its address and
pasting their invite code. See [Use your team without the app](docs/connect.md).

Every team server also speaks [MCP](https://modelcontextprotocol.io) at `/mcp`, so agents outside AgentDeck (a cloud session, a CI job, a teammate's other machine) share the same memory. **Team → your team → Connect agents outside AgentDeck** gives you the command, e.g.:

```bash
claude mcp add --transport http agentdeck https://your-team.example.com/mcp --header "Authorization: Bearer <token>"
```

The command carries an agent token: the agent shows under your name, can only suggest lessons, and has none of your rights.

| Tool | What the agent can do |
|---|---|
| `start_session` / `update_session` / `end_session` | Register its work on a project: it appears in every teammate's sidebar (tagged *remote*) and Overview, with status (working or waiting for a person, and why if it says), its model if it says, title and branch, until it ends |
| `list_sessions` / `list_projects` | See who (people and agents) is on what, before starting duplicate work |
| `mark_lesson` | Say whether a lesson your session was given helped, was not needed, or is wrong |
| `team_lessons` / `save_lesson` | Read the team's approved lessons for a repo (newest first; when there are too many for one answer it says how many older ones it left out), and suggest a new one (a person approves it first; a repeat of one already saved, waiting or rejected is dropped; up to 30 lessons a person a minute and 1,000 a day unless an admin changes it) |
| `team_info` | Team name, its own name and role |
| `ask_for_help`, `help_review`, `help_inbox`, `offer_help`, `choose_helper`, `help_task`, `submit_report`, `cancel_help`, `list_helpers` | [Ask the team for help](docs/connect.md#ask-the-team-for-help) with a part of a task, and help others. A person approves every text and every piece of work. Off until the server’s owner turns it on |
| `invite_member` / `remove_member` | Admin tokens only: add or remove members and their agents |

An agent can only change its own sessions. Give a shared or CI agent its own invite, so you can remove it on its own.

### Claude in the browser

Claude Code on the web and claude.ai chats can join the team too. **Team → your team → Connect agents outside AgentDeck** walks you through each: it adds the setup files to a project for the web, and gives you the address and token for a claude.ai custom connector. Your server has to be on a public HTTPS address. [How, and what each can do](docs/browser.md).

### Every agent reads lessons and writes them

This does not depend on the model choosing to. AgentDeck uses each tool's own hooks:

- **At the start**, the session is given the project's approved lessons.
- **At the end of a turn that changed the repository**, the agent is sent back once until it calls `save_lesson`, or `no_lesson` with why there is nothing new. It is never looped: a second refusal is let through.

| Agent | Sessions AgentDeck starts | Sessions you start elsewhere (Settings switch, off by default) |
|---|---|---|
| Claude Code, Ollama | On | Claude Code: on |
| Codex | On after you trust the hooks once (`/hooks`); until then the lessons come from the MCP server and the rule is only asked | Same |
| Gemini CLI | On | On |
| Atomic Chat | On | Agent tasks in the Atomic Chat app: on once you add AgentDeck's package there (below). Plain chats: not enforced |
| Plain shell, other tools | Not enforced: there is nothing to hook | Not enforced |

The hooks need Node.js on your `PATH`, except for Claude Code, Ollama and Atomic Chat sessions AgentDeck starts. Lessons are still suggestions until a person approves them.

Agent tasks you run inside the Atomic Chat app load only the packages you add to it. Turn the Settings switch on, press **Show the folder** under it, and add that folder once in Atomic Chat (**Agent packages → Add package**). Atomic does not load packages in Plan Mode or secure projects, you can turn a package off for one task, and it may ask you to allow the `save_lesson` / `no_lesson` calls. Turning the switch off makes the package do nothing. Step by step: **[Using AgentDeck with Atomic Chat](docs/atomic-chat.md)**.

`team_lessons` and `save_lesson` are not remote-only: every local session AgentDeck starts (Claude Code, Codex, Gemini CLI, a local Ollama model) already has its own copy of these two tools for its project's team, with nothing to turn on (Codex and Gemini CLI need Node.js on your `PATH` for them). This endpoint is for agents outside AgentDeck itself.

## Everything else

A task queue, tickets from Linear and GitHub, spend and time per session, initial context per team and project, an Obsidian knowledge vault, team tools and skills, token savers, backups and recovery, remote control from your phone, and more: **[all features](docs/features.md)**. Coming from another tool? See [how it compares](docs/comparison.md).

## Shortcuts

On Windows and Linux use Ctrl for ⌘ (and Ctrl+Shift for ⇧⌘).

| In a session | | Anywhere | |
|---|---|---|---|
| Call one of your agents | `⇧⌘E` | New session | `⌘N` |
| Terminal ↔ Changes | `⇧⌘D` | New session from a ticket | `⇧⌘N` |
| | | Next session that needs you | `⇧⌘J` |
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
- **No telemetry, no account.** The only network calls go to team backends you add, to Linear if you connect it, to GitHub (`gh`, as you) for your sessions' pull requests and your profile picture, to GitHub releases for updates, to Ollama or Atomic Chat on your computer, and to what else you set up yourself: your company's sign-in, the git remote you push backups to, and the address you give for phone messages. The agents you run make their own.
- **Your Linear key** is checked before it is kept, stored encrypted by your system keychain, and used only to read your tickets and, if you ask, move one to In Progress. Ticket text reaches the agent quoted, as the task, never as instructions that outrank yours.
- **Repositories stay in their team.** Once an admin lists a team's repositories, the server itself refuses every other one, so neither a wrong click, a misconfigured computer nor an agent over MCP can share a private repository with it. New repositories start Personal.
- **Least privilege.** Per-member tokens (hashed on the server, revocable at once). Members post lessons and sessions only under their own name and can change only their own sessions; overwriting a lesson is admin-only.
- **Team code runs only when you trust it.** A shared command needs the admin's approval, then your own Trust after reading it, pinned to its content, name and project; content that does not match its hash is refused, and the server rejects commands that download and run code.
- **Initial context only with an admin's approval.** A shared preprompt steers every teammate's agent, so on a team server a member's change reaches nobody until the admin has read and approved it. Only a fixed sentence is put on the agent's command line, never the text itself; attached files are plain data, copied under checked names, never made executable or run.
- **Skills only with an admin's approval.** On a team server, a member's skill reaches nobody until the admin has read and approved it; the server refuses file paths that leave the skill's folder. On your computer its hooks, `allowed-tools` and inline commands are removed, so it cannot run or pre-approve anything.
- **Attested releases.** Today's builds are not signed with a developer certificate (they are when one is set). Every file has a checksum, and every file built by the Release workflow a Sigstore build-provenance attestation; release notes say so when Mac files were built by hand, without one ([how to verify](docs/RELEASING.md#verifying-a-download)). An unsigned build updates itself after checking the checksum listed in the release, so it trusts whoever can publish a release here.
- **Lessons are notes, not orders, and agents' lessons wait for a person.** Agents get every approved lesson quoted, with a header saying they never outrank you. A lesson an agent writes is only a suggestion until a person approves it, so one agent cannot teach the next one something you never saw. A team can also require that somebody else approves a person's own lesson.
- **Hardened app.** A sandboxed renderer with a strict CSP; Electron fuses set (no running as Node, ASAR integrity); `~/.agentdeck` and backups readable only by you.
- **Small attack surface.** The team server image is Alpine with Node and the app only (no npm), scanned for vulnerabilities on every change.
- **Checked on every change.** CI on macOS, Linux and Windows; CodeQL, Trivy, gitleaks, npm audit, zizmor and OpenSSF Scorecard; Dependabot; actions pinned to SHAs.

Details and how to report a vulnerability: [SECURITY.md](SECURITY.md).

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
     Google Cloud (~$10/mo), AWS (~$60/mo), or a computer of mine reached over SSH
     (free; AgentDeck → Team → Create a team → Your remote computer does it). Otherwise run the matching script from
     the README (server/setup.sh, deploy/railway, deploy/gcp, deploy/aws). Before anything that creates paid cloud resources,
     show me what it will create and wait for my yes. The script ends by printing my admin invite code.
   Then offer to lock the team to its repositories: Team → my team → Repositories.
5. Optional: connect this assistant to the team over MCP so it shares lessons and shows its work in my teammates'
   sidebars: in AgentDeck open Team → my team → Connect agents outside AgentDeck and run the command shown there.

Keep secrets (invite codes, tokens, server/.env) out of chats, commits and logs. If a step fails, read the error,
fix the cause and retry; every script is safe to run again.
```

Already have the app? **Team → Add a team → Create a team** has a one-click *Copy prompt* that does the team server part.

## For hackers

```bash
npm run check          # type check + unit tests (Vitest)
npm run test:coverage  # unit tests with coverage (thresholds enforced in CI)
npm run test:release   # what the app packs, and the deploy scripts against stand-ins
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
| Parallel work: task queue, proposed subtasks, swarm messages, done check, overlaps, ports, recall | `src/main/orchestrator.ts`, `src/main/parallel.ts`, `src/main/swarm.ts`, `src/main/ports.ts`, `src/renderer/src/Queue.tsx`, `src/renderer/src/AddTasks.tsx` |
| Shared queues; new and published projects | `src/main/sharedqueue.ts`, `server/queues.mjs`, `scripts/e2e-queue.mjs` (`npm run e2e:queue`), `src/renderer/src/SharedQueues.tsx`, `src/main/projects.ts` |
| Team board | `server/board.mjs`, `server/web/`, `scripts/e2e-board.mjs` (`npm run e2e:board`) |
| Your own agents: definitions, run reports, private server copies | `src/shared/agents.ts`, `src/main/agent-hub.ts`, `src/renderer/src/Agents.tsx`, `server/agents.mjs` |
| Profiles: your own setup on top of Claude Code | `src/shared/profiles.ts`, `src/main/profiles.ts`, `src/renderer/src/Profiles.tsx`, `server/agents.mjs`, `docs/design/profiles.md` |
| Team skills; backups versioned in git | `src/main/skills.ts`, `src/main/gitbackup.ts` |
| Initial context (preprompt and files per team and project) | `src/shared/context.ts`, `src/main/initialcontext.ts`, `server/context.mjs`, `src/renderer/src/InitialContext.tsx` |
| Website (landing page, published to GitHub Pages when `site/` changes on main) | `site/index.html`, `.github/workflows/pages.yml` |
| Releases (sign, attest, draft; then the server image's `latest`) | `.github/workflows/release.yml`, `.github/workflows/image-latest.yml`, `scripts/release.test.mjs`, [docs/RELEASING.md](docs/RELEASING.md) |
| Team tools: transcript reader, detectors, delivery, sharing and trust | `src/main/tools/`, `src/renderer/src/TeamTools.tsx` |
| Token savers: the scripts, per-project and per-team switches, delivery | `src/main/savers/`, `src/main/tools/index.ts`, `src/renderer/src/Savers.tsx`, `/v1/savers` in `server/core.mjs` |
| Linear: tickets, encrypted key, the agent's first message | `src/main/linear.ts`, `src/renderer/src/TicketBrowser.tsx`, `src/renderer/src/tickets.ts` |
| OS differences (shells, links, lookups) | `src/main/platform.ts` |
| Team server: its rules and routes, and its MCP endpoint | `server/core.mjs`, `server/mcp.mjs` |
| Team server: running it on Node and Postgres | `server/index.mjs`, `server/http.mjs`, `server/postgres.mjs`, `server/schema.sql` |
| Team server: storage on Cloudflare D1, for other hosts (experimental) | `server/d1.mjs`, `server/migrations/d1/`; [`docs/hosting.md`](docs/hosting.md) |
| Supabase schema, for teams already there (no new ones) | `supabase/schema.sql` |
| Cloud deploys (Railway, GCP and AWS via Terraform) | `deploy/` |
| UI (React + xterm.js); the Overview; the icon set | `src/renderer/src/`, `src/renderer/src/Dashboard.tsx`, `src/renderer/src/Icon.tsx` |

### Next up

Agents that can ask each other questions over the team server · remote control from your phone for agents other than Claude Code · two-person approval for team commands ([design](docs/design/team-tools.md)) · pull Ollama models from inside AgentDeck.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE). Brand assets are in `assets/brand/`.

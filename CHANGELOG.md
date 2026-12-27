# Changelog

## Unreleased

- **Chat view (trial):** a Claude Code session has a **Chat | Terminal** switch at the top. In Chat, AgentDeck runs
  your `claude` in its streaming JSON mode: replies appear as they are written, permissions and questions are buttons,
  and Stop interrupts. Switching restarts the agent and resumes the conversation.

## 0.14.0

- **Updates has its own entry** in the Settings side menu, instead of sitting at the bottom of General.
  Copy diagnostics moved with it.
- **Fix:** a proposed or failed task also showed as an empty batch in the queue.
- **Fix:** the lessons switch for outside agents replaced a linked settings file and could make a private one readable
  by others. A very large change also skipped the lesson rule.
- **Fix:** an agent that split a queued task was marked done while its workers were still running, resuming a swarm left
  queued workers paused, and Clear finished could drop the reports its lead was still to read.
- **Manage queued work by batch:** tasks added together are one card in the queue, like a swarm, with its own pause/resume
  and delete. Proposals are approved with ✓ or declined with ✕.
- **Fix:** a very long repository address or team tool could keep the team server from answering anyone for seconds or
  minutes. Update the team server.
- **Run the team server inside your own service:** its rules no longer depend on Node's HTTP server or on Postgres, so a
  web service can host them under its own address, sign people in its own way, and keep the data in Cloudflare D1 (experimental).
  It can also choose to list only sessions on a ticket, without their titles and branch names.
  [docs/hosting.md](docs/hosting.md) says how. Docker, Railway, Google Cloud, AWS and Supabase teams work as before, with
  nothing to change.
- **Teams whose host decides who is in them** show their members without Invite, Make admin and Remove.
- **Fix:** a pull request that had not changed was added to a ticket's history again whenever its session reported
  something else, such as new token counts. Update the team server to stop it.
- A time sent to the team server must be a date. Words Postgres happened to read as one, such as `yesterday`, are refused.
- **Lessons in Atomic Chat's own agent tasks:** with the Settings switch on, add AgentDeck's package to Atomic Chat once, and
  the agent tasks you run there get the lessons and are sent back once until they save one or say there is none.
- **Every agent is held to the lessons:** through each tool's own hooks, a session starts with the project's approved
  lessons, and one that changed the repository is sent back once until it saves a lesson or says there is none
  (`save_lesson` / the new `no_lesson`). Claude Code, Ollama, Codex, Gemini CLI and Atomic Chat. A Settings switch does the same for
  agents you start outside AgentDeck.
- **Atomic Chat as an agent:** a session, a queued task or the supervisor runs Atomic Chat's own coding agent (inside
  the app) on a model you downloaded there, with lessons and knowledge tools, metrics, search and handoff. Nothing to
  set up: its Local API Server is used when on, and otherwise AgentDeck starts Atomic's engine on the model and stops
  it afterwards.
  Update the team server (or run `supabase/schema.sql` again) to list these sessions as Atomic Chat.
- **Fix:** team servers refused Ollama sessions, so teammates did not see them.
- **Atomic Chat conversations:** conversations from the app show in Overview, go under a project (from the folder they worked in, or
  your choice), appear on the board while live, and count in Build from past work. Telling your team is off by default.
- **Easier-to-read tickets:** the description in Tickets is formatted (headings, lists, checkboxes, tables, code, links)
  in a wider pane, with the title and **Start session** always in view. The status is a colored pill, and the other
  details have icons.
- **Task queue in the sidebar:** one bar showing what is running, next and waiting for you; it opens the queue in a panel
  above it, so the session list keeps the sidebar. In the panel, what needs you comes first, each swarm is one line with its
  progress until you open it, and long and finished lists stay folded.
- **Swarm, first step:** when you approve an agent's subtasks, it and they can message each other (on this computer),
  and they are told of new messages when idle. A subtask is done only once its work is committed, and the proposer is
  asked to merge the branches. It pauses and asks you at a time or token limit (Settings → General). Open a swarm from the Task queue to read its messages, write to it, pause or stop it.

## 0.13.1

- **More reasons a session is blocked:** an agent connected over MCP can also say `access` (a login, permission or
  secret is missing), `checks` (tests or CI are failing) or `dependency` (waiting for other work). Update the team
  server to keep them; an older server drops them.

## 0.13.0

- **Why a session is waiting:** remote agents and sessions listed by the hook reporter can say `approval`, `question`
  or `error`. It shows on teammates' sessions and the board, and as `reason` in the event feed.
- **Which model:** live sessions show the model they use, to teammates and on the board, and the event feed carries it
  as `model`, including a switch part way. AgentDeck now shares this with your team for your running sessions.
- Update the team server, and copy the new `server/reporter.mjs` and its hooks (docs/events.md). Supabase teams: run
  `supabase/schema.sql` again to share the model; until then everything else is shared as before.

## 0.12.0

- **Richer lessons:** a title, where it was learned, the commit and day it was true, more repositories, and topics that
  keep it to matching work. Edit them on the Review screen, on a waiting or an approved lesson.
- **Lessons arrive with the ticket:** the hook reporter and the MCP `start_session` tool give a session the approved
  lessons that fit its ticket, quoted as notes.
- **Was it any use?** Agents mark a lesson helped, not needed or wrong; wrong ones show on the Review screen. The event
  feed reports what was given and marked, by id, without naming who marked it.
- **A second person:** the team's creator can require that somebody else approves a person's own lesson.
- A feed token can read approved lessons.
- **Update the team server** for all of the above. Supabase teams: run `supabase/schema.sql` again to keep lesson details.

## 0.11.0

**Update the team server** to get the security fixes and the new server features.

### Security

- A read-only board sign-in (and its one-time link code) could write through the server's `/mcp` endpoint. `/mcp` now
  refuses every read-only sign-in.
- A git remote with `@` inside its password no longer leaves part of the password in the repository's name.
- Restoring a version with an unknown kind answers 400 instead of 500.

### Added

- **A read-only token** for tools that follow the work: `POST /v1/feed-token` (admins) reads claims and events, nothing
  else.
- The event feed also returns `latest`, so a reader can tell that the database was restored or replaced.
- **The hook reporter can report only the sessions you choose:** with `AGENTDECK_ONLY_PICKED=1` it says nothing unless
  `AGENTDECK_TICKET` is set. Sessions with a named ticket now have ids starting `picked-`.
- **Pick a ticket from the conversation:** with the hook reporter, type `agentdeck pick ENG-12` (`agentdeck drop` to
  take it back). The line is read on your computer; your message is never sent.
- **Token counts from outside the app:** `AGENTDECK_TOKENS=1` shares a named session's counts per model, under the same
  rules as the app's (you see yours; others only grouped totals). Off by default. An agent token may now report them.

## 0.10.1

- **Team server image:** a health check, so Docker shows whether the server answers.
- **AWS deploy:** the load balancer drops invalid headers and only sends traffic to the server, inside your network.
- **Google Cloud deploy:** the database logs connections, lock waits, checkpoints and temporary files. Re-running the
  deploy script applies both.

## 0.10.0

### Team board

**Update the team server** to get it.

- **A board in your browser**, served by your own team server: who is on which ticket, its pull request and checks, and
  each ticket's history. Open it from **Team → Open team board**, or at `<server>/board`. It looks like the app: light
  and dark, search, filters, and a layout that fits a phone.
- **Token counts are each person's choice** (off by default). You see yours per ticket; others see totals only for 5 or
  more tickets from 3 or more people.
- The event feed gains a `pr.updated` event.
- Not on Supabase teams.

## 0.9.1

- **The first-run check says when Claude Code or Codex is installed but not signed in**, with the command that signs in
  ([#63](https://github.com/AmitNakash95/agentdeck/issues/63)). Gemini CLI has no command that tells.
- **A Copy button** next to each fix command there ([#62](https://github.com/AmitNakash95/agentdeck/issues/62)).
- **Changes tab:** Select all / none, and Expand all / Collapse all
  ([#61](https://github.com/AmitNakash95/agentdeck/issues/61)).

## 0.9.0

### Profiles

**Update the team server** if you want private copies of them there.

- **Tools → Profiles:** your own named setup on top of Claude Code (and Ollama): instructions, model, your agents, MCP
  servers, skills, token savers, permissions, hooks, and the check and setup commands. Pick one in New session.
- It adds to your normal setup and writes nothing into the repository.
- Part of backup export and import, with an optional private copy on a team server. Every command a copy would run is
  shown before you restore it.
- Queued tasks take a profile too.

### Review with another model

- Where you choose a supervising agent or a reviewer, AgentDeck now recommends a different model than the one that did the
  work. It is a suggestion only.

## 0.8.1

### A shorter session header

- **The header shows Terminal / Changes, Agent and More.** Resume appears when a session is stopped and **Remote on** while
  remote control is on. Restart, Open folder, Save learning and Archive are under **More**, on the sidebar's right-click and
  in the **Session** menu.
- **A shortcut for every session action** (Ctrl for ⌘ on Windows and Linux): `⇧⌘E` call an agent, `⇧⌘D` terminal or
  changes, `⇧⌘↩` restart or resume, `⌘.` stop, `⇧⌘H` hand off, `⇧⌘M` remote control, `⇧⌘P` pull request, `⇧⌘⌫` archive.

### Documentation

- README, security notes, comparison, test figures, website and screenshots match the current app.
- The README is rewritten for newcomers; the full feature list is in [docs/features.md](docs/features.md).
- The website now shows the app itself, gives your own agents and team work their own places, has section links and takes
  less scrolling.

## 0.8.0

### Your own agents

**Update the team server** if you want private copies of them there.

- **Tools → Agents:** make reusable reviewers and helpers with a checklist, instructions, a model, the tools they may use
  and a scope. **Draft with AI** writes one from your description; nothing is saved without your click.
- **Call one in a session** from the Agent button, the session menu or New session. Claude Code, Gemini CLI and Codex get
  it as their own kind of subagent, kept out of git, without overwriting anything you or the repository have.
- **Every run reports each checklist item** as passed, failed or not checked, with evidence. A skipped item or a missing
  report is never shown as complete. Codex and Gemini reports are passed on by the session's agent, and the app says so.
- **Kept on your computer;** per agent, off by default, also on a team server where only you can read it. Not on
  Supabase teams. Included in backup export and import.

### Security

Found by attacking 0.7.0 twice; fixes come with regression tests. **Update the app and the team server.** On Supabase,
also run `supabase/schema.sql` again: until then the project key can rewrite who wrote a lesson.

- **A team server could write any file on a member's computer** through the name of an initial context file or a team tool.
  Both are now checked by the app itself, not only by the server.
- **One request without a token stopped the team server**, and so did a database restart. Bad values now get a 400 instead
  of a 500.
- **Shared plans ran text you had not approved:** a task the server said you had claimed, free tasks changed while you were
  reading them, and the plan's name.
- **A repository could redirect what AgentDeck writes** with a committed link (the session, board and report files,
  `.gemini/settings.json`, `.worktreeinclude` copies).
- **Windows: ticket or task text could run PowerShell commands** through curly quotes. Quoting is also right in fish.
- **Team skills can no longer act by themselves.** Their hooks, `allowed-tools` and inline commands are removed on your
  computer, so the agent asks you as usual.
- **Trusting a team command now covers its name and project too.** Commands you trusted before ask once more.
- Also: names and titles from teammates stay on one line; two approvals at once no longer leave two approved versions; a
  queued task cannot pass a command-line flag as its model; joining with an invite keeps its SSH tunnel; developer switches
  are ignored by the packaged app; importing skills reads only the backup file you picked.
- **One member can no longer take the team server down or crowd others out:** an oversized answer fails instead of
  crashing it, and each member has a limit of 200 listed sessions and ticket claims, 50 proposals awaiting review and 50
  shared queues.
- **A release publishes no server image unless its build and tests pass.** Deploying the same commit to AWS again works.

### Added

- **Recovery.** A damaged settings, sessions, queue or team file is replaced by its last good copy, and AgentDeck tells
  you. Settings → Backup & recovery brings back lost sessions and restores uncommitted files and commits that Archive
  removed.
- **Team server backup and restore** (`server/backup.sh`, `server/restore.sh`).

### Fixed

- **Work could be lost or counted as done when it was not.** Archiving now says what uncommitted files and commits would
  go, never deletes a branch that existed before the session, and leaves a locked worktree alone. A task whose session you
  stopped, or that was running when AgentDeck closed, is no longer marked done.
- **Damaged files are no longer written over.** An unreadable settings, sessions, queue or team file is set aside as
  `.unreadable-<time>`, and one cut-off line no longer hides a project's other Personal lessons.
- **Git backups** retry a commit or push that failed, do not push a repository's unrelated commits, and wait when GitHub
  cannot say whether the repository is private.
- **The notes vault** no longer writes over your own file with the same name as an index, or edits lines in a note's body;
  a linked inbox is ignored; a note goes only to the team it names.
- Sessions from a detached HEAD show their changes; opening a session from a notification works after closing a split;
  a stopped session shows one screen, not two; a repository with no commits or a non-git folder says so; dialogs keep what
  you typed when you click outside; Escape closes New session, and only the project name row inside Add tasks.

### Menus and keyboard

- **A Session menu in the menu bar** with the actions for the session on screen, plus Next and Previous Session. The same
  actions, in the same order, are in the sidebar's right-click menu and behind a new **More** button in the session header.
- **New menu items and shortcuts:** Add Tasks to the Queue (⇧⌘A), Your Teams, Sessions (⇧⌘S), Tools (⇧⌘T), Search
  Sessions (⌘K), Notifications (⇧⌘B), Check for Updates, Copy Diagnostics, Open Log Folder. Ctrl on Windows and Linux.
- **In the sidebar:** Shift+F10 opens a session's menu, F2 renames it, the arrow keys move between sessions. Arrow keys
  also move across tabs and segmented controls.
- **The tray menu** lists working sessions too, under their own heading, and says when there are more.
- Split view can be closed from the menu, and is no longer offered for the session already on screen.

### Usability fixes

- **Dialogs and popovers take the keyboard.** Typing no longer goes on to the agent's terminal behind a dialog, Escape
  closes the top one (the team dialog and notifications included), Tab stays inside, and focus returns where it was. The
  menu bar no longer stacks a second dialog on an open one.
- **The Overview no longer covers the session's buttons** in windows 1280 px wide or less.
- **Tools → Team tools and Skills** explain themselves and offer to add a team, instead of showing a blank page.
- Deleting a shared plan, and removing a tool you use, ask first.
- Recovery is in **Settings → Backup & recovery**. Finished queue tasks can be cleared in one click.

## 0.7.0

### Security

- **Remote agents get their own token.** The MCP connection command used to carry your own token, with which an agent
  could save a lesson without review. It now carries one that can only suggest. Update the team server, then run the command
  again on each connected agent. An agent connected with an older command holds that member's token: remove and re-invite
  the member.
- **Wrong tokens no longer lock out valid ones.** After repeated failed sign-ins from one address, only wrong tokens are
  refused.

### Added and changed

- **Icons** on every tab, panel heading and menu item, including the application, tray and session menus. Tools are a
  hammer with sparkles, lessons a light bulb, and every warning and error message starts with a warning sign.
- **Who has which ticket.** Starting a session from a ticket claims it, and teammates see **… is on it** in Tickets before they start. Claims lapse after a day without a live session, and are released when the session is archived or hidden; an admin (on Supabase, any member) can release one from Tickets. Works on team servers and Supabase.
- **Hide a session from teammates** (New session → More options, or the session's menu) and keep getting team lessons.
- **Agents outside AgentDeck** can report themselves: a hook script for Claude Code and Codex (`server/reporter.mjs`).
- **Work history for other tools.** The team server keeps who started, waited, finished and claimed what, readable at `GET /v1/events` or sent to a webhook. No titles, branches, prompts or code. See [docs/events.md](docs/events.md).
- **Old versions are kept** when a new version of a team skill, tool or initial context is approved, and the admin can read and restore them under the team's **Previous versions**.
- The team screen says when a team server is older than the app.
- **Tokens per model** are counted when a session changes model; hover the token count.
- **Update your team server** (re-run its setup or deploy script) for claims, history, the reporter and kept versions. Supabase teams: run `supabase/schema.sql` again for claims and history.
- **Queued tasks no longer share their text.** A queued task's title is the first line of its prompt, and teammates saw it. They now see **Queued task** and a short id, and the branch is `agent/task-<id>`; you still see the full title. Tasks from tickets keep the ticket's title. Branches already made keep their names; rename a session to share a name of your own.

## 0.6.1

- **Tickets**: when Linear is not connected, the screen says so and has a **Connect Linear** button that opens Settings → Connections.
- The Tickets refresh button is a square button again instead of a squashed pill, and is disabled while tickets load.
- **No more limit on suggested lessons**: the 5 per session and 20 per day are gone. A suggestion is dropped only when it says nothing a saved, waiting or rejected lesson does not.
- **Lesson review** shows every project of every team, with or without a session on it, and points at lessons that look similar.
- A lesson queued while the queue uploads is no longer lost, and the team screen says why lessons are waiting.
- The waiting count sits inside its tab, and in a narrow window the Overview has the app's backdrop instead of black.
- A team server keeps the old limit until it is updated (re-run its setup or deploy script).

## 0.6.0

- **Notifications bell**: everything that wants you (a waiting agent, an invitation, a pull request, a lesson to review) in one panel, with a button to deal with each, whether or not a desktop notification was shown.
- A session that is not running says so on its terminal, with a Resume button.
- **New session** and **Add tasks** are laid out as Where, What and Who, with rarely used settings folded away; New session switches to several tasks or a ticket.
- The macOS build of a release runs on an Intel runner, and a build that gets no runner no longer blocks the release.

## 0.5.0

- **Several tickets at once**: tick tickets in the Tickets browser (or ⌘/Ctrl-click) and queue them. Give each its own session, one after another or in parallel, or one session that works through them in an order you set and closes them all in one pull request.
- **GitHub** has its own section in Settings → Connections: who you are signed in as, and how to sign in.

## 0.4.0

- **Tickets**: one browser for your Linear tickets and GitHub issues. Show yours, the unassigned or everyone’s; filter by status, project or repository, team, priority and label; search, sort and group; read a ticket and start a session on it. The chosen project follows the ticket, and a ticket that already has a session opens it. **⇧⌘N** (Ctrl+Shift+N) opens it.
- **Build from past work** (Settings → Knowledge vault): Claude reads the conversations your agents already had on your projects and drafts notes a person can use without AI (decisions, gotchas, fixes, how-tos). You see how much it will read first, and choose which drafts are saved.

## 0.3.0

- **Clone…** next to Browse and New picks one of your GitHub repositories (or any owner/name) and clones it. It uses your GitHub CLI sign-in; your GitHub name and avatar show in the sidebar, and your name is offered when you join a team.
- A desktop notification tells you when a teammate invites you to a work plan, or changes one you approved; clicking it opens the plan. It follows the **Team activity and invitations** notification setting.
- The site, README and welcome screen lead with what AgentDeck is for: teams where everyone has their own agents.
- A plan from the team's creator shows their name instead of "Team creator" (update your team server).

## 0.2.0

- **Add tasks** is its own dialog with Cancel, a model choice, and a **Run in parallel** tick that reveals how many at once.
- Pick any project (Browse), create a new git project, and publish it to GitHub or another host, from Add tasks and New session.
- Work plans on team servers: pick teammates, drag tasks between people (Claude can suggest), each approves their own before they run; an optional supervising agent reviews each finished task and sums up the plan, agents can claim free tasks without collisions, read a live board of who is doing what, and pass reports to each other when both sides allow it. Update your team server to use them.
- New session has an optional Queue work section, the sidebar can be resized, and the task queue menu matches the rest of the app.
- The welcome screen no longer cuts off the glow around the icon.

## 0.1.0

First public release.

**Sessions**
- Claude Code, Codex, Gemini CLI, local Ollama models or a shell, each in its own git worktree and branch, in real terminals.
- Status at a glance (working, needs you, done), desktop notifications, spawned agents and session metrics.
- New worktrees get the ignored files listed in `.worktreeinclude`, and your own setup command runs before the agent.
- Start from a branch, a pull request or a Linear ticket; follow each pull request's checks and reviews; hand a long conversation off to a fresh one.
- Remote control for Claude Code sessions, per session or for every new one.
- Changes tab with a diff per file and commits of just the files you choose.
- Overview as a side panel, full window or its own window for a second screen; search; split view.

**Parallel work**
- A task queue with a limit on how many run at once and an optional token limit; agents can propose subtasks that run when you approve them.
- A per-repository "done means" check whose failures go back to the agent.
- A warning icon, with details, when two sessions change the same file or a check fails; ports and names of its own for each session, and agent tools to see other work and recall earlier findings.

**Team memory**
- Lessons saved once reach every later session. What an agent suggests waits in Tools → Lesson review for a person's approval, with a decision history.
- Teams on your own hardware, a cloud of yours or Supabase: live sessions, lessons, shared tools, skills and initial context, repositories locked to teams, and an MCP endpoint for cloud and CI agents.
- Optional knowledge vault (Obsidian or any folder), and tool ideas from work your agents keep repeating.

**The app**
- macOS (Apple Silicon and Intel), Windows and Linux. No account, no telemetry.
- First-run check of the tools you need, window size remembered, several styles and accessibility settings, lesson backups.
- Errors are logged and a window error offers Reload. New versions are announced; **Update and restart** downloads the right file for your system, installs it and reopens (a .deb opens in your system's installer).

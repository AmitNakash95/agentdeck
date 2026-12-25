# AgentDeck compared with other ways of working with coding agents

Short version: **most of these are not rivals, they sit at different layers.** A methodology tells an agent *what to build and how*.
A runner gives each agent *somewhere to work*. AgentDeck is the layer in between and around: it runs your agent sessions side by
side, tells you which one needs you, and keeps what they learn for the next session and for your team. Use it with a methodology.

Competing projects change quickly. This page describes them as their own documentation and independent write-ups did when it was
written; check their sites before you decide, and [tell us](https://github.com/AmitNakash95/agentdeck/issues) if something here is out of date.

## At a glance

| | Methodology / spec framework (for example [Agent OS](https://github.com/buildermethods/agent-os), Spec Kit, BMAD) | Parallel-agent app (for example Conductor, Crystal/Nimbalyst, Claude Squad, Vibe Kanban) | One terminal per agent, by hand | **AgentDeck** |
|---|---|---|---|---|
| What it is | Markdown standards, specs and slash commands your agent follows | An app or TUI that runs several agents in git worktrees | `git worktree add`, tmux, tabs | An app that runs the sessions **and** keeps what they learn |
| Runs the agents | No (the agent does) | Yes | Yes, by you | Yes |
| Own branch per session | No | Yes | If you set it up | Yes, automatic |
| Tells you who needs you | No | Varies | No | Yes: working, needs you, done, with desktop notifications and a notifications list |
| Remembers across sessions | Through the files in your repo | Mostly per session | No | **Shared lessons and a knowledge vault** that every new session reads |
| Shares with a team | Through git | Mostly single-user | No | **Teams**: live sessions, lessons, tools and skills, self-hosted or on your cloud |
| Cloud and CI agents | No | Mostly no | No | Yes, over MCP they register sessions and read and save lessons |
| Agents | Claude Code first, files other tools can read | Varies by tool | Any | Claude Code, Codex, Gemini CLI, local Ollama models, any shell |
| Platforms | Any (it is files) | Varies (Conductor is Mac only; Claude Squad needs tmux, so WSL on Windows) | Any | macOS, Linux, Windows |
| Cost and licence | Open source | Varies (free to paid) | Free | Free, MIT licence, no account, no telemetry |

## Against a spec or standards framework such as Agent OS

Agent OS (from Builder Methods) puts your coding standards and specs into markdown files and injects them into the agent's context,
mainly through Claude Code slash commands, so the agent builds the way you would. That solves *"how should the agent build it?"*

It does not solve *"how do I run five of them at once, know which is stuck, and stop re-learning the same lesson?"* That is AgentDeck.

- **They combine.** Keep your standards in Agent OS; AgentDeck's **initial context** (a standing preprompt per team and per project)
  and the **knowledge vault** can carry them into every new session of every supported agent, not just Claude Code.
- **Lessons are learned, not written up front.** Standards are what you decided before. Lessons are what an agent found out
  while working ("the tests hang unless the database container is up"). AgentDeck saves them once and hands them to every future session.
- **Parallel and visible.** Each session runs on its own branch in its own worktree, and the sidebar shows which one waits for you.
- **Works for a team.** One person's fix reaches everyone's next session without a meeting.

Choose a framework alone if you work in a single agent session at a time and want structure for specs. Add AgentDeck when you run
several sessions, or more than one person does.

## Against a parallel-agent app

Emdash (open source, macOS, Windows and Linux), Conductor, Crystal (now Nimbalyst), Claude Squad and Vibe Kanban also run several agents in separate git worktrees, with
different trade-offs in platform, supported agents and price. Where AgentDeck is different:

- **Memory and teams are the point**, not an extra: your own review agents with a checklist report, lessons, a notes vault, shared tools and skills, live team presence, remote agents over MCP.
- **Your data stays yours**: no account, no telemetry; team storage is a server you run (this computer, a remote machine over SSH,
  Railway, Google Cloud, AWS) or Supabase, and the code never leaves git.
- **Every major platform and several agents**, including local models, in one app.
- **Open and checkable**: MIT licensed, with signed release checksums, build provenance and a published test and security process
  ([how to verify a download](RELEASING.md#verifying-a-download), [how it is tested](testing-and-fresh-install.md)).

If you only ever run one kind of agent on one Mac and want the simplest runner, a single-purpose app may be enough.

## Against Claude Code's own desktop app

Claude Code itself runs [agents and sessions in parallel](https://code.claude.com/docs/en/agents), with worktrees. If Claude is the only agent you use and you work alone, it may be all you need. AgentDeck adds: Codex, Gemini CLI and local models beside Claude Code; lessons a person approves that every one of those agents reads; and a team server you run, where teammates and CI agents see each other's work.

## Against doing it by hand

Terminals, tmux and `git worktree` work, and AgentDeck uses git worktrees underneath, so nothing is hidden. What you get for free:
the worktree and branch made and cleaned up for you, a status for every session, a Changes tab and one-click commit, each session's
pull request and CI state, and the lessons that normally vanish when a chat ends.

## When AgentDeck is not the right tool

- You use one agent in one session and are happy with that.
- You need a fully hosted service with accounts and billing handled for you (AgentDeck is local-first; the team server is yours to run).
- You want the agent to plan and decide for you. AgentDeck does not replace a methodology, it runs the agents your methodology drives.

## Sources

- Agent OS: [project](https://github.com/buildermethods/agent-os), [Builder Methods](https://buildermethods.com/agent-os).
- Emdash: [What is Emdash](https://emdash.com/blog/what-is-emdash). Claude Code: [running agents in parallel](https://code.claude.com/docs/en/agents).
- Parallel-agent tools, as described by independent write-ups: [Conductor vs Crystal](https://superset.sh/compare/conductor-vs-crystal), [git worktree tools compared](https://nimbalyst.com/blog/best-git-worktree-tools-ai-coding-2026/), [open-source agent orchestrators](https://www.augmentcode.com/tools/open-source-agent-orchestrators).

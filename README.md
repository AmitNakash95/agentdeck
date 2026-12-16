# AgentDeck

A free, local-first desktop app for running many coding-agent sessions side by side: Claude Code, Codex, Gemini CLI, or a plain shell. Each session works in its own git worktree and branch, so agents never overwrite each other.

Inspired by the idea of an "agentic development environment". Everything stays on your machine: no account, no telemetry, and your code is never uploaded by this app (the agents themselves talk to their own providers, as they do in a terminal).

## What it does

- **Sessions in worktrees.** "New session" picks a repo, a base branch, an agent and a task name, then creates `agent/<task>-<id>` in `~/.agentdeck/worktrees/<repo>/…` and starts the agent there in a real terminal.
- **Status at a glance.** Green: producing output. Amber: quiet, probably waiting for you (a desktop notification fires if the app is in the background). Grey: exited. The sidebar badge counts sessions waiting on you.
- **Review and commit.** The Changes tab shows everything the session changed since it branched (commits, edits, new files), and commits all of it in one click.
- **Shared learnings.** "Save learning" appends a note to `~/.agentdeck/context/<repo>/LEARNINGS.md`. Every session sees that folder as `.agentdeck/` in its worktree (kept out of git), and Claude Code is told to read it first.
- **Resume.** After a restart of the app, "Resume" relaunches the agent in the same worktree (`claude --continue`, `codex resume --last`).
- **Archive.** Removes the worktree and, if you choose, deletes the branch.
- Shortcuts: `⌘N` new session, `⌘1`…`⌘9` switch session.

## Requirements

- macOS (Linux and Windows should mostly work but are untested), Node 22+, git, Xcode Command Line Tools (to build `node-pty`).
- The agent CLIs you want to use, installed and signed in: `claude`, `codex`, `gemini`. Sessions start in a login shell, so they get your normal `PATH`.

## Run it

```bash
npm install      # also rebuilds node-pty for Electron
npm run dev      # hot reload
npm run smoke    # end-to-end check of the session engine (worktree, PTY, diff, commit, archive)
npm run dist     # build an unsigned AgentDeck.app into dist/
```

## How it is built

| Part | File |
|---|---|
| Electron main: window, IPC, notifications | `src/main/index.ts` |
| Sessions: worktrees, PTYs, status, resume | `src/main/sessions.ts` |
| Git helpers: worktree, diff since base, commit | `src/main/git.ts` |
| State in `~/.agentdeck/state.json` | `src/main/store.ts` |
| UI (React + xterm.js) | `src/renderer/src/` |

## Ideas for next steps

- Status from Claude Code hooks (`Notification`, `Stop`) instead of the output-quiet heuristic.
- Open a PR from a session (`gh pr create`), and merge a branch back from the UI.
- A local MCP server that serves the shared context and lets agents write learnings themselves.
- Run setup scripts per repo when a worktree is created (install deps, copy `.env`).
- Split view to watch two sessions at once.

## License

MIT

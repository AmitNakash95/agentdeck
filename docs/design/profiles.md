# Design: profiles (your own named setup on top of an agent)

Status: agreed 2026-12-25; first version built. Team tools were left out of a profile: they already reach every session of
their team. Queued tasks take one; task plans shared with teammates do not.

## Problem

Setting up a session the way one kind of work needs it (instructions, model, tools, guardrails) has to be repeated, or lives
in files of the repository that everyone shares. A **profile** saves that setup once, under a name, on top of a built-in
agent CLI: "Backend, on Claude Code".

## Decisions

- A profile **adds to** your normal setup. With no profile, everything works as before.
- **Personal only.** Claude Code first (and Ollama, which runs Claude Code).
- This computer holds the primary copy. A team server can keep a private backup, per profile, like your agents.
- Nothing is written into the repository. What a session gets is written under `~/.agentdeck/profile-runs/<session>/`.
  Your agents are the exception: as today they go into the worktree's `.claude/agents/`, kept out of git.

| Area | In the profile | How it applies |
|---|---|---|
| Instructions | instructions, model, your agents, default reviewer | `--append-system-prompt-file`, `--model`, agents as today |
| Tools | MCP servers (optionally only these), skills, token savers | `--mcp-config` (`--strict-mcp-config`), a plugin folder with `--plugin-dir` |
| Guardrails | permissions, hooks | `--settings`, merged with yours |
| | "done" check and setup command | AgentDeck runs them; the profile's replaces the repository's |

## Safety

- A profile can run commands (hooks, MCP servers, check and setup). It is yours, on your computer.
- A copy from a server or a backup file could have been changed by someone else. Before it is restored or imported,
  AgentDeck shows every command it would run.
- Profiles hold no secrets: variables are for plain values. Keys stay in your shell or the CLI's own settings.

## Checked against Claude Code 2.1.357

In print mode (`claude -p`): skills in a `--plugin-dir` folder load without a manifest, named `<folder>:<skill>`; hooks and
deny rules passed with `--settings` apply. In an interactive session the flags are accepted; skills and hooks there have
not been checked by hand.

## Later

Sharing with a team (admin approval, each person approves the exact version), other CLIs, plugging in a new CLI.

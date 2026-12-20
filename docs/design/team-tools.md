# Design: team tools (repeated agent work → shared, deterministic tools)

Status: shipped: detection, suggestions, local delivery; sharing with admin approval and per-member Trust pinned to sha256 · 2026-12-20. Next: two-person approval, rules, usage measuring

## Problem

Agents redo the same multi-step work in session after session: start the database before the tests, run the build
and read 2,000 lines of output to find one error, read the same five files to get oriented, try a command, fail,
fix the setup, run it again. Each repeat costs tokens, minutes and sometimes a mistake. A person on the team usually
knows the shortcut, but it lives in their head or a README the agent doesn't read.

AgentDeck already sees every session on the team and already shares lessons. It can notice the repeats and turn
them into something deterministic: a script, a guard, a quieter command, a line of context. Then everyone's agents
use it from that point on.

## Goals

- Find repeated or wasteful agent work from data already on the machine, without an LLM and without uploading transcripts.
- Suggest at most a few things a week per project, each with evidence ("7 sessions, about 40k tokens and 12 minutes")
  and a ready draft.
- Make accepted tools available to every agent (Claude Code, Codex, Gemini CLI, remote MCP agents) the same way.
- Share them with the team safely: nothing runs on a teammate's machine without approval and a pinned version.
- Measure whether each tool actually saves anything, and retire the ones that don't.

## Non-goals

- Uploading transcripts or prompts anywhere. Detection is local; only what a person chooses to share leaves the machine.
- Hidden LLM spending. Any model work is a normal session the user starts and can see.
- Replacing the agents' own permission systems. Team tools run with the same rights as the agent that calls them.

## 1. Signals: what AgentDeck reads

| Agent | Source | Matched to a session by |
|---|---|---|
| Claude Code | `~/.claude/projects/<cwd slug>/*.jsonl`: `tool_use` (name, input), `tool_result` (size, error), `usage` | the session's worktree path |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl`: function calls, outputs, token counts | `cwd` in the session meta |
| Gemini CLI, shell | the PTY stream only: commands typed at a prompt, exit codes where visible | the session itself |

Only sessions AgentDeck started are read. Each one becomes a list of **steps**: `{kind: bash|read|edit|search|mcp,
template, ok, outputTokens, ms}`.

**Templates** make repeats comparable. A command is normalized by replacing paths, numbers, hashes, branch names,
quoted strings and test names with typed slots. For example, `npm test -- src/search/rank.test.ts` becomes
`npm test -- <file>`, and `docker compose -p shop-17 up -d db` becomes `docker compose -p <name> up -d db`. The
slot values are kept, because a slot that never changes is a constant, and that matters when drafting a script.

## 2. Detection: deterministic patterns

Every pattern is cheap counting over steps, run in the background after a session goes idle or exits.

| Pattern | What it looks like | Suggested fix |
|---|---|---|
| **Repeated sequence** | The same 2–6 step template sequence in at least 3 sessions on a project (or 2 people) | A **command** that does the sequence |
| **Heavy output** | A command whose results average more than ~4k tokens, repeated (tests, builds, logs) | An **output rule**: condense to failures and summary, full log on disk (devkit's post-bash idea) |
| **Fix loop** | A command fails → the same setup step → the same command passes, in several sessions | A **pre-step** (run setup first) or a **lesson** |
| **Orientation reads** | The same files read in the first steps of most sessions | **Context**: add them to the project brief in `.agentdeck/` |
| **Risky command** | A destructive command that was later undone, or that the user denied | A **guard**: deny with a reason (devkit's pre-bash idea) |

Each candidate gets an **estimated saving**: occurrences × (tokens + time) avoided per occurrence, using that
project's real numbers. Only candidates above a threshold are shown, at most 2 per project per week, ranked by
saving. Dismissing one silences that template for good. This is the same restraint as notifications: few, specific
and backed by evidence.

## 3. What a team tool is

Four kinds, from least to most power. The design keeps code execution in one kind only.

| Kind | Content | Runs code? | Agents get it through |
|---|---|---|---|
| **Context** | Markdown (a project brief, the files to read first) | No | `.agentdeck/` in every worktree (already exists) |
| **Rule** | Declarative JSON: `deny` (match → reason), `condense` (match → keep failures, tail N), `before` (match → run command X first) | Only a `before` command, which is itself a command tool | The AgentDeck hook runner (below) |
| **Command** | A script (`sh`, `mjs` or `py`) with declared parameters, a description and a timeout | Yes | MCP tool `team.<name>` and `.agentdeck/bin/<name>` on `PATH` |
| **Lesson** | Text (exists today) | No | `LEARNINGS.md` (exists today) |

**One delivery path for every agent.** AgentDeck runs a small local MCP server per session (stdio, started with the
agent: `--mcp-config` for Claude Code, `config.toml` for Codex, `settings.json` for Gemini). It exposes the
project's commands as tools with typed parameters, so any agent calls `team.reset_db` the same way. The same
commands are on `PATH`, so a shell session or a human can run them too. Remote agents already connect to the team
server over MCP, and they get the same list there (read-only first, see phase 5).

**Rules** run in AgentDeck's hook runner: one small executable that Claude Code calls as a PreToolUse/PostToolUse
hook (registered in the worktree's `.claude/settings.local.json`, which git ignores) and that wraps commands for
agents without hooks. Rules are data, not code, so a shared rule can't do more than deny, shorten output or
trigger an already-approved command.

## 4. From suggestion to tool

1. **Suggestion card** in a new "Tools" panel (and one line in the Overview): what was seen, where, and the estimated
   saving, with the evidence one click away (the matching steps from each session, secrets redacted).
2. **Draft, deterministic first.** A repeated sequence becomes a script with the steps in order. Slots that varied
   become parameters; constants stay inline. Heavy output becomes a `condense` rule for that template. A fix loop
   becomes a `before` rule. No model is needed, and the draft is shown as a diff.
3. **Optional: "Have an agent polish it."** This starts an ordinary AgentDeck session on its own branch with a
   prompt: generalize the script, add `--help`, handle failure, test it against the recorded examples. Its cost
   shows like any session's, and its result comes back through the existing Changes view.
4. **Try it locally.** Accepting a tool makes it active for you only, on that project. Usage is measured from the
   first call.
5. **Share** proposes it to the team (section 5).

## 5. Sharing and trust

A shared command runs code on teammates' machines. That is a supply-chain path, so this part is strict.

- **Storage.** A new `tools` table on the team server (and the Supabase schema): `id, scope (repo or *), name, kind,
  version, content, sha256, author, created_at, status (proposed | approved | retired), approved_by`. Lessons
  stay as they are.
- **Approval.** Context and lessons apply when shared, like lessons today. Rules and commands start as `proposed`
  and become `approved` only by an admin (with an option for two approvals). The author can use their own proposal
  locally meanwhile.
- **Per-member trust for code.** An approved command is still off on each machine until that person clicks **Trust**
  after seeing the code. Trust is pinned to the `sha256`. A new version shows a diff and needs Trust again. A
  version whose content doesn't match its hash is refused.
- **Execution limits.** Commands run inside the session's worktree with the agent's own permissions, with a
  timeout, no TTY, and environment variables passed only if declared. MCP calls still go through the agent's
  permission prompt. AgentDeck never runs a team command on its own; only agents and people do.
- **Content checks** before sharing: the gitleaks rules over the draft and its evidence, size limits, no
  `curl | sh` or fetch-and-execute (the same deny list as the guard rules), and absolute paths from one machine
  flagged.
- **Kill switch.** An admin can retire a tool, and it stops on every machine at the next sync (30 s). Each member
  can turn team tools off entirely in Settings.

## 6. Measuring

- Every call to a command or rule is logged locally: tool, version, duration, exit code, and output tokens before
  and after condensing.
- **Saving** = the pattern's baseline cost on that project (measured before the tool existed) − the cost with the
  tool, summed over uses. Only counts leave the machine (uses, tokens saved, minutes saved per tool per week), so
  the team sees totals.
- The Overview gets one tile, "Saved by team tools this week: about 180k tokens · 2.5 h", which links to the Tools
  panel.
- A tool unused for 30 days, or with no measurable saving, is suggested for retirement.

## 7. Phases

| Phase | Ships | Why first |
|---|---|---|
| 1 | Transcript reader, templates, the five detectors, suggestion cards (insight only) | Shows on real data whether the suggestions are good before building delivery |
| 2 | Local commands and rules: per-session MCP server, `.agentdeck/bin`, hook runner, metrics | Value for one person, no trust problem yet |
| 3 | Team sharing: `tools` table, approval, per-member trust, kill switch, the Overview tile | The multiplier, with the safety in place |
| 4 | "Have an agent polish it", retirement suggestions, remote MCP agents can use approved commands | Polish |

Phase 1 is a contained change: a `src/main/insights/` module (reader + detectors, pure and unit-tested against
recorded transcripts) and one panel.

## Decisions

1. **Approval:** admin-only approval for shared rules and commands. A "two members approve" option can come later.
2. **Gemini CLI:** rules only for now. Its logs are too thin to detect repeats; detection reads Claude Code and Codex.
3. **Scope:** per project. Team-wide (`*`) tools are allowed, and only an admin can mark a tool team-wide.
4. **Where suggestions appear:** a Tools panel and one line in the Overview. A desktop notification exists and is off
   by default (Settings → Notifications → Tool ideas).

## What phase 1 ships

- `src/main/tools/`: the transcript reader (Claude Code, Codex), command templates (chains split, output filters
  ignored, reading-only and one-off commands left out of sequences), the five detectors and the `ToolFinder`.
- Suggestions only above a saving threshold (3k tokens or 3 minutes, guards always), at most two per project at a
  time. Archived sessions keep counting: the finder remembers the sessions it has seen.
- Accepting a suggestion is local (step 4 of section 4): a command goes to `.agentdeck/bin/<name>`, notes and the
  `condense` helper to `.agentdeck/TOOLS.md` and `bin/`, and every session on that project sees them. Claude Code is
  told to read `TOOLS.md`; `.agentdeck/bin` is on every session's `PATH`.
- Tried on 94 real Claude Code sessions: two suggestions, both real habits (`make lint` → `make test-unit`, 12 times in
  5 sessions). Restraint holds.

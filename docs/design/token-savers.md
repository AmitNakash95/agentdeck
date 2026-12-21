# Design: token savers (opt-in scripts that give agents short answers)

Status: shipped, first set of four commands in three savers · 2026-12-21. Next: more savers (see the end), measuring.

## Problem

An agent's cost is mostly what it reads. Three habits dominate and are easy to shorten without any model:

- reading a pull request through `gh pr view`, the checks page and the logs, to learn "is it green, and what is left to fix?";
- printing a whole file (or listing a whole tree) to find one function;
- pulling a whole ticket, comments and history, to learn what it asks for.

The owner's own setup uses `dk` (devkit) for this. Most people do not have it, and should not need a second tool to get the
easy half of it. AgentDeck already puts small scripts in front of every agent (team tools: `.agentdeck/bin` and `TOOLS.md`),
so the savers use that path.

## Goals

- A small first set that many people benefit from, with output cut to a few lines and a `-v` for more.
- **Opt-in.** Off until a person (per project) or a team admin (per team) switches it on. Never installed silently.
- **No telemetry and no new network calls** beyond what the person already configured (`gh`, their Linear key).
- Work for every agent the same way: Claude Code, Codex, Gemini CLI and shell sessions read `.agentdeck/TOOLS.md` and have
  `.agentdeck/bin` on `PATH`.
- Self-contained Node (CommonJS, no dependencies). `dk` is not needed and not used.

## Non-goals

- Replacing `dk`, or shortening the output of arbitrary commands (that is what `condense` and the output rules in
  [team-tools.md](team-tools.md) are for).
- Writing anything. Every saver only reads. Creating a pull request, commenting, moving a ticket stay with the agent's own tools.
- Code from a server. A team server never supplies a saver's code.

## The first set

| Saver | Commands | What it prints | Needs |
|---|---|---|---|
| GitHub pull requests | `ad-pr [N\|URL\|BRANCH] [-v]` | State, branches, size, review and merge state, check counts with the failing and pending ones named (with their links), unresolved review threads (`path:line @who: text`), the URL. About ten lines. | `gh`, signed in. Starts only `gh pr view` and one `gh api graphql` query. |
| Files and context | `ad-map [DIR] [--depth N] [--all]` | File kinds, root files that matter, package scripts, folders with counts, shallower until it fits about 60 lines. | Node. Starts `git ls-files` (or walks the folder). |
| | `ad-show FILE`, `FILE:A-B`, `FILE NAME`, `--find NAME` | Whole file if short, else an outline; a line range; one function, class or type by name; where a symbol is defined and how often it is used. | Node. Local only. |
| Linear issues | `ad-linear ENG-123 [-v]`, `ad-linear --mine` | State, priority, assignee, team, project, branch, labels, parent and sub-issues, a short description, the latest comments. | Node, `LINEAR_API_KEY`. One read-only GraphQL query to `api.linear.app`. |

Symbols are found by pattern, not by a parser, so `ad-show` is approximate across languages (TypeScript, JavaScript,
Python, Go, Rust, Java-likes). When it cannot find a name it says so and points at the outline and at line ranges, rather than guess.

Why these: they are the three biggest, most repeated reads, and they need no setup beyond what the person already has.
Ideas for later are at the end.

## How they are delivered

They reuse team tools' delivery (`ToolFinder.deliver`), so there is one way a script reaches an agent:

1. The scripts live in the app (`src/main/savers/scripts/*.cjs`, inlined at build time). The catalog groups them in savers.
2. **Per project (yours).** Tools → Token savers has a switch per saver per project (projects are the repositories you have
   sessions on). The choice is kept in `~/.agentdeck/tools.json`.
3. **Per team (admin).** On a team server the admin gets a switch per saver for the whole team. The server stores only the
   ids (`team_savers`: `GET/POST /v1/savers`, admin-only to change). The app reads them every minute and keeps the last
   it saw when the server is away.
4. For each (team, project) context folder, `deliver` writes `bin/<command>` (mode 755, from the app's own bundle) and a
   `## Token savers` section in `TOOLS.md` with one line per command saying when to use it. Switching off removes them.
   A project gets its own switches plus its team's, unless the person turned a team saver off on this computer.
5. Claude Code is told to read `TOOLS.md` (as today); Codex and Gemini find it in `.agentdeck/`.

## Trust

Team tools need per-member Trust pinned to a sha256 because their code comes from a teammate through a server. Savers differ
in the one way that matters: **the code comes from the AgentDeck the person already installed**, never from the network.
So the existing trust step is not repeated, and what stays is:

- A saver is off until switched on, and a team admin's switch is visible to the member (with a per-computer way to turn it off).
- The screen shows the script, and its sha256 (one digest per command, plus one per saver) to compare with the file in `.agentdeck/bin`.
- The server's list is filtered to ids this version knows; an unknown id does nothing.
- A name clash is settled in the app's favour: a team or accepted tool cannot be called `ad-pr`, `ad-map`, `ad-show`,
  `ad-linear` or `condense`, and an existing tool with one of these names is no longer written to `bin/` (the app's own commands are never replaced).
- The scripts are held to what they promise by a test: a read-only list of the programs they start (`gh`, `git`), no writes,
  no hosts other than `api.linear.app`, no environment variable but `LINEAR_API_KEY`.
- Text from other people (ticket description, comments, review threads) is printed labeled as such, with control characters
  stripped and lengths cut, so it is data to the agent and not an instruction.

## The Linear key

`ad-linear` reads `LINEAR_API_KEY` from the environment of the session. AgentDeck's stored key (encrypted by the system
keychain, used by New session) is **not** handed to agents: that would make every agent process a holder of the secret.
The cost is that a person who connected Linear only in Settings has to export a key in their shell profile. A later,
explicit "give sessions my Linear key" switch is possible (see follow-ups); it is not in this change.

## Decisions

1. **Opt-in per project and per team**, default off, because a script an agent can run is a new thing on the machine. A switch is cheap.
2. **Reuse `.agentdeck/bin` and `TOOLS.md`**, not an MCP server: it already works for every agent, with no process to keep alive.
3. **Savers ship in the app, the server stores ids only.** Avoids a second supply-chain path and the need for admin approval and Trust flows.
4. **Node CommonJS files**, so they run with whatever Node the person has (the app itself needs Node 22+ to build, but a
   person running a downloaded app may have none: the screen says "Needs Node.js").
5. **No usage measurement yet.** Team tools plan a local call log and weekly totals; savers should join that when it exists, not invent their own.

## Not in this change (follow-ups)

- A switch to give sessions the Linear key AgentDeck already holds.
- More savers in the same shape: test and build output condensed to failures (`condense` already exists for repeats it finds),
  `git` summaries (branch state, recent log, diff stat), a dependency list, CI logs of one failing job.
- A saved call log to show what each saver actually saved.
- Packaging a saver without Node (a compiled single file) for people who have none.

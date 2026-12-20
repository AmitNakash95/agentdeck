# Initial context for teams and projects

Status: built. Decisions taken with the owner: members propose and the admin approves; a generated file plus a pointer
(no repository files touched); a project extends the team's context with a Replace switch. Where the build differs from
the first proposal below, this section says so:

- Sets are stored as one JSON file per team (`~/.agentdeck/initial/<teamId>.json`), files included as text, and are
  written out as real files only when a session starts. For a team server that file is a copy of the approved sets.
- Only the fixed pointer sentence goes on the command line (also for Claude Code); the preprompt is never inlined,
  because the text would pass through the shell.
- Per-set limit is 600 KB (not 1 MB), so the JSON request stays under the server's 1 MB body cap.
- A member's proposal for a scope replaces their earlier pending proposal for it; approving replaces the approved set.
- Restarting a session re-delivers the current context; teammates' changes reach new sessions within 30 s of a start
  (and every 10 minutes in the background).


## Goal

Every team and every project (repository) can have a standing **preprompt** and a few **files** (guidelines,
architecture notes, conventions). Every new agent session started for that team or project receives them, whichever
agent it is (Claude Code, Codex, Gemini, Ollama).

## What exists today

- A session gets a per-(team, repository) folder, `~/.agentdeck/context/<team>/<repo>/`, linked into its worktree as
  `.agentdeck/` (kept out of git). It holds `LEARNINGS.md`, `TOOLS.md`, `SKILLS.md`, `bin/`.
- Claude Code (and Ollama through it) is told about those files by `--append-system-prompt` (`agentCommand`). Codex and
  Gemini get no hint today; they only see the files if they happen to look.
- A session's first message exists (`firstPrompt`, used by Linear tickets and handoffs) and goes to a new conversation only.
- Teams: `Teams` registry, one `Team` per team over a `TeamBackend`. Only the team **server** (self-hosted, GCP, AWS,
  Railway) has an admin and extra tables (skills, tools, repository rules); Supabase and local teams have none, and
  those features are optional methods on the backend that those backends do not implement.
- The repository lock (`lock.ts`, `.agentdeck.json`) is how a repository decides which team may have it.

## Proposed model

```
ContextSet = { prompt: string, files: { name, size, sha256 }[], updatedAt, updatedBy }
Scope      = team (teamId)  |  project (teamId + repoKey)
A project set also has mode: 'extend' (default) | 'replace'
```

Teams and projects are the unit, matching the workspaces design: a project is always `(teamId, repoKey)`, and a team's
set applies to every project of that team. The Personal team is a team like any other (local only).

A session receives, in this order: the team set, then the project set (`extend`), or the project set alone (`replace`).

### Where it lives

- On disk: `~/.agentdeck/initial/<teamId>/team/` and `.../projects/<repoSlug>/`, each with `preprompt.md`, `meta.json`
  and `files/` (copies, never the original path, never executed, never marked executable).
- Limits: preprompt 20,000 characters; 20 files per set; 200 KB per file; 1 MB per set (the team server already caps a
  request body at 1 MB). Text files only (UTF-8, no NUL bytes); file names are flattened to a safe name (letters,
  digits, `.`, `_`, `-`), no paths, no dot files, no duplicates. Binary files (PDF, images) are refused in this version.

### How a session receives it

The repository's own `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` are never touched. On session start and on every restart,
AgentDeck writes `.agentdeck/INITIAL-CONTEXT.md` (the preprompt of each layer, then the attached files with their paths
under `.agentdeck/initial/`) and copies the files into `.agentdeck/initial/`. Then:

| Agent | How it is told |
|---|---|
| Claude Code, Ollama | `--append-system-prompt` gains one sentence: read `.agentdeck/INITIAL-CONTEXT.md` first and follow it. |
| Codex, Gemini | The first message of a new conversation starts with the same sentence (before a ticket or handoff brief if there is one). A resumed conversation already has it. |

A pointer plus a file keeps the command line short (Windows limits it to about 8,000 characters), avoids quoting
problems, and means the same text reaches all four agents.

### Showing what a session will receive

In the settings UI each scope has an editor (preprompt, file list with add/remove) and a **Preview** that renders
exactly `INITIAL-CONTEXT.md` for that team and project, with its size and which layer each part comes from.

### Sharing with teammates

Shared sets are stored on the team server in a new table `initial_context` (scope `team` or a repository key, prompt,
files as JSON, updated_by, updated_at), with `GET /v1/context` for every member and `PUT` / `DELETE` for the admin only.
Teammates' apps fetch it when a session starts (cached like repository rules; the last copy is used offline). The server
refuses repository keys the team does not accept (same rule as lessons). Supabase and local teams cannot share (no
admin there), so their sets stay on this computer.

## Trade-offs and what to decide

1. **Trust.** A shared preprompt is text the admin puts into every teammate's agent, and those agents run with that
   person's permissions. Skills need admin approval and tools need each person's trust of the exact content. A preprompt
   is only instructions, but it can still steer an agent. Proposal: only the team admin writes shared sets; members
   see them read-only, with who changed them and when; the preview always shows the exact text. Alternative: members
   can propose changes that wait for the admin (more server work).
2. **Delivery.** A pointer to a generated file in `.agentdeck/` (proposed), versus everything on the command line
   (Claude only, length limits), versus writing `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` into the worktree (clashes with the
   repository's own files and shows in `git status`). Cost of the proposal: Codex and Gemini follow a sentence in
   their first message, not a system-prompt rule, so adherence is somewhat weaker for them.
3. **Merge rule.** The project extends the team by default, with an explicit "replace". Alternative: always extend
   (simpler, but a project cannot opt out of a team rule).
4. **Scope of sharing.** Team server only for now (like skills and tools). No sharing for Supabase teams.
5. **Binary files.** Not in this version (PDF and images need extraction or an image-aware agent).

## Out of scope

Workspace sign-in, the knowledge base, restyling. The UI uses new class names only, so the `design/apple-glass`
styles can adopt it later.

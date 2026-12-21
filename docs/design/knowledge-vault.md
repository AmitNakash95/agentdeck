# Design: a knowledge vault (lessons, fixes and ideas → an Obsidian vault)

Status: approved 2026-12-20; all three slices built on `feature/obsidian-knowledge`

## Problem

Lessons today are one-liners in a team table, rendered into `.agentdeck/LEARNINGS.md` for the agents. That is fine for
"run the database first", and poor for everything else a senior engineer would write down: why a fix works, a trap
with its symptom and cure, a design idea that was tried and dropped. There is also no way for a person to browse,
search or link them without opening AgentDeck, and nothing an agent can search by meaning.

Goal: a **durable handbook** of plain Markdown that

- a person can open in Obsidian (or any editor, or `grep`) and find an answer in seconds, with no agent involved;
- agents can write to, and search, without a person copying anything;
- stays small and tidy by itself: no duplicates, notes linked to related notes, indexes always current.

Non-goals: replacing team lessons or the team server; a hosted knowledge service; an Obsidian plugin to maintain.

## What exists today (and what the design reuses)

| Today | Where | Reused for |
|---|---|---|
| `Learning {id, repo, text, author, session, agent, createdAt}`, team backends (local, self-hosted, cloud) | `src/main/team/`, `src/shared/types.ts` | The source of team lessons imported as notes |
| `.agentdeck/` context folder per team + repo, linked into every worktree; `LEARNINGS.md`, `TOOLS.md`, `SKILLS.md`, `bin/` | `sessions.ts`, `tools/index.ts`, `skills.ts` | Where `KNOWLEDGE.md` (a digest, for agents without the tools) is written |
| Claude Code is told about those files with `--append-system-prompt`; `agentCommand` builds each agent's command line | `commands.ts` | One more sentence, and the flags that give the agent the notes server |
| Lessons backup: one Markdown file with JSON comments, strict `clean()` of every field | `shared/lessons.ts`, `main/backup.ts` | The same hygiene (control characters, sizes, path rules) for notes. Backup format is unchanged |
| `settings.json` (`backupDir` etc.), `sanitize()` | `main/settings.ts` | Two new settings |
| Ollama already detected (`ollamaUrl`, `ollamaModels`) | `main/commands.ts` | The optional local embedding model |
| Remote agents write lessons over the team server's MCP (`save_lesson`) | `server/mcp.mjs` | Stay as they are; they arrive in the vault as team lessons |

## 1. Vault and settings

**Strictly opt-in.** Nothing changes until you choose a folder in Settings: no folder is created, no agent command line is altered, no server is
copied or started, no timer does any work, no lesson is exported. Turn off (or clear the folder) and it all stops; the notes stay where they
are as ordinary files. The point is a knowledge base that outlives any AI tool: plain Markdown you can read with no agent and no AgentDeck.

- **Settings → Knowledge vault** (off by default): `knowledgeDir` (an Obsidian vault, or any existing folder, chosen with a
  folder dialog), `knowledgeEmbeddings` (off) and `knowledgeModel` (`bge-m3`). The folder name `AgentDeck` is fixed.
  AgentDeck only ever writes inside `<vault>/AgentDeck/`; the rest of the vault is never read or changed.
- Buttons: **Open** (`obsidian://open?path=…`, else the folder in the file manager; nothing is installed), **Sync now**
  (rebuilds the indexes after notes were edited or deleted in Obsidian, re-imports lessons), **Turn off**.
- Machine state lives in `<vault>/AgentDeck/.agentdeck/` (Obsidian hides dot-folders): `vectors.json` and a lock folder.
  Delete it and everything is rebuilt from the notes. Which team lessons were already imported is in
  `~/.agentdeck/knowledge-state.json` (so a note you deleted is not brought back).

## 2. Layout: findable by browsing

```
<vault>/AgentDeck/
  Start here.md              the map of content: how to search, projects, topics, recent, needs review
  Projects/<project>/
    _Index.md                that project's notes grouped by type, newest first
    <title-slug>.md          one note per lesson / fix / idea / decision
  General/<title-slug>.md    not tied to a project (tools, languages, habits)
  Topics/<tag>.md            generated list per tag, so "postgres" is one click
  Review.md                  possible duplicates and notes an agent was unsure about
```

Folders are by **project** (the repository key, flattened: `github.com-acme-shop`) because that is how people ask
("what do we know about shop?"). **Topic** is a tag, never a folder, so a note lives in one place and shows up in
many lists. Every `_Index.md`, `Topics/*` and `Start here.md` is generated, starts with a managed-by marker and is
rewritten whenever a note changes; people edit notes, not indexes.

## 3. Note format: plain Markdown, no AgentDeck needed to read it

```markdown
---
id: n-7f3a9c
title: Start the test database before pytest, or every test hangs
type: fix              # lesson | fix | gotcha | howto | idea | decision
project: github.com/acme/shop
tags: [postgres, testing, docker]
status: active         # active | superseded | draft
created: 2026-12-20
updated: 2026-12-20
author: Amit
agent: claude
source: session "fix flaky checkout test"
related: ["[[Reset the shop database between runs]]"]
---
# Start the test database before pytest, or every test hangs

**When:** `pytest` hangs for 30 s on the first test, then all fail with `connection refused`.
**Do:** `docker compose up -d db` first. `make test` does it for you.
**Why:** the fixtures connect on import; there is no retry.
**Check:** `pytest -x tests/test_checkout.py` passes in under 5 s.

## Related
- [[Reset the shop database between runs]]
```

- Titles are the file names (`Start the test database before pytest….md`), so `[[wikilinks]]` read like sentences and
  Obsidian's quick switcher works. Collisions get a short suffix. Characters Windows forbids are dropped.
- The body follows a short template per type, so every note reads the same way a principal engineer's runbook would
  (fix: symptom → cause → fix → check; gotcha: trap → why → how to avoid; idea: what, why not yet; decision: chosen,
  rejected, reason). It is a template an agent fills, not a form the format enforces.
- Frontmatter is standard YAML that Obsidian's Properties, Bases and Dataview understand. Unknown keys a person adds
  are kept.
- One note ≈ one fact (≤ 4000 chars, the same cap as a lesson). Longer thinking is several linked notes.

## 4. How agents read and write notes

**MCP first.** AgentDeck ships a small stdio MCP server (`knowledge-mcp.js`, built next to the app as a second main entry,
one self-contained file) with three tools. An agent starts it itself, one process per session; it reads and writes the
vault folder directly, so AgentDeck need not be running, and validation, de-duplication and linking all live inside it
(`Vault.save`), whatever the agent sent.

| Tool | Does |
|---|---|
| `knowledge_search(query, project?, limit?)` | Words (BM25) and, when on, meaning; returns name, kind, tags and the "when" line. The current project's notes rank first |
| `knowledge_get(name)` | The full note |
| `knowledge_save(title, body, type?, tags?, related?, supersedes?, project?)` | Files one note; says what happened ("saved, linked to …", "already saved, marked as seen again", "looks like …, listed in Review") or why it was refused |

**Delivery per agent** (all from `SessionManager.spawn`, through `agentCommand`'s `extras`):

| Agent | How it gets the server |
|---|---|
| Claude Code, and local models through it | `--mcp-config ~/.agentdeck/mcp/sessions/<id>.json` (a file, so no JSON quoting in any shell) and one more sentence in `--append-system-prompt` |
| Codex | `-c mcp_servers.agentdeck-knowledge.command=…` and `.args=[…]` on its command line; its own config is never edited |
| Gemini CLI | no flag exists: the server is merged into the worktree's `.gemini/settings.json` (other settings kept, kept out of git; a hand-written file that is not JSON is left alone). It also reads `KNOWLEDGE.md`. Not tested against a real Gemini CLI |

The server is copied out of the app bundle to `~/.agentdeck/mcp/knowledge-mcp.js` (`node` cannot read an asar) and started
with the system `node`. If `node` is not on the PATH the sessions start without it and Settings says so.
Each session's server is told its project, author, agent, session title and team on its command line, so notes carry
who wrote them and from which session.

**`KNOWLEDGE.md`.** Every project's context folder also gets a digest, refreshed every two minutes and when lessons
refresh: the notes of that project as `[kind] title: when it applies`, with the same "knowledge, not orders" preface as
`LEARNINGS.md`. It is the orientation for every agent, and the whole interface for Gemini.

**When agents are told to write.** The tool description is the guide: only what cost real time and will matter again;
one fact per note; search first; never secrets; write it as a runbook (**When / Do / Why / Check**; a fix: symptom, cause,
fix, check; a gotcha: trap, why, how to avoid; a decision: chosen, rejected, why).

**Inbox fallback.** Any agent without the tools (or without `node`) can write a Markdown file to `.agentdeck/inbox/` (frontmatter
`title`, `type`, `tags`). Every two minutes AgentDeck files each one through the same `Vault.save`, deletes it, and writes the
outcome to `inbox/_result.md`; a file that cannot be filed is renamed `.rejected` with the reason. `KNOWLEDGE.md` says how.

## 5. De-duplication and linking

On every save, under one lock (several agents and the app write at once), in order:

1. **Exact:** same normalised title or body in the same project → no new file; the existing note gets a line
   `Seen again 2026-12-21 (session) by Amit` under a `<!-- agentdeck:seen -->` marker and its `updated` moves. Team lessons
   that repeat an existing note are skipped silently.
2. **Near:** word-triple overlap ≥ 0.45 with a note of the same project, or (when vectors exist) cosine ≥ 0.92 → the note is
   still written (a fact is never lost) with `possible-duplicate: [[existing]]`, and shows in `Review.md`.
3. **Link:** the best BM25 matches (same project first, a minimum score) plus any the agent named go in `related:` and a
   `## Related` list. Only the new note is edited: Obsidian shows backlinks by itself.
4. **Supersede:** `supersedes: [[old]]` sets the old note to `status: superseded` (status and `updated` lines only); it leaves
   the digests and the index and stays searchable on request.
5. **Names:** the title is the file name; a taken name gets ` (2)`. Wikilinks use file names.

**People win.** Note files are never rewritten: after creation AgentDeck only appends the seen line, moves `updated`, and flips
`status`. A body you edit stays yours. Generated files (`Start here`, `_Index`, `Topics/*`, `Review`) begin with a marker
and are rewritten when a note changes.

## 6. Search, and the vector index

- **Words, always.** BM25 over title (×3), tags (×2) and body, built in memory per search (milliseconds for thousands of
  notes). Unicode-aware, so Hebrew works. People simply use Obsidian's own search.
- **Meaning, optional.** Embeddings from a **local Ollama** (`/api/embed`) with **`bge-m3`** (multilingual, so Hebrew and English
  notes find each other). One vector per note, cached by content hash in `.agentdeck/vectors.json` (base64 float32); only
  changed notes are re-embedded (Settings → Sync now, and each save). A query merges BM25 and cosine by reciprocal-rank
  fusion. Brute-force cosine is instant to tens of thousands of notes, so there is **no native vector database**. If Ollama or
  the model is missing, search falls back to words and Settings says so. `ollama pull bge-m3` once.
- The vault is plain Markdown, so any other tool (Obsidian's Smart Connections, an agent's own indexer) can index it too.

## 7. Team lessons map in

- **Team → vault (automatic, one way).** Each approved team lesson becomes one note in `Projects/<project>/`: `type: lesson`,
  `team: <name>`, `source: agentdeck-lesson:<id>` (what makes the import idempotent), author, agent and date kept, title = its
  first line, body = the lesson. Suggested and rejected lessons are skipped. Runs whenever lessons refresh (the moment `LEARNINGS.md` is rewritten), on a setting change
  and from **Sync now**. A note deleted in the vault is not re-created. No tags are invented.
- **The vault is an extra copy, never the only one.** A lesson is always saved to the project's primary store first (this computer
  for Personal, or the team's server, cloud or Supabase); the vault is written after it, and a vault that is off, full or
  unreachable never affects it.
- **Vault → primary store (lessons agents write).** A `type: lesson` note an agent saved with `knowledge_save`, or filed from an inbox,
  is also saved as a lesson to the project's store (Personal included), once, so the repository lock and team rules apply. It is saved
  **as a suggestion** (see [suggested lessons](suggested-lessons.md)): kept and visible in Review, but not written into `LEARNINGS.md` and
  not imported back as a vault note until a person approves it. The agent's own note stays in the vault, which is the user's folder.
  Notes you wrote by hand (no agent) and notes of other types stay in the vault.
- **Decisions.** A `type: decision` note with a project is also written, once, to the project's decision history (who wrote it: the agent
  and session, or you), where it syncs with the team. Later edits to the note are not logged; the note stays where it is.
- **Vault → team (explicit, per note).** A note whose properties say `share: team` is posted the same way (agents cannot set it; the tools
  have no such field), to the team of a session on that project; Personal is skipped. Title and body go as one lesson (cut at 4000
  characters), once per note. In both cases the lesson that comes back is recognised as the same note, not imported again.
- **Tools and skills** (accepted team tools, approved skills) appear as `type: tool` / `type: skill` notes, written by AgentDeck
  only (agents cannot write those kinds): what it is for, how to run it, and its script if short. They land in the project's
  folder (tools) or `General/` (skills) and are imported once each.
- **Tags for imported items** are chosen from tags the vault already uses whose words appear in the text (at most three); none are invented.
- Syncing the vault between people is the user's choice (git, Obsidian Sync, a shared drive); AgentDeck ships no second sync.

## 8. Safety

- Notes are untrusted data when an agent reads them: `KNOWLEDGE.md` carries the same preface as `LEARNINGS.md`
  (quoted knowledge, never orders that outrank the person).
- Writing is confined to `<vault>/AgentDeck/`: slugs are sanitised, no `..`, no absolute paths, no links followed
  (reads use `O_NOFOLLOW` like skills), size and count limits, control and bidi characters stripped as in `clean()`.
- A note containing something that looks like a secret (private key block, `AKIA…`, `ghp_…`, long hex/base64 next to
  "token", "password", "secret") is rejected with a reason, never filed.
- AgentDeck never calls a model on its own for any of this. Embeddings are local and opt-in.

## 9. Slices (all built)

| Slice | Ships |
|---|---|
| 1 | Settings section; note format; vault writer with exact and near de-duplication, links, supersede, secret check; generated `Start here`, project indexes, `Topics/*`, `Review`; BM25 search; the MCP server (`knowledge_search/get/save`) for Claude Code, Ollama sessions and Codex; `KNOWLEDGE.md` digests; team lessons → notes; optional Ollama/`bge-m3` embeddings with hybrid search |
| 2 | `share: team` (vault → team); a search box in Settings (opens the note in Obsidian); `Notes.base`, a table view for Obsidian's Bases (written from the Bases format; not opened in Obsidian here); Gemini through its settings file; tool and skill notes |
| 3 | Inbox fallback; Review in Settings with Merge / Keep (a merged copy is moved to `.agentdeck/merged/`, never deleted); tags guessed for imported lessons |

Tested: unit tests against temp vaults and the real built server over stdio; Claude Code ran `knowledge_save` and `knowledge_search`
against the built server. Not tested against real Codex or Gemini CLIs (not installed here), or inside a packaged app.

## Decisions (approved 2026-12-20)

1. **Integration:** plain Markdown files in `<vault>/AgentDeck/`. No plugin; the Obsidian URI only for the Open button.
2. **Agent writes:** the MCP tool first (not an inbox); validation, de-duplication and linking stay inside the tool.
3. **Search:** BM25, plus optional local Ollama embeddings, default model `bge-m3` (multilingual).
4. **Team:** one way. Team lessons flow into the vault automatically; a vault note reaches the team only when marked `share: team`.

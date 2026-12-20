# Changelog

## Unreleased

- Admins: the person who created a team (the holder of the team server's own admin token) can make members admins, and take it back, in Team → the team → Members. An admin invites and removes members and approves what the team shares, but cannot make other admins or remove one; only the creator can. Existing servers pick up the new column on restart (run the server setup again; data is kept).
- Leaving a team asks you to type its name; making or removing an admin, and removing a member, each ask first with what it changes.
- Style: besides Glass, pick a solid, quiet look (Graphite, Slate, Sage or Sand) in Settings → Appearance; no blur or gradients, light and dark variants. Settings has an Accessibility tab of its own, and the sidebar logo is bigger.
- Fix: Save learning did nothing (Electron has no `prompt()`); it opens a small dialog now.
- Menus: Settings by category (General, Notifications, Connections, Backup, Appearance, Accessibility) with Done always visible; New session starts with the task and keeps branch, model and Linear under More options; Tools split into tabs; team screens tidied.
- Liquid-glass redesign: floating frosted panels over an ambient backdrop, glossy buttons, iOS-style switches, a window-button strip that never overlaps the interface, a sidebar whose team and settings footer stays visible in short windows, and solid fallbacks for reduced transparency and increased contrast.
- Many sessions: the team server returns the newest 2,000 lessons (it returned the oldest) and up to 5,000 live sessions (it capped at 500); a write to a session that just exited no longer crashes the app.
- The development app is named AgentDeck on macOS, never Electron, including on a fresh install from the repository.
- Knowledge vault: point Settings at an Obsidian vault (or any folder) and agents write fixes, gotchas and decisions there as plain
  Markdown notes (`knowledge_search`, `knowledge_get`, `knowledge_save` for Claude Code, Codex and local models), with duplicates
  folded, related notes linked, and index notes so you can browse it without any agent. Team lessons flow in as notes.
  Optional search by meaning with a local Ollama model (`bge-m3`). Notes you mark `share: team` reach the team; team tools and
  skills appear as reference notes; Gemini and agents without the tools use a settings file or an inbox folder; a review list
  merges near-duplicate notes. See `docs/design/knowledge-vault.md`.
- Initial context: a standing preprompt and text files per team and per project, given to every new Claude Code, Codex, Gemini or Ollama session (Tools → Initial context). Shared through a team server (admin approves a member's change). Team servers need the new version (run their setup again; data is kept).

## 0.1.0

First public release.

- Sessions for Claude Code, Codex, Gemini CLI or a shell, each in its own git worktree and branch, in real terminals.
- Status at a glance (working, waiting for you, done) with desktop notifications; review changes and commit in one click.
- Shared lessons: saved once, written into every new session's `.agentdeck/LEARNINGS.md`.
- Teams: Personal plus any number of teams; sidebar grouped by team and project. Invite codes, per-member tokens,
  removal, offline outbox.
- Team storage on this computer (Docker), Railway, Google Cloud, AWS or Supabase, with guided setup.
- Overview: what waits for you, changes to review, who is on which project (people and remote agents), recent lessons.
- MCP endpoint: remote agents register and update sessions that show in every teammate's AgentDeck, read and save
  lessons, list projects and sessions, and (admins) manage members.
- Settings: open at login, menu bar / tray icon with waiting sessions, light / dark / system theme, text size,
  reduced motion, increased contrast, always-visible focus rings.
- Linear: start a session from one of your tickets; the agent gets the ticket as its first message, and the ticket
  can move to In Progress. The API key is kept encrypted by the system keychain.
- Sessions know their branch and pull request (checks, review, conflicts, merged) and offer the step that fits; start a
  session on an existing branch or pull request.
- Session states: needs you, done, resolved; the agents each session spawned.
- Agent dropdown with a default agent and a model per session; Ollama runs local models through Claude Code.
- Safe handoff: the agent is asked to stop and exits by itself before the fresh conversation starts (or stop it right away).
- Team tools: share with a team, admin approval, per-member Trust pinned to sha256, retire everywhere.
- Update notices from GitHub releases: AgentDeck says when a new version is out and updates when you click (or by
  itself, if you allow it in Settings). Checksum-verified, never a downgrade.
- Team activity feed in the Overview.
- Lock repositories to teams: the admin's list is enforced by the team server (HTTP and MCP); `.agentdeck.json` pins a
  repository to its teams; a repository never seen before starts Personal.
- Team backups list the whole team again (the server's first page failed, and backups fell back to cached projects).
- Hand off: one click ends a long conversation and starts a fresh one in the same worktree, briefed on the work so far.
- Open a pull request from a session (`gh`, or GitHub's compare page); search across sessions (`⌘K`); split view; a
  right-click menu on every session.
- Team skills: share agent skills with a team, approved by its admin, synced into every session, in backups.
- Backups versioned in git: one file committed when it changes and pushed (never to a public GitHub repository).
- Release workflow: signed builds when certificates are set, Sigstore provenance, checksums, a draft release.
- Session metrics: duration, time working and waiting for you, prompts, tool calls, tokens (cached share), context
  and lines changed, under each session.
- Rename sessions (double-click the name); the task is optional when you create one.
- One line-icon set across the app; the session header fits narrow windows (buttons shrink to icons).
- Backups and imports include your tools (scripts shown, each added only if you tick it) and dismissed ideas.
- Tools: ideas from work your agents keep repeating (same steps, long output, fix loops, first reads, stopped
  commands), with evidence and a ready script or note; Use it delivers it to the project's `.agentdeck/`.
- Team server on your remote computer: installed over SSH, reachable only through an encrypted tunnel; teammates
  with their own SSH login join with an invite.
- Lesson backups: export to a Markdown file AI agents can read directly, scheduled daily / weekly backups, and
  import with a per-lesson choice for conflicts (overwriting a lesson on a team server is admin-only).
- Desktop notifications for waiting and finished sessions, teammates starting on your projects and new team lessons;
  a click opens the session or the Overview.
- Copy-ready prompts that let an AI coding assistant install AgentDeck or set up a team server.
- macOS, Linux and Windows.

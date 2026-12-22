# Changelog

## 0.1.0

First public release.

- Remote control: a switch on every Claude Code session (header, right-click menu, New session) to steer it from claude.ai or the Claude app, and **Settings → General → Remote control for every new session** (off by default).
- Overview beside your sessions: `⌘0` / `Ctrl+0` shows or hides it as a side panel; expand it for the whole window. In a narrow window it lies over the terminal.
- Lessons: every local session gets save_lesson/team_lessons straight to its own team's store (Personal, self-hosted or cloud) — no knowledge vault required.
- Team server image: published for linux/amd64 and linux/arm64 (it was amd64 only, so `docker pull` failed on Apple Silicon, Raspberry Pi and ARM servers). Takes effect from the next tag.
- Live lessons: when your team approves a lesson for a repo a session is working on, the session shows a lightbulb count in the sidebar and a slim "N new lessons" bar above the terminal. Open it to read them (newest first), then **Send to agent**: a short note naming them is typed when the agent has finished its turn (never mid-work, never into a permission prompt, never onto a half-typed message), with **Cancel** while it waits, or **Dismiss**. `knowledge_search` also tells an agent about lessons added since its session started. Nothing is sent without your click.
- Updates fix: in the packaged app "Check for updates" did nothing, in every build up to 0.1.0-rc.9: `electron-updater` loads there with `autoUpdater` only on its default export, so the updater never started (and nothing said so). It is now found either way, and if it cannot load, Settings → Updates shows the error. A test now covers the packaged shape.
- Updates: a pre-release build now finds newer pre-releases (it only looked at "latest", a 404 while every release is a pre-release), and `0.1.0-rc.7` is newer than `0.1.0-rc.2` (the rc part used to be ignored). On macOS the build is sealed ad hoc after packaging, so `codesign --verify` passes (it failed before); without a Developer ID the app still announces updates and links to the download, it cannot replace itself.
- Website: a landing page at https://agentdeck.nakash.tech/ (source in `site/`, published by `.github/workflows/pages.yml`).

- Sessions for Claude Code, Codex, Gemini CLI or a shell, each in its own git worktree and branch, in real terminals.
- Status at a glance (working, waiting for you, done) with desktop notifications; review changes and commit in one click.
- Shared lessons: saved once, written into every new session's `.agentdeck/LEARNINGS.md`.
- Suggested lessons: what an AI agent writes (MCP `save_lesson`, or a lesson note it saves in the knowledge vault) is kept as
  a suggestion and is not read by any session until a person approves it. Review in the Overview: approve, edit then approve
  or reject, remove an approved lesson, who and which agent suggested it, a tally per agent (under History), a pending count, a "Scroll for more" hint when the list runs past the window. Limits of 5
  suggestions per agent session and 20 per agent a day; rejected text is not suggested again. Lessons you save yourself stay
  approved at once. Overview tab badge with the number waiting. Team servers: admin-only decisions by default, and the creator can let every member decide (Team → Approving lessons; stored in `team_settings`, whoami `reviewBy`), `review=1` so older apps never receive suggestions. Supabase teams
  run the upgrade SQL in `supabase/schema.sql` once.
- Decision history per project: an append-only, synced log of lesson decisions (suggested, saved, approved, edited with before
  and after, rejected, removed) and of `type: decision` vault notes, in this computer's store, the team server's database
  (immutable) or Supabase, shown under Review → History and included in backups.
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
- Token savers (opt-in): small read-only scripts for shorter agent answers, switched on per project or, by a team admin, for a
  whole team: `ad-pr` (a pull request's state, failing checks and unresolved comments through `gh`), `ad-map` and `ad-show`
  (a compact repository map; a function or line range instead of a whole file), `ad-linear` (an issue or your open ones).
  Off by default, delivered to `.agentdeck/bin` and `TOOLS.md` like team tools; no telemetry, no new network calls. Team
  servers get `GET`/`POST /v1/savers` (ids only; the server adds its table when it starts, so update the team server to get them).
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
- Admins: the person who created a team (the holder of the team server's own admin token) can make members admins, and take it back, in Team → the team → Members. An admin invites and removes members and approves what the team shares, but cannot make other admins or remove one; only the creator can. Existing servers pick up the new column on restart (run the server setup again; data is kept).
- Leaving a team asks you to type its name; making or removing an admin, and removing a member, each ask first with what it changes.
- Style: besides Glass, pick a solid, quiet look (Graphite, Slate, Sage or Sand) in Settings → Appearance; no blur or gradients, light and dark variants. Settings has an Accessibility tab of its own, and the sidebar logo is bigger.
- Fix: Save learning did nothing (Electron has no `prompt()`); it opens a small dialog now.
- Menus: Settings by category (General, Notifications, Connections, Backup, Appearance, Accessibility) with Done always visible; New session starts with the task and keeps branch, model and Linear under More options; Tools split into tabs; team screens tidied.
- Liquid-glass redesign: floating frosted panels over an ambient backdrop, glossy buttons, iOS-style switches, a window-button strip that never overlaps the interface, a sidebar whose team and settings footer stays visible in short windows, and solid fallbacks for reduced transparency and increased contrast.
- Many sessions: the team server returns the newest 2,000 lessons (it returned the oldest) and up to 5,000 live sessions (it capped at 500); a write to a session that just exited no longer crashes the app.
- The development app is named AgentDeck on macOS, never Electron, including on a fresh install from the repository.
- Knowledge vault (opt-in, an extra copy): lessons are always saved to the project's own store first; lessons agents write into the vault are saved there too. Point Settings at an Obsidian vault (or any folder) and agents write fixes, gotchas and decisions there as plain
  Markdown notes (`knowledge_search`, `knowledge_get`, `knowledge_save` for Claude Code, Codex and local models), with duplicates
  folded, related notes linked, and index notes so you can browse it without any agent. Team lessons flow in as notes.
  Optional search by meaning with a local Ollama model (`bge-m3`). Notes you mark `share: team` reach the team; team tools and
  skills appear as reference notes; Gemini and agents without the tools use a settings file or an inbox folder; a review list
  merges near-duplicate notes. See `docs/design/knowledge-vault.md`.
- Initial context: a standing preprompt and text files per team and per project, given to every new Claude Code, Codex, Gemini or Ollama session (Tools → Initial context). Shared through a team server (admin approves a member's change). Team servers need the new version (run their setup again; data is kept).
- Hardening before the release: the team server answers 400 (not 500) for a malformed id; Save learning no longer files a second copy when you press Cmd/Ctrl+Enter during a save; invites from a local-only team server work on the same computer (the LAN address is used only when it answers); `server/setup.sh` can run a second server beside the first (`AGENTDECK_PROJECT`, `PORT`) without taking it over; the backup check no longer mistakes a port number containing 400 for an old server.
- Tests and checks: unit coverage above 98% on the tested scope, `npm run smoke:app` (launches the built app), 190 checks in `npm run test:team` (role rules for creator, admin and member). See `docs/testing-and-fresh-install.md`.
- Settings → General → Report a problem: copies your version, system, which agent tools are installed and the state of teams and updates (no names, paths, addresses or keys) to paste into an issue.
- Releases: the checksums file is signed with Sigstore (keyless) next to the build provenance attestation; the team server image is pinned by digest; the install-time `tar` and `node-gyp` build tools are updated, which clears the high advisory.
- Releases also publish the team server as a container image (`ghcr.io/amitnakash95/agentdeck-server`, with build provenance) and attach the build provenance as `provenance.intoto.jsonl`.

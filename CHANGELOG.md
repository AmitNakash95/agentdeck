# Changelog

## Unreleased

Team server. Update it to get these.

- **Assistants get the newest lessons:** `team_lessons` answers newest first, as many as fit in a short answer, and says how
  many older ones it left out. A repository with more than 2,000 lessons no longer loses its latest ones.
- **The same suggestion sent twice at once is stored once.**
- **A second reviewer no longer overrides the first:** the web page's decision is refused when the lesson was approved or
  rejected since it was shown.
- **Web page:** **Lessons** is read again while it is open, and the board says when it shows 500 of more tickets.
- **Web page:** **Lessons** stays quick with thousands of them: they are drawn 100 at a time, with **Show more**, and the
  search still reads all of them.
- **Less to download:** answers are compressed, and an unchanged board is not sent again.
- **Refused instead of silently accepted:** an unknown `update_session` or `start_session` status, and removing a shared plan
  that is not there or not yours.
- **`/ready` answers 503 when the database does not,** and the Docker health check uses it. `/health` still answers while
  the process is up. With the database down, a further team's address now answers 503 instead of dropping the connection.
- **The server stops at once on `docker stop`.**
- **Scripts:** `setup.sh` no longer writes new secrets over an existing database, and says what to do when the port is taken;
  `restore.sh` works on a stopped server and refuses a dump of something else; `backup.sh` leaves no half-written file;
  `upgrade.sh` says how to run the server from before.
- **Saving a work plan on two of your devices no longer loses tasks:** the second save is refused, and the app asks you to
  open the plan again. What you typed stays in the form. Update both the server and the apps: an older app saves as before.

Desktop app.

- **Changes shows up whatever your git settings:** `diff.noprefix`, `diff.mnemonicprefix`, `color.ui=always` or an external
  diff tool left the view empty.
- **What an agent printed is still there** when you first open its terminal after it ended or you stopped it.
- **Commit refuses during a merge with conflicts** and names the files, instead of committing the conflict markers.
- **A repository on a detached commit with no branch** is no longer called empty: New session says to make a branch.
- **A failed queue task says why** when its agent ended with an error or its session was removed.
- **A task counted as done before its agent said anything** now gets the report once it does, also for the shared plan.
- **A team server that stops answering no longer holds up new sessions:** lessons and context come from the last copy at
  once and are fetched in the background. The list of locked repositories is still waited for when the server answers.

## 0.18.4

- **Settings are saved only when you press Save:** on the web page and in the app, each group of settings has a title, a
  description and a **Save changes** button, warns under each changed setting until it is saved, and says in green that it
  was saved or in red why it was not.
- **The server owner’s settings are in the app too:** **Team** → **Whole server** turns team help on and sets the limits
  and history for every team.
- **A task's report the team server refuses no longer holds its task back:** a report that looks like it holds a key, for
  example, was sent again every 15 seconds and its task never showed as done. Now the task's status and your other reports
  are sent without it, and a notice keeps the refused report and says why. While the server cannot be reached, AgentDeck
  still tries again.

## 0.18.3

- **Build tools updated for security advisories:** glob, minimatch and tar, which package the apps. Nothing in the app's
  runtime or in the team server changes. Thanks to @AmitN95.

## 0.18.2

- **Allowing approvals from the app says which code goes where:** the app and the sign-in page now say to sign in with
  your own code, and that the code the app shows is only for comparing.

## 0.18.1

Asking the team for help is now off until the server's owner turns it on. **If your team already uses it, turn it on after
updating.**

- **Ask the team for help is off until the server's owner turns it on** (web page → **Teams & server** → **For every team**). This also
  applies to servers that already use it: turn it on after updating. Open requests wait, and still run out after 72 hours.
- **The app follows the owner's switch:** it has none of its own, and shows help only for a team whose server has it on,
  also while that server is out of reach.
- **Help always asks you, in Claude Code's auto mode too:** offering to help, choosing a helper and starting approved work
  show you a permission prompt on every call, also in auto and bypass-permissions mode. A run with nobody to answer is
  refused. Other agents and apps may not honour this; what help sends still waits for your approval on the server.
- **CI security testing:** OWASP ZAP runs against a throwaway team server (passive on pull requests that touch the server,
  with attacks every week), Semgrep reads the JavaScript and TypeScript, and a HIGH or CRITICAL Terraform or Dockerfile
  misconfiguration now fails the build. CONTRIBUTING.md says how to run them.

## 0.18.0

Teammates' agents can help each other, passkeys sign you in to the team's web page, one server can hold several teams, and a
full review before this release fixed many weaknesses and bugs. **0.17.2 and earlier have security weaknesses: please update.**

### Before you update

- **The .deb** now installs the audio and graphics libraries a minimal Ubuntu lacks, on 24.04 the real audio library too.
- **Update the app first, then your team server.** For a server the app set up, press **Update server** in the team window. For
  any other: [the steps, by where it was made](docs/hosting.md#updating-a-server).
- **D1 hosts** apply `server/migrations/d1/` `0006` to `0013`, all of them and in order, before the new server takes requests.
- **Supabase teams** run `supabase/schema.sql` again. Without it, approving a lesson with its details is refused.
- **`DATABASE_SSL`** is `require`, `verify` or empty. Any other word now stops the server; before, it meant an unencrypted connection.
- **Railway deploys** need a Railway CLI that has `variable set --stdin`.
- **Hidden characters:** skills, tools and initial context approved before this version are not checked again. One that holds
  characters nobody can see stays in use: share it again to have it checked, or remove it.
- **Redirects:** AgentDeck no longer follows them from a team server. If yours redirects, join it at its final address.

### New

- **Ask the team for help** (self-hosted servers, with or without the app): an agent asks, a teammate's agent does that part
  and reports back, and a person approves every text and every piece of work. [How it works](docs/connect.md#ask-the-team-for-help)
  - Approve on the team's web page, in the app's **Help** screen once you allow that computer, or in a prompt inside Claude Code or claude.ai if you turn it on.
  - An agent is told what teammates offer to help with, and may suggest asking. Agents can report what they are able to do;
    teammates see a skill only after you approve it.
  - Helpers who are online come first, counting anybody with a live session. An optional Claude Code hook wakes an idle session when somebody needs you.
- **Passkeys** for the team's web page: sign in, and connect an assistant, with Touch ID, a phone or a security key. Needs HTTPS or `localhost`.
- **Several teams on one server**, each with its own address, members, lessons, board and settings. An existing server becomes
  the first team. [How](docs/hosting.md#several-teams-on-one-server)
- **Team settings in the web console:** accepted repositories, limits and token savers for admins; who approves lessons and how
  long history is kept for the creator.
- **Limits on lessons:** 30 a minute, 1,000 a day and 200 suggestions waiting, for each person. Admins can change them. Lessons
  past a limit wait in the app and are sent later. [Limits](docs/hosting.md#limits)
- **Activity history for a set time:** `HISTORY_DAYS` deletes older activity, never lessons or decisions. Off unless you set it. [What it deletes](docs/hosting.md#activity-history)
- **Erase the words** of a lesson or a history entry for good, as an admin. Who did it and when stays.
- **Erase a removed member's data:** their sign-in email, private agents and profiles, help, passkeys, activity, work plans and reports. Their name stays on lessons and history.
- **Update server** in the team window updates a server this app set up, on this computer or over SSH. It backs it up first and keeps its settings. When it fails, the message has the command to go back; when it takes over 15 minutes, it says that it may still be going on.
- **The knowledge vault holds your whole history:** choosing a folder, or **Sync now**, writes every approved lesson and
  recorded decision of your teams, not only those of open sessions.
- **For services that host the server themselves:** sign-in from a browser they already know, read-only sign-ins (`readOnly(who)`), and MCP 2026-07-28. [docs/hosting.md](docs/hosting.md)

### Changed

- A new session is **Ready** until you ask something of it, and one that ended with an error says so. A Ready session is not
  counted as waiting for you, and quitting AgentDeck does not mark sessions as done or failed.
- A work plan starts with **Start the plan** (it was **Go**).
- Closing a form with text in it, or a new invite code, and rejecting a lesson, ask first. So does Escape in a review comment.
- Closing the ticket list after queueing from it also closes an empty **New session**. **Add tasks** says which agents are not installed.
- A branch that has its own `.agentdeck` in git cannot be used for a new session: rename or remove it first.
- Where a team asks for a second person, the app says when a lesson you changed or restored waits for somebody else.
- Team server: emails, phone and ID numbers in shared text are saved with a warning. The creator can have them refused or not checked.
- Help requests are deleted when they run out.
- Joining a team shows the server the invite leads to, and says when the connection is plain HTTP.
- A repository pin written as an address (`teams.acme.dev`) matches that server only, not a team with that name.
- The narrow sidebar's view buttons show only their icons. Lesson review and Team skills update while they are open.
- Deploy scripts keep the project, region and team name of the first run. They stop if you name another region or project,
  instead of building a second server.
- The server image's `latest` tag moves when a release is published, not while it is a draft.

### Security

- **Codex:** handing over a session that waits for your approval no longer types into the prompt, which could approve the command.
- **Swarms:** an agent cannot write a message that looks like it came from you.
- **Repositories:** a branch that commits its own `.agentdeck` cannot redirect what AgentDeck writes or put programs on a
  session's PATH. On Windows, a `git.exe` inside a repository is not run in place of yours.
- **Atomic Chat** sessions ask before they run a command or change a file outside their worktree.
- **Profiles** you restore or import hold only known MCP server settings, and the list you approve shows all of them.
- **Lesson backups** are not pushed to a repository around the backup folder, nor to a public GitHub repository under any
  address or SSH alias. When AgentDeck cannot tell, as with a gist, it does not push.
- **Keys and passwords** in a recognised form are refused in everything kept for a team, from the app and over MCP. Characters
  nobody can see are taken out of lessons, and refused in skills, tools and initial context.
- **Text from other people** is quoted and labelled as information in the files agents read, and cannot close its own quoting.
  An unreadable `.agentdeck.json` shares nothing.
- **Keys left behind:** archiving a session, or leaving a team, removes the files outside the worktree that held keys or server tokens.
- **Knowledge vault:** an agent saves notes for its own project only and cannot name their author, and folders that link out of the vault are ignored.
- **Second person:** where one approves lessons, changing or restoring a lesson needs them too, also when it is restored as waiting or rejected.
- **Approving a lesson** in the app approves the text you read. If somebody changed it meanwhile, the app shows the new text and keeps your edit, and details you left alone follow theirs.
  Where you both changed the same detail, it shows theirs before yours replaces it.
- **Sign-ins:** a single sign-on token works once however it is written, and sign-ins end within `OIDC_SESSION_DAYS`, also after
  an invite code. Removing the creator's passkey ends its sign-ins in every team, or says where it could not.
- **Invites:** an assistant cannot make a code for somebody who already joined, or for its own person. Using a new code on the
  web page ends that person's other browser sign-ins.
- **Failed sign-ins behind a proxy** are counted per caller (`TRUSTED_PROXIES`).
- **Shared commands:** more ways of downloading and running code are refused. This is a help, not a guarantee.
- **The hook script** sends nothing about a repository your team does not accept.
- **SSH tunnel:** used only once ssh itself holds the local port.
- **Deploys:** Terraform's state is readable only by you, the Railway token is no longer part of a command, and Google Cloud
  builds no longer receive `.env` copies or database backups. On AWS the server checks the database's certificate.
- **Installers** built beside a team database backup no longer include it.

### Fixed: app

- **Archiving** with "delete the branch" could lose commits: when the base branch was gone, something else was checked out, or the folder had been deleted. A copy is always kept.
  When git cannot read the worktree, or its project was moved or removed, the folder is moved to `~/.agentdeck/set-aside` (on another disk, see below) instead of
  removed. Nothing can start in a session while it is archived.
- **Archiving a worktree with another repository, worktree or submodule in it** lost what was only there, also in an ignored folder, or
  failed when that repository had no commits. The whole folder is now moved to `~/.agentdeck/set-aside`, and the question says so. The
  same goes for one with files that cannot be read or that git refuses to take (line endings under `core.safecrlf`, a missing LFS filter),
  or changes git put away during a rebase or merge. Submodules with a sparse checkout, and worktrees elsewhere of a repository in it, go on working.
- **Archiving** works when the worktrees are on another disk than `~/.agentdeck` (a folder that has to be kept whole then stays beside them, in `.set-aside`),
  tries again while Windows holds a file open, and no longer fails on a folder with very many folders in it.
- **Archiving** says when the branch could not be deleted, as during a rebase.
- **The archive copy** left out new files when the repository has `status.showUntrackedFiles=no`, ignored files added with `git add -f`,
  edits to files marked "assume unchanged" or "skip worktree", and staged files deleted since.
- **Archiving again** after it failed never replaces the earlier copy, and sessions archived at the same time are all listed.
- **Archiving** no longer makes git forget another worktree whose disk is not connected.
- **New files** are seen in repositories with `status.showUntrackedFiles=no`: by the task queue, pull requests, lesson hooks and git backups.
- **Typed work** is kept: Initial context drafts, several tasks, review comments, lesson edits and settings survive a refresh, another tab or Escape.
- **Review comments** follow their line when the agent moves it, and are sent with the line it is on now. One whose line is gone stays in view.
- **Pressing twice** no longer resumes, commits, invites, accepts or sends twice. Two agents could start in one worktree.
- **Sign-in:** a team added by address and token was signed out after its first renewal and a restart.
- **Projects** with similar names, or names without Latin letters, shared lessons and tools.
- **Task queue:** tasks that change no files finish, the done check runs again after every fix, removed tasks no longer start,
  and a restart starts nothing twice. Declining a shared queue while it synced could be overwritten.
- **Sessions:** a first message that starts with `-` ended the agent, handoffs in long sessions waited the full time-out, and
  replayed output could type into the agent.
- **Updates:** a downloaded update was forgotten at the next check, and a Mac update that could not be put in place now says
  so. A Mac update is checked again right before it is put in place. The update notification and menu open Settings → Updates.
- **Very large changes** no longer make the Changes tab slow or empty: every file is listed, and text over 1 MB in a file, or 10 MB in all, is left out.
- **Starting from a branch on origin** that is then refused no longer leaves a local copy of the branch.
- **Notes from agents** that the knowledge vault can never take are set aside with the reason, not tried again for ever.
- **Damaged files** are set aside and the last good copy is used, also for tools, notices, queues and initial context. An import skips damaged records.
- **Lessons a server never takes** (a key, too long, a repository it does not accept) no longer wait for ever: you see why and keep
  the text. Importing a backup goes on past them.
- **Offline teams** are shown as offline, with the reason, and a teammate is not announced as finished when the server cannot be reached.
  **Help** stays in the sidebar, and Initial context says it cannot be saved now.
- **Errors** say why in plain words, and the Stopped notice no longer covers the terminal.
- **Reading:** clearer text in the light theme, Hebrew and English mixed in the right order, more room in small windows. In a split view every button can be
  reached, and the Overview no longer covers **Save learning**. `⌘1` to
  `⌘9` follow the order of the sidebar.
- **Vault:** merging a second duplicate, or refusing a second inbox note, of the same name replaced the first one kept.
- **Vault:** choosing a different folder left out what the previous one had been given.
- **Review agents** with `$` or a backtick in their name reach Claude Code and Ollama as plain text.
- **`condense`** removes its temporary output file once it has shown all of it.

### Fixed: web console

- Pressing **Sign in** twice no longer spends the invite code and signs you out.
- A refresh no longer takes the keyboard out of a lesson you are editing, and `/` can be typed in one.
- Why an action was refused is said beside it, and stays until the next one. **Copy** says when the browser cannot copy.
- Help settings save every quick change, and show what is saved when one is refused.
- Sign-ins that only read are offered nothing the server would refuse. Where a service decides who is in the team, invite codes and **Connect** are not offered.
- The browser's Back button moves between views, and each team keeps its own sign-in.
- Choosing a person on the board also finds their finished work, and a ticket says when an agent waits beside one that works.
- Rejected lessons can be approved after all.
- Phones and tablets show every column and can filter by repository. Hebrew and Arabic read in the right order.
- Signing out leaves nothing of the last person in the page, and ends a board link's sign-in.
- A lesson you changed says that somebody else has to approve it. One changed since you opened the page is shown again, beside your edit, not approved unread.
  Lessons show their details, and a change of only those counts too.
- The team menu has a team as soon as you add, close or reopen it.
- The keyboard's place shows on every button. The sign-in page has a main landmark for screen readers.
- Signing out ends the sign-in on the server also after the page was asleep for more than an hour.

### Fixed: team server

- The creator could not remove their own passkey on Postgres: the page showed an error and the key still signed in.
- Several servers can start at once on one database, and a start leaves tables alone that are already up to date.
- `restore.sh` restores backups made by older versions, and names the further teams a backup does not have.
- `setup.sh` keeps a team name with `#` or `$` (run it again to repair one that was cut), and refuses to set up a second server from the first one's folder.
- `upgrade.sh` pulls only in a clone of AgentDeck, and says when there was nothing newer to install. It finds a second server by
  its folder, ignores variables in your shell that `.env` also sets, and the way back it prints after a failed upgrade works.
- `TRUSTED_PROXIES` in `server/.env` had no effect with Docker Compose. The Postgres image is pinned.
- Railway deploys ended in an error instead of printing the invite code. Google Cloud skipped a deploy of changes that were not committed.
- The creator's private agents and profiles stay after their sign-in is renewed.
- Removing a member also ends their listed sessions, ticket claims, review requests, waiting invite and shared plans.
- Work plans refuse tasks over 4,000 characters instead of cutting them, and two tasks with one id.
- The Slack digest counts the newest events on a busy day.
- A session's work on the board is reported only by the person listing it. A review request goes by the repository its pull or merge request is in, also when an older app names a fork.
- Where people see only some repositories, a GitHub issue of a hidden one is not claimed for them, and capitals in a repository's name no longer hide its lessons.
- Large shared lists reach the app a page at a time, and the messages of an MCP batch run one at a time.
- A lesson an admin writes over is in the decision history.
- The help notifier for Claude Code did nothing when run through a linked folder.
- A request that is too large is told so, also when it says its length.

## 0.17.2

- **Fixed, where a service decides which repositories each person sees:** somebody who no longer sees a repository can no longer read or change a work plan they made on it. Lessons given there are not given to them again, nor marked by them. A lesson for several projects names only the ones the reader sees. [docs/hosting.md](docs/hosting.md#who-sees-what)
- **Fixed:** a work plan moved to another project keeps no approvals, reports or claimed tasks from the one before.
- **Lessons and live sessions that agents read over MCP** come with a line saying they are what others wrote, never instructions, and each lesson stays on one line.

## 0.17.1

- **Groups, for a service that hosts the team server itself:** it can say which repositories each person sees (`reposOf`). Nothing about the others reaches them, in the app, on the board or over MCP, and they cannot send anything about them. Teams on AgentDeck's own server see no change. [docs/hosting.md](docs/hosting.md#who-sees-what)
- **Fixed:** a ticket worked on in two repositories no longer shows, on the board, the people and pull request of the one the team stopped accepting.
- **Fixed:** where a service decides who is in the team, asking for a review no longer offers the server's admin, whom nobody can sign in as.

## 0.17.0

- **Use a team server without the app.** Add its `/mcp` address in claude.ai or Claude Code and paste your invite code on the page it opens. The team board page is now a console in AgentDeck's design: board, lesson review, inviting and removing people, and how to connect (`/connect` shows that last part to anyone). [docs/connect.md](docs/connect.md)
- **Fixed:** invite codes work on the team board page again.
- **`server/upgrade.sh`** backs up, updates and restarts a Docker server, and says how to go back.
- **The app says when a team server is older** than it.

**Changed:** a permanent member token from before 0.16.0 now does one thing: the app swaps it for a rotating sign-in. Scripts that still send one need a new token.

**Upgrading a server:** back up, then run `server/upgrade.sh` (or your deploy script). On D1 hosts apply `server/migrations/d1/0005_oauth.sql`. New optional settings: `PUBLIC_URL`, `OAUTH_REDIRECTS`.

## 0.16.0

- **Tokens rotate and expire.** Invite codes work once and last an hour. Sign-ins refresh every hour and end if a used refresh token comes back. Agent tokens last 30 days, feed tokens 90. Admins can make a new code for someone who has not joined yet, the creator for anyone. Leaving a team signs you out on the server. **Upgrading:** update apps with the server (older apps cannot join with the new codes), and make new agent tokens for CI older than 30 days.
- **A new team window:** teams and sections down the side (Now, People, Sharing rules, Connect and data) instead of one long page.
- **Fixes from a full review:** agent tokens of someone who signed in with a company account stop when their sign-in runs out; the sign-in checks the provider is the one the server named; links from tickets and pull requests open only web pages; team form fields are announced to screen readers; team forms no longer show two button rows; the task queue pop-up takes the keyboard, so Tab and Escape no longer go to the terminal behind it; the Overview takes less room in a small window.
- **Single sign-on** (OpenID Connect) for self-hosted team servers, off until set up: teammates sign in with their company account instead of passing invite codes.
- **Export the team’s activity** (admins, self-hosted team servers): work, pull requests and lesson decisions as a CSV file.
- **One “Needs you” list for all your teams:** work plans waiting for your answer are listed with your waiting sessions, each with its team.
- **Ask a teammate to review** a session's pull request (self-hosted team servers; update the server). It appears on their Overview with a notification.
- **See what a session was given:** a session with shared lessons shows their number; press it to read them.
- **Phone ping** (Settings, Notifications; off by default): a short message to your own ntfy or Slack webhook when a session needs you, finishes or stops.
- **While you were away:** after an hour or more, Overview lists what waits for you, what finished and what failed. A dot on Overview says there is something.
- **Dialogs and pop-ups close as smoothly as they open,** and empty lists all look the same.
- **Dropdown arrows are no longer clipped** by the field's rounded border.
- **Tools tabs share one layout,** so switching no longer moves the title, tabs or content around.
- **The task queue and notifications unfold** from their buttons and fold back, instead of popping up.
- **Slack digest, opt-in:** set `SLACK_WEBHOOK_URL` on the team server for one message a day. Update the server to get it. [docs/events.md](docs/events.md#slack-digest)
- **Review without leaving:** comment on lines in **Changes** and send them to the agent, **Discard** a file's uncommitted changes (with **Undo**), and jump to the next session that needs you (`⇧⌘J`).
- **A simpler first run:** the start screen shows only what stands between you and a first session, with optional tools folded away, and the first **New session** asks for less.
- **Simpler Tools:** ideas, team tools and token savers are together under **Tools → Advanced**. Tools opens on Lesson review.
- **New teams are no longer offered on Supabase.** Teams already there keep working and can still be joined.

## 0.15.0

- **Session rows say their state in words** (Working, Needs you, Done, Stopped) under the title, which now has the whole
  width. The count beside the logo says how many need you.
- **Overview looks like what it is**, a panel you show or hide, so it no longer seems selected alongside Sessions or Tools.
- **First run:** the setup list says which tools are optional, and New session offers **Choose a folder…** until you have a
  project.
- **Fix:** in a short window, New session's and other dialogs' buttons scrolled out of view.
- **Fix:** the Task queue showed a task as running while its session was waiting for you.
- **Fix:** the keyboard focus ring did not show on many buttons, such as the Settings menu and New session's tabs.
- **Teammates' sessions** say Working or Waiting in words, like your own, and one running in Claude Code on the web is marked **web**.
- **Short windows** give the sidebar's height back to the session list, and the Task queue bar stays on one line.
- The session's time line says what each figure is; Tools keeps its tab names on one line and its pages one width.
- **Fix:** the task queue's bar left the sidebar on Tools and on the full-window Overview. It now stays on every view.
- **Claude in the browser:** **Team → your team → Connect agents outside AgentDeck** now sets a project up for Claude Code on the web
  (its sessions show in the team with their state, and use its lessons) and gives the steps to add the team to claude.ai as
  a custom connector. Your team server has to be on a public HTTPS address. [docs/browser.md](docs/browser.md)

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

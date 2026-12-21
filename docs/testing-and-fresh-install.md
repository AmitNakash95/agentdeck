# Test coverage and fresh-install log

## Coverage (`npm run test:coverage`)

Scope is what the unit tests are meant to reach: `src/main/**`, `src/shared/**` and the four dialogs
(`Confirm`, `LearningDialog`, `Review`, `SettingsDialog`, `TeamDialog`). Entry points and thin glue are covered by
`npm run smoke`, `npm run smoke:app` and `npm run test:team` instead and are excluded
(`main/index.ts`, `menu.ts`, `tray.ts`, `sessions.ts`, `kit.ts`, `agents.ts`, `team/ssh.ts`, `team/setup.ts`, `knowledge/mcp-main.ts`).

| | Before | After |
|---|---|---|
| Tests | 327 | 597 |
| Lines | 96.9% | 99.7% |
| Statements | 93.9% | 98.6% |
| Functions | 93.2% | 98.4% |
| Branches | 83.1% | 89.8% |

Thresholds in `vitest.config.mts` now fail the run below 98% lines, statements and functions and 88% branches.

Measured over all of `src` (including the files above), the honest figure before was 47.5% statements. Not covered by
unit tests, only by the smoke and Docker suites: `main/index.ts`, `sessions.ts`, `App.tsx` and most renderer screens,
`team/ssh.ts`, `team/setup.ts`. Not tested at all: the sign-in rate limit (429) on the team server, and the slow retry
path of `removeWorktree`.

New suites: settings (the `look` setting, hostile files), Confirm (type-to-confirm), Save learning dialog,
Settings tabs, Team dialog (creator, admin, member), team backends and the offline outbox (300 sessions, huge and
hostile lessons, bad tokens and invite codes), a fake team server for every route, and the Electron launch check
`scripts/e2e-app.mjs`. `npm run test:team` went from 140 to 195 checks: an upgrade check (an old database without the roles column keeps its members), role rules (`POST /v1/members/role`: creator
vs admin vs member), bad input on every route, 413 on a huge body, removed admins locked out.
Suggested lessons add a "review" block there: the creator can let every member approve (`POST /v1/settings/review`, default `admin`, creator only, an unknown value is 400), a member's approval is logged under their own name, and closing it again stops them. The Overview badge and the policy screen are covered in `Review.test.tsx` and `TeamDialog.screens.test.tsx`.

## Bugs found by the new tests

- The team server answered 500 for an id that is not a uuid; it now answers 400.
- Saving a learning twice with Cmd/Ctrl+Enter during a save filed two copies.
- `Teams.join` threw instead of rejecting.
- `server/setup.sh` used the Docker project name `agentdeck` and port 8787, so running it from a second clone took over
  a running server. It now takes `AGENTDECK_PROJECT` and `PORT`.
- A local-only server (the default) produced invite codes with the LAN address, which nothing listens on, so even the
  same computer could not join. The invite now checks the LAN address answers and otherwise keeps the address in use.

## Fresh-install run

Clean `git clone`, no `node_modules`, Node 22.24 through `npx -p node@22`, npm 11.19, throwaway `AGENTDECK_HOME`.

| Step | Result |
|---|---|
| `npm install` | OK. npm 11 prints "install scripts not covered" for node-pty, fsevents, electron-winstaller; the project `postinstall` rebuilds node-pty, so nothing to do |
| `npm run typecheck`, `npm test` | OK |
| `npm run build` | OK (one renderer chunk is about 1.2 MB: a warning only) |
| `CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist` | OK, unsigned app in `dist/mac-arm64` |
| `rm -rf node_modules && npm ci` | OK (needed the lockfile fix in #16) |
| `server/setup.sh` (Docker) | OK, prints the admin invite code |
| Create team, join as creator, invite, join with the code, make admin, demote | OK after the invite fix above |
| `npm audit` | Was 12 findings, all in dev-only build tooling (`tar`, `glob`, `minimatch`). Now 0: npm `overrides` in `package.json` move `tar` and `node-gyp` (together: tar 8 alone breaks node-gyp on Linux), the electron-builder `minimatch` edges, and `@electron/asar` (which brings a patched `glob`) to fixed versions. Verified by building on macOS and in a clean Linux container. CI audits production dependencies |

Needs the owner: GitHub Actions fails on a billing error before any step runs (CI is verified locally with
`dk ci-local`); a signed and notarized macOS build needs a Developer ID certificate; Windows and Linux installers were
not built here.

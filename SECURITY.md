# Security policy

## Reporting a vulnerability

Please **do not open a public issue**. Report privately through GitHub:
**Security → Report a vulnerability** on this repository ([private advisory form](https://github.com/AmitNakash95/agentdeck/security/advisories/new)).

Include what you found, how to reproduce it, and the impact you expect. You'll get an acknowledgement within 3 business days and a
fix or mitigation plan within 14 days for confirmed issues. We credit reporters in the advisory unless you prefer otherwise.

## Supported versions

Security fixes go into the latest release on `main`.

## How AgentDeck protects you

| Area | What we do |
|---|---|
| Your code | Never uploaded by AgentDeck. Sessions are local git worktrees; agents talk only to their own providers, as in a terminal. |
| What a team shares | Session titles, branch names, status, and lessons you choose to save. Nothing else. |
| No telemetry | The app makes no network calls except to the team backends you add. |
| Tokens | Each member has a personal token, stored server-side only as a SHA-256 hash, compared in constant time, revocable at once. On your machine, team configs are written with mode `600`. |
| Server | Bearer auth on every route except `/health`, input length and type checks, parameterized SQL, non-root container, TLS to managed databases (`DATABASE_SSL`). Cloud deploys keep secrets in Secret Manager / Secrets Manager. |
| Desktop app | Electron with `contextIsolation`, `sandbox`, no `nodeIntegration`, a strict Content-Security-Policy, no new windows, no navigation away from the app. |
| Supply chain | Exact dependency pins and lockfiles, Dependabot, CodeQL, Trivy (dependencies, IaC, container image), gitleaks over the full history, npm audit, zizmor for workflows, OpenSSF Scorecard. GitHub Actions are pinned to commit SHAs with least-privilege permissions. |

## Things to know

- Anyone holding a team token (or an invite code, which contains one) can read and write that team's lessons and status. Share
  invites privately; remove members you no longer trust.
- A team server on your own computer is reachable on your network over plain HTTP. Use the cloud options (HTTPS) beyond a
  trusted office network.
- A Supabase team uses one shared key for everyone; rotate it in Supabase to remove someone.

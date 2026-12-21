# Contributing to AgentDeck

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Set up

```bash
git clone https://github.com/AmitNakash95/agentdeck && cd agentdeck
npm ci          # also rebuilds node-pty for Electron
npm run dev
```

You need Node 22+, git, and a C++ toolchain for `node-pty`: Xcode Command Line Tools (macOS), `build-essential` and
`python3` (Linux), or Visual Studio Build Tools with "Desktop development with C++" (Windows).

## Before you open a pull request

```bash
npm run check       # type check + unit tests
npm run smoke       # real git worktrees and terminals
npm run smoke:app   # launches the built app: Settings tabs, the look setting, no uncaught errors
npm run coverage:badge # same, and refreshes the README badge (commit docs/coverage-badge.svg)
npm run test:coverage  # unit tests with coverage; fails below 98% lines, statements and functions
npm run test:team   # team storage, invites, MCP, multiple teams (needs Docker)
```

- Keep pull requests focused; one change per PR.
- Every bug fix comes with a test that fails without the fix.
- Keep the README, the docs and the CHANGELOG true: a change to what the app does updates them in the same pull request.
- Lessons are always saved to the project's primary store (this computer, or the team's server or cloud). Optional features, such as the knowledge vault, may add copies and never replace it.
- Pin new dependencies to an exact version (`npm install --save-exact`) and explain why they are needed.
- No telemetry, no new network calls outside the team backends the user adds.
- UI text: short, plain, specific. Say what will happen, not what the code does.

## Where things are

See "Under the hood" in the [README](README.md#under-the-hood).

By contributing you agree that your contributions are licensed under the MIT License, and you agree to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

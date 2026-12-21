# OpenSSF Best Practices badge: answers for AgentDeck

Copy-and-paste answers for the **Passing** level at <https://www.bestpractices.dev/en/projects/new>
(sign in with GitHub, add `https://github.com/AmitNakash95/agentdeck`). Each answer points at something in this
repository, so a reviewer can check it. Items marked **check** depend on a setting only the repository owner can see.

Base URL for links below: `https://github.com/AmitNakash95/agentdeck`.

## Basics

| Criterion | Answer | Evidence |
|---|---|---|
| Project description | Met | README: "Why AgentDeck?" |
| How to obtain, give feedback, contribute | Met | README (Quick start), `CONTRIBUTING.md`, issue templates in `.github/ISSUE_TEMPLATE/` |
| Contribution requirements | Met | `CONTRIBUTING.md`: "Before you open a pull request", pinned dependencies, a test with every bug fix |
| FLOSS license | Met | MIT, `LICENSE` |
| License in a standard location | Met | `LICENSE` at the repository root |
| Documentation of basic functionality and interface | Met | README (Features, Quick start, Play as a team) |
| External interface reference | Met | README (Connect remote agents over MCP, Under the hood), `docs/testing-and-fresh-install.md` |
| Project site uses HTTPS | Met | The GitHub repository page |
| Discussion mechanism | Met | GitHub Issues (searchable, URL-addressable, no proprietary client needed) |
| Documentation in English | Met | All docs are English |

## Change control

| Criterion | Answer | Evidence |
|---|---|---|
| Public version-controlled source | Met | `https://github.com/AmitNakash95/agentdeck` (git) |
| Tracks interim versions | Met | Every change is a commit on a pull request |
| Unique version numbering | Met | Semantic versions in `package.json`; a release workflow refuses a tag that does not match |
| Git tag for each release | Met | Tags `v0.1.0-rc.N`, `v0.1.0` on the release commit |
| Release notes | Met | `CHANGELOG.md` and the GitHub release page |
| Release notes identify fixed vulnerabilities | N/A | No CVE-assigned vulnerability has been fixed yet; `SECURITY.md` says advisories are published and credited |

## Reporting

| Criterion | Answer | Evidence |
|---|---|---|
| Bug-reporting process | Met | Issue forms in `.github/ISSUE_TEMPLATE/bug_report.yml` |
| Issue tracker | Met | GitHub Issues |
| Respond to bug reports | Met | Maintainer triages issues; commit history shows fixes |
| Responds to enhancement requests | Met | `feature_request.yml`; PRs welcome |
| Public archive of reports | Met | GitHub Issues are public and searchable |
| Vulnerability reporting process published | Met | `SECURITY.md` ("Reporting a vulnerability") |
| Private vulnerability reporting | Met | GitHub private advisory form linked from `SECURITY.md` (**check** that "Private vulnerability reporting" is on under Settings, Code security) |
| Initial response within 14 days | Met | `SECURITY.md` promises 3 business days |

## Quality

| Criterion | Answer | Evidence |
|---|---|---|
| Working build system | Met | `npm run build`, `npm run dist` (electron-vite, electron-builder); the release workflow builds macOS, Linux and Windows |
| Common build tools | Met | npm scripts and Docker for the server |
| Automated test suite as FLOSS | Met | vitest (MIT) in `src/**/*.test.ts`, plus `npm run test:team` against real Postgres in Docker |
| Standard way to invoke tests | Met | `npm test`, `npm run check`, documented in `CONTRIBUTING.md` |
| Tests cover most code | Met | Unit coverage is held at 98% lines, statements and functions by CI (`vitest.config.mts`); badge in README |
| Continuous integration | Met | `.github/workflows/ci.yml` on macOS, Ubuntu and Windows for every PR |
| Tests added for new functionality | Met | Policy in `CONTRIBUTING.md` and the pull request template ("A test that fails without this change"); the coverage threshold fails CI when new code goes untested |
| Compiler warnings and strict mode | Met | TypeScript `strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride` in `tsconfig.json`; `npm run typecheck` fails CI |

## Security

| Criterion | Answer | Evidence |
|---|---|---|
| Developer knows secure design | Met | `SECURITY.md` ("How AgentDeck protects you"): least privilege, input validation, Electron sandbox and CSP, hashed tokens |
| Developer knows common vulnerabilities | Met | Same document; CodeQL, Trivy, gitleaks and zizmor run on every PR (`.github/workflows/security.yml`) |
| Uses only publicly reviewed, standard crypto | Met | Node `crypto` (SHA-256, constant-time compare); TLS for managed databases and cloud deploys; no custom crypto |
| No home-grown crypto algorithms | Met | See above |
| Uses crypto for password or token storage safely | Met | Tokens stored server-side only as SHA-256 hashes (tokens are random, not passwords) |
| Delivery resists man-in-the-middle attacks | Met | Releases are served over HTTPS from GitHub; `SHA256SUMS.txt` is signed with Sigstore and releases carry build provenance (`docs/RELEASING.md`, "Verifying a download") |
| Publicly known vulnerabilities fixed within 60 days | Met | Dependabot weekly and `npm audit` on production dependencies in CI (currently 0 vulnerabilities); none remain, including the build-only tooling (npm overrides move `tar`, `node-gyp`, `minimatch` and `@electron/asar` to patched versions) |
| No unfixed critical vulnerabilities | Met | `npm audit` is clean for production dependencies |
| Secrets not leaked | Met | gitleaks over the full history in CI; GitHub secret scanning and push protection (**check** they are on under Settings, Code security) |

## Analysis

| Criterion | Answer | Evidence |
|---|---|---|
| Static code analysis applied | Met | CodeQL on every PR and on `main`; TypeScript strict mode; zizmor for workflows; Trivy for IaC and images |
| Fix medium or higher static-analysis findings | Met | CodeQL results appear under Security, Code scanning; alerts are reviewed in the Security tab |
| Dynamic analysis | Met | Property-based tests with fast-check (`src/main/properties.test.ts`) and end-to-end runs of the built app (`npm run smoke:app`, `npm run test:team`) |
| Runtime assertions in dynamic analysis | Met | The server and app validate inputs at run time; tests assert on invalid input |

## After you get the badge

Add this to the README header next to the other badges, replacing `NNNN` with the project number the site gives you:

```markdown
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/NNNN/badge)](https://www.bestpractices.dev/projects/NNNN)
```

Scorecard's "CII-Best-Practices" check reads the badge level on its next weekly run (Passing scores 5,
Silver 7, Gold 10).

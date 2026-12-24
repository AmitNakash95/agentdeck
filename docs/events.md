# Work events, ticket claims and agents outside AgentDeck

For a self-hosted team server (Docker, Google Cloud, AWS or Railway). Supabase teams share ticket ids with presence but have no claims or events.

## Ticket claims

A session started from a ticket claims it: one person per ticket, the first one wins. Teammates see **… is on it** in Tickets and can still start; it is a warning, not a lock. A claim stays while the session is live and after it stops. It is released when the session is archived or hidden from the team, and lapses after 24 hours with no live session. Releasing a ticket you are still working on lasts only until your next check-in.

- `GET /v1/claims`: live claims (`ticket`, `repo`, `user`, `session`, `mine`, `claimedAt`, `renewedAt`).
- `POST /v1/claims/release` with `{"ticket": "ENG-12"}` or `{"session": "<id>"}`: your own claims; an admin can release anyone's.

All requests take `Authorization: Bearer <token>`, the same member or admin token the app uses.

## Events

`GET /v1/events?after=<seq>&limit=<1-1000>` returns `{"version": 1, "events": [...], "next": <seq>}`, oldest first. Keep `next` and pass it as `after`. Add `ticket=ENG-12` for one ticket's history.

| Field | |
|---|---|
| `seq`, `at` | Order and time |
| `type` | `session.started`, `session.status`, `session.ended`, `ticket.claimed`, `ticket.released` |
| `repo`, `user`, `session`, `agent` | Who and where |
| `status` | `running`, `waiting` or `exited`, when known |
| `tickets` | Linear ids or GitHub issues, when the session has any |

Events carry no free text: no titles, branch names, prompts, replies or code. Within version 1, fields are only added. A session that disappears without saying so (a closed laptop) has no `session.ended`.

### Webhook

Set `WEBHOOK_URL` (and `WEBHOOK_SECRET`) on the server to receive each event as `{"version": 1, "events": [event]}`. With a secret, `x-agentdeck-signature: sha256=<HMAC-SHA256 of the body>` lets you check it came from your server. Delivery is tried once; catch up with `GET /v1/events`.

## Agents outside AgentDeck

[`server/reporter.mjs`](../server/reporter.mjs) is a hook script (Node 18 or newer, nothing to install) that lists a Claude Code or Codex session on the team while it runs, without the agent doing anything. Copy it anywhere and set:

| Variable | |
|---|---|
| `AGENTDECK_URL`, `AGENTDECK_TOKEN` | Your team server and your member token. Without them it does nothing. |
| `AGENTDECK_TICKET` | Optional. Otherwise a Linear id at the start of a branch name part (`dana/eng-12-fix`) is used. |
| `AGENTDECK_USER` | Only with the admin token: the name to show. |

It sends the repository, branch, computer name, agent, state and ticket id. It never sends prompts, replies or code, and it does nothing inside sessions AgentDeck started. When a session starts on a ticket someone else has, the agent is told.

**Claude Code**, in `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10 }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs" }] }]
  }
}
```

**Codex**, in `~/.codex/hooks.json`: the same structure with `node ~/agentdeck/reporter.mjs codex` as the command. Then trust the hooks with `/hooks` in Codex.

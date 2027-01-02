# Work events, ticket claims and agents outside AgentDeck

Self-hosted team servers (Docker, Google Cloud, AWS, Railway) offer the HTTP API below. [Supabase teams](#supabase-teams) have the same claims and events through Supabase itself. Update the server (re-run its setup or deploy script) or run `supabase/schema.sql` again.

## Ticket claims

A session started from a ticket claims it: one person per ticket, the first one wins. Teammates see **… is on it** in Tickets and can still start; it is a warning, not a lock. A claim stays while the session is live and after it stops. It is released when the session is archived or hidden from the team, and lapses after 24 hours with no live session. Releasing a ticket you are still working on lasts only until your next check-in. Where a service decides which repositories each person sees, a GitHub issue of a repository they do not see is not claimed for them. In Tickets, an admin (on Supabase, any member) can release a teammate's claim with **Release claim**.

- `GET /v1/claims`: live claims (`ticket`, `repo`, `user`, `session`, `mine`, `claimedAt`, `renewedAt`).
- `POST /v1/claims/release` with `{"ticket": "ENG-12"}` or `{"session": "<id>"}`: your own claims; an admin can release anyone's.

All requests take `Authorization: Bearer <token>`, the same member or admin token the app uses.

### A read-only token for another tool

A tool that only follows the work needs no member's token. An admin makes one that reads `GET /v1/claims` and `GET /v1/events` and nothing else, and can revoke every such token at once:

```bash
curl -X POST "$AGENTDECK_URL/v1/feed-token" -H "Authorization: Bearer $ADMIN_TOKEN" -d '{"name":"reports"}'
curl -X DELETE "$AGENTDECK_URL/v1/feed-token" -H "Authorization: Bearer $ADMIN_TOKEN"
```

It runs out after 90 days (`FEED_TOKEN_DAYS`). Like agent tokens, it also stops working when the member who made it is removed, or the admin token it was made with is changed.

## Events

`GET /v1/events?after=<seq>&limit=<1-1000>` returns `{"version": 1, "events": [...], "next": <seq>, "latest": <seq>}`, oldest first. Keep `next` and pass it as `after`. `latest` is the newest number on the server: if it is below the one you kept, the database was restored or replaced, so start again from `after=0`. Add `ticket=ENG-12` for one ticket's history.

A server set to [keep activity history for a set time](hosting.md#activity-history) deletes older events, so numbers can be missing: go on from `next` as before. The newest event is always kept.

| Field | |
|---|---|
| `seq`, `at` | Order and time |
| `type` | `session.started`, `session.status`, `session.ended`, `ticket.claimed`, `ticket.released`, `pr.updated`, `lessons.given`, `lesson.marked`. Ignore types you don't know |
| `repo`, `user`, `session`, `agent` | Who and where |
| `status` | `running`, `waiting` or `exited`, when known |
| `reason` | Why a session is `waiting`, when its agent says: `approval`, `question`, `error`, `access` (a login, permission or secret is missing), `checks` (tests or CI are failing) or `dependency` (waiting for other work). Left out otherwise, and gone once it runs again. A change of reason is a `session.status` event. More values may be added: ignore one you don't know |
| `model` | The model the session uses, such as `claude-opus-5-6`, when its agent says. Left out when unknown. A switch is a `session.status` event |
| `tickets` | Linear ids or GitHub issues, when the session has any |
| `pr` | On `pr.updated`: `number`, `state`, `checks` |
| `lessons`, `mark` | On `lessons.given` and `lesson.marked`: lesson ids, and `helped`, `not_needed` or `wrong`. A mark names no person or session |

Events carry no free text: no titles, branch names, prompts, replies or code. Within version 1, fields are only added. A session that disappears without saying so (a closed laptop) has no `session.ended`.

### Webhook

Set `WEBHOOK_URL` (and `WEBHOOK_SECRET`) on the server to receive each event as `{"version": 1, "events": [event]}`. With a secret, `x-agentdeck-signature: sha256=<HMAC-SHA256 of the body>` lets you check it came from your server. Delivery is tried once; catch up with `GET /v1/events`.

## Slack digest

Off by default. One message a day to a Slack channel: the tickets worked on in the last 24 hours, pull requests merged and open, who is being waited for right now, and how many suggested lessons wait for review. It carries ticket ids, counts and, only beside a session waiting for that person, their name. No titles, branches, prompts or code, and no per-person totals. A day with nothing to say sends nothing.

1. In Slack, create an [incoming webhook](https://api.slack.com/messaging/webhooks) for the channel.
2. Add to `server/.env` (on the computer that runs the server):

   ```
   SLACK_WEBHOOK_URL=https://hooks.slack.com/services/…
   SLACK_DIGEST_HOUR=6
   ```

3. Run `docker compose -p agentdeck up -d --build --wait` in `server/`.

`SLACK_DIGEST_HOUR` is the hour in **UTC** (0 to 23, default 6). If the server starts later in the day, the day's digest is sent then. Remove the address to turn it off. Keep the address secret: anyone who has it can post to the channel. On Railway, set the two variables on the service. The Google Cloud and AWS scripts do not set them, and a server that sleeps when idle sends only when something wakes it. Supabase teams have no digest.

## Lessons

A lesson is text about one repository. It can also say a `title`, a `source` (an https address), the `commit` and `checkedOn` day it was true, more `repos`, and `topics`: with topics it is given only to work whose ticket id or branch name has one of those words. Edit a lesson on the Review screen to set them.

A session on a ticket gets up to 8 approved lessons that fit, once: the hook reporter adds them to the agent's context, and the MCP tool `start_session` returns them. The agent says what each was worth with `mark_lesson` (or `POST /v1/lessons/mark`); a lesson called wrong shows on the Review screen until someone says it is right. A feed token can also read approved lessons (`GET /v1/learnings?repo=…`).

## Supabase teams

The database records claims and events itself. Read them with the project key:

- `GET /rest/v1/ticket_claims` (live ones have `renewed_at` within 24 hours); `DELETE /rest/v1/ticket_claims?ticket=eq.ENG-12` releases one.
- `GET /rest/v1/work_events?seq=gt.<last seen>&order=seq`: the same types and fields as above, with `user_name` for `user` (no `reason`: nothing that knows it can list a session on Supabase). The key cannot write or change events.

For a webhook, add a Supabase Database Webhook on inserts into `work_events`. There are no members on Supabase: everyone holds the same key, so anyone can release any claim. The hook script below needs a team server.

## Agents outside AgentDeck

For Claude Code on the web, AgentDeck writes this setup into a project for you: see [Claude in the browser](browser.md).

Set `AGENTDECK_TOKEN` to the token in the team screen's **Connect agents outside AgentDeck** command, not your own.

[`server/reporter.mjs`](../server/reporter.mjs) is a hook script (Node 18 or newer, nothing to install) that lists a Claude Code or Codex session on the team while it runs, without the agent doing anything. Copy it anywhere and set:

| Variable | |
|---|---|
| `AGENTDECK_URL`, `AGENTDECK_TOKEN` | Your team server and an agent token. Without them it does nothing. |
| `AGENTDECK_TICKET` | Optional. Otherwise a Linear id at the start of a branch name part (`dana/eng-12-fix`) is used. |
| `AGENTDECK_ONLY_PICKED` | Optional. Set to `1` to report only sessions whose ticket you named (below). Nothing is sent about any other. |
| `AGENTDECK_TOKENS` | Optional. Set to `1` to share token counts for sessions whose ticket you named. |
| `AGENTDECK_USER` | Only with the admin token: the name to show. |

**Naming a ticket.** Type `agentdeck pick ENG-12` (or `owner/name#12`) as the first line of a message, and `agentdeck drop` to take it back. It wins over `AGENTDECK_TICKET` and the branch name, and lasts for that session. The hook reads the line on your computer; no message is sent. A session with a named ticket has an id that starts `picked-`; every other one starts `hook-`.

**Token counts.** With `AGENTDECK_TOKENS=1`, when the agent stops the hook adds up what the session's own record says each model used (from the moment you picked the ticket) and sends those numbers and the model names, nothing else. The [board](board.md) shows them to you per ticket, and to others only in totals large enough not to point at a person.

**Why it waits.** A permission request is `approval`; Claude Code's question tool or an MCP server asking for input is `question`; a turn ended by an API error is `error`. A finished turn has no reason. Codex only reports `approval`. No hook can tell `access`, `checks` or `dependency`: only an agent connected over MCP says those.

It sends the repository, branch, computer name, agent, state, that reason, the model and ticket id. The model comes from the hook's input (Claude Code 2.1.345 or later, and Codex); `PostModelSwitch` picks up a switch. It never sends prompts, replies or code, and it does nothing inside sessions AgentDeck started. When a session starts on a ticket someone else has, the agent is told.

**Claude Code**, in `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10 }] }],
    "PreToolUse": [{ "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "Elicitation": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "StopFailure": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "PostModelSwitch": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10 }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs", "timeout": 10, "async": true }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "node ~/agentdeck/reporter.mjs" }] }]
  }
}
```

**Codex**, in `~/.codex/hooks.json`: the same structure with `node ~/agentdeck/reporter.mjs codex` as the command, without `PreToolUse`, `Elicitation`, `StopFailure` and `PostModelSwitch`. Then trust the hooks with `/hooks` in Codex.

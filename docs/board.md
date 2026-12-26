# The team board

A self-hosted team server (Docker, Google Cloud, AWS, Railway) serves a board in the browser. Nothing else to install:
update the server, then choose **Team → Open team board** in AgentDeck. Anyone with a member token or invite code can also
open `<server>/board` and paste it. Supabase teams don't have the board.

## What it shows

One card per ticket with activity in the last 30 days, in a column: **Needs a person** (its agents are waiting),
**Working**, **In review** (pull request open), **Merged**, and **No one on it** when there is something there. A card shows the repository, who holds the ticket, live
sessions, the pull request and its checks, and your own tokens. Click it for the ticket's history.

Only sessions started from a ticket (Linear or GitHub issue) and shared with the team appear. It shows no titles, branch
names, prompts, replies or code.

Pull request state comes from each person's AgentDeck, which reads it with their `gh`. It updates while their app runs.

Search by ticket, repository or person (press `/`), narrow to one repository or to **Only mine**, and see totals under
**Tokens**. It follows your system's light or dark appearance, or the one you pick, and works on a phone. It refreshes every
15 seconds; if the server cannot be reached it says so and keeps you signed in.

## Token counts

Off by default. Turn on **Share my token counts from ticket sessions** on the team screen; it applies to all your team
servers, and turning it off removes what you shared.

Sessions outside the app share theirs when the [hook reporter](events.md) has `AGENTDECK_TOKENS=1`. Unsetting it stops
new counts; to remove the ones already there, call `DELETE /v1/work/tokens` with your own member token.

| Who | Sees |
|---|---|
| You | Your own tokens on each ticket |
| Everyone, the admin included | Totals by repository and by model, for 5 or more tickets from 3 or more people |

No figure is shown next to a name. Three people rather than two, because with two your own count gives away the other's.
This is not a guarantee against someone comparing totals over time, and whoever runs the database can read every row.

## Sign-in

AgentDeck opens the board with a code that works once, for two minutes. The page exchanges it for a sign-in that can only
read the board and the event feed, lasts 12 hours and ends when the member is removed. Use HTTPS (the cloud deploys do) or
a network you trust, as for the app itself.

## For other tools

`GET /v1/board` returns what the page shows. [`GET /v1/events`](events.md) is the history.

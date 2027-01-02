# The team board

A self-hosted team server (Docker, Google Cloud, AWS, Railway) serves a board in the browser. Nothing else to install:
update the server, then choose **Team → Open team board** in AgentDeck. Anyone in the team can also
open `<server>/board` and sign in with an invite code, the admin code or a passkey. Supabase teams don't have the board.

The same page is the team's console, with **Lessons**, **People**, **Tokens**, **Settings** (admins only) and **Connect** beside the board: see
[Run a team this way](connect.md#run-a-team-this-way-admin).

## What it shows

One card per ticket with activity in the last 30 days, in a column: **Needs a person** (its agents are waiting),
**Working**, **In review** (pull request open), **Merged**, and **No one on it** when there is something there. A card shows the repository, who holds the ticket, live
sessions, the pull request and its checks, and your own tokens. Click it for the ticket's history.

A waiting session says why, when its agent does: for approval, for an answer, stopped on an error, missing access,
blocked by failing checks, or waiting for other work. Sessions running
inside AgentDeck do not say yet.

A ticket under Working or In review says **needs a person** when one of its agents waits beside another that works. The
ticket's panel lists everybody on it.

A live session also shows its model, when known.

Only sessions started from a ticket (Linear or GitHub issue) and shared with the team appear. It shows no titles, branch
names, prompts, replies or code.

A session’s pull request and token counts are taken only from the person whose app is listing that session.

Pull request state comes from each person's AgentDeck, which reads it with their `gh`. It updates while their app runs.

Choosing a person also shows their work whose session has ended. Search by ticket, repository or person (press `/`), narrow to one repository or to **Only mine**, and see totals under
**Tokens**. It follows your system's light or dark appearance, or the one you pick, and works on a phone. It refreshes every
15 seconds; if the server cannot be reached it says so and keeps you signed in. It shows the latest 500 tickets, and says
how many there are when there are more.

**Lessons** is read again every minute while it is open, and text you are editing stays. A decision is refused when somebody
else approved or rejected the lesson since you saw it; what you typed stays on screen until you discard it.
A long list of lessons is shown 100 at a time, with **Show more**; the search reads all of them.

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

`GET /v1/board` returns what the page shows; `ticketsTotal` counts every ticket, also those past the 500 sent. The Docker
server compresses answers to `GET` requests for callers that accept gzip, and answers 304 to an `If-None-Match` that names
the board's current `ETag`.

`POST /v1/learnings/decide` takes an optional `seenStatus` (`suggested`, `approved` or `rejected`, as the caller last saw
the lesson) and answers 409 when the lesson is no longer that. [`GET /v1/events`](events.md) is the history. A server can be set to [delete older history](hosting.md#activity-history); what the board shows (the last 30 days) is never affected.

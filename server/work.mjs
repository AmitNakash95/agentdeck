// Who is on which ticket, and what happened: claims (one person per ticket), and an append-only list of work events that
// other tools can read (GET /v1/events) or be sent (a webhook). Nothing here is free text: ids, names, states and times.
import { createHmac } from 'node:crypto'

/** Live sessions, and ticket claims, one member can have at once. */
export const MAX_LISTED = 200

/** A Linear ticket (ENG-12) or a GitHub issue (owner/name#12). */
export const TICKET = /^([A-Za-z][A-Za-z0-9_]{0,30}-\d{1,9}|[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,9})$/

/** A claim nobody's session has refreshed for this long is anyone's. */
export const CLAIM_HOURS = 24
const LIVE = `renewed_at > now() - interval '${CLAIM_HOURS} hours'`

/** The version of the event's shape. Fields are only ever added within a version. */
export const EVENTS_VERSION = 1

export const eventRow = (r) => ({
  seq: Number(r.seq),
  at: r.at.toISOString(),
  type: r.type,
  repo: r.repo,
  user: r.user_name,
  session: r.session,
  agent: r.agent,
  ...(r.status ? { status: r.status } : {}),
  ...(r.tickets.length ? { tickets: r.tickets } : {}),
  ...(r.pr ? { pr: r.pr } : {}),
  ...(r.lessons ? { lessons: r.lessons } : {}),
  ...(r.mark ? { mark: r.mark } : {})
})

export function work({ pool, webhookUrl, webhookSecret, send = fetch }) {
  /** Best effort: a consumer that was down catches up with GET /v1/events. */
  const deliver = (event) => {
    if (!webhookUrl) return
    const body = JSON.stringify({ version: EVENTS_VERSION, events: [event] })
    const signature = webhookSecret ? { 'x-agentdeck-signature': `sha256=${createHmac('sha256', webhookSecret).update(body).digest('hex')}` } : {}
    void Promise.resolve(send(webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...signature }, body, signal: AbortSignal.timeout(5000) })).then((r) => r?.body?.cancel()).catch((e) =>
      console.error('webhook:', e.message)
    )
  }

  async function record(type, { repo, user, session, agent, status = null, tickets = [], pr = null, lessons = null, mark = null }) {
    const { rows } = await pool.query(
      'insert into work_events (type, repo, user_name, session, agent, status, tickets, pr, lessons, mark) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *',
      [type, repo, user, session, agent, status, tickets, pr && JSON.stringify(pr), lessons, mark]
    )
    deliver(eventRow(rows[0]))
  }

  /** The first to claim a ticket holds it: someone else's live claim is left as it is. */
  async function claim(ticket, s) {
    // A limit on what one member can hold, so nobody can take every ticket number there is.
    const held = await pool.query(`select count(*)::int as n from ticket_claims where member = $1 and ticket <> $2 and ${LIVE}`, [s.member, ticket])
    if (held.rows[0].n >= MAX_LISTED) return
    const { rows } = await pool.query(
      `insert into ticket_claims (ticket, repo, member, user_name, session, agent) values ($1, $2, $3, $4, $5, $6)
       on conflict (ticket) do update set repo = $2, member = $3, user_name = $4, session = $5, agent = $6, renewed_at = now(),
         claimed_at = case when ticket_claims.member = $3 then ticket_claims.claimed_at else now() end
       where ticket_claims.member = $3 or not ticket_claims.${LIVE}
       returning claimed_at = now() as fresh`,
      [ticket, s.repo, s.member, s.user, s.session, s.agent]
    )
    if (rows[0]?.fresh) await record('ticket.claimed', { ...s, tickets: [ticket] })
  }

  return {
    record,

    /** A session was seen (new, or with `before` as the row it replaces): records what changed and claims its tickets. */
    async seen(s, before) {
      if (!before) await record('session.started', s)
      else if (before.status !== s.status || String(before.tickets) !== String(s.tickets)) await record('session.status', s)
      for (const t of s.tickets) await claim(t, s)
    },

    /** Presence rows that were just removed. */
    async ended(rows) {
      for (const r of rows) await record('session.ended', { repo: r.repo, user: r.user_name, session: r.id, agent: r.agent, tickets: r.tickets })
    },

    /** Gives up claims by ticket or by session: your own, or anyone's for an admin. */
    async release({ ticket, session }, member, isAdmin) {
      const { rows } = await pool.query(
        `delete from ticket_claims where (ticket = $1 or session = $2) and (member = $3 or $4) returning *`,
        [ticket ?? null, session ?? null, member, isAdmin]
      )
      for (const r of rows) await record('ticket.released', { repo: r.repo, user: r.user_name, session: r.session, agent: r.agent, tickets: [r.ticket] })
      return rows.length
    },

    /** How many live sessions one member has listed. */
    async listed(member) {
      const { rows } = await pool.query(`select count(*)::int as n from presence where owner = $1 and updated_at > now() - interval '2 minutes'`, [member])
      return rows[0].n
    },

    async claims(member) {
      const { rows } = await pool.query(`select * from ticket_claims where ${LIVE} order by claimed_at limit 5000`)
      return rows.map((r) => ({
        ticket: r.ticket,
        repo: r.repo,
        user: r.user_name,
        session: r.session,
        mine: r.member === member,
        claimedAt: r.claimed_at.toISOString(),
        renewedAt: r.renewed_at.toISOString()
      }))
    },

    /** Events after a number, oldest first; `ticket` narrows them to one ticket's history. */
    /** The newest event's number: lower than a reader's own place means this is another, or restored, database. */
    async latest() {
      const { rows } = await pool.query('select coalesce(max(seq), 0) as seq from work_events')
      return Number(rows[0].seq)
    },

    async events({ after = 0, limit = 500, ticket }) {
      const { rows } = await pool.query(
        `select * from work_events where seq > $1 and ($2::text is null or $2 = any(tickets)) order by seq limit $3`,
        [after, ticket ?? null, limit]
      )
      return rows.map(eventRow)
    }
  }
}

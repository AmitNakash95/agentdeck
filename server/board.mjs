// The team board (GET /board): who is on which ticket, where its pull request stands, and token totals. The app reports each
// ticket session here (PUT /v1/work), and the row stays after the session ends. Nothing is free text.
//
// Tokens: a person sees their own per ticket. Everyone else sees only totals for a repository or a model, and only when the
// group is at least MIN_TICKETS tickets from MIN_PEOPLE people: with two, your own figure would give you the other one.
import { createHash, randomBytes } from 'node:crypto'

export const MIN_TICKETS = 5
export const MIN_PEOPLE = 3
/** How far back the board looks. */
const DAYS = 30
const MAX_ROWS = 2000
const LINK_PREFIX = 'adl_'
export const BOARD_PREFIX = 'adb_'
const PR_STATES = new Set(['open', 'draft', 'merged', 'closed'])
const CHECKS = new Set(['pass', 'fail', 'pending', 'none'])
const COUNTS = ['input', 'output', 'cacheRead', 'cacheWrite']
const MODEL = /^\w[\w.:/@-]{0,99}$/

const sha256 = (t) => createHash('sha256').update(t).digest('hex')
const total = (t) => COUNTS.reduce((n, k) => n + t[k], 0)

/** Sums of `tokens` ({model: counts}) per key, keeping only groups too large to point at one person. */
export function groups(rows, keysOf) {
  const found = new Map()
  for (const r of rows) {
    for (const [key, tokens] of keysOf(r)) {
      const g = found.get(key) ?? { tickets: new Set(), people: new Set(), tokens: 0 }
      found.set(key, g)
      for (const t of r.tickets) g.tickets.add(t)
      g.people.add(r.member)
      g.tokens += tokens
    }
  }
  return [...found]
    .filter(([, g]) => g.tickets.size >= MIN_TICKETS && g.people.size >= MIN_PEOPLE)
    .map(([name, g]) => ({ name, tickets: g.tickets.size, tokens: g.tokens }))
    .sort((a, b) => b.tokens - a.tokens)
}

/** Where a ticket stands, from what is known about it. */
export function column({ pr, sessions, held }) {
  if (pr?.state === 'merged') return 'merged'
  if (pr?.state === 'open') return 'review'
  if (sessions.some((s) => s.status === 'running')) return 'working'
  if (sessions.length) return 'waiting'
  return held || pr?.state === 'draft' ? 'working' : 'idle'
}

export function board({ pool, log, body, HttpError, helpers, tokens: adminTokens }) {
  const { line, str, oneOf, tickets, acceptRepo, acceptedOnly, ownerOf, AGENTS } = helpers

  const count = (v) => {
    if (!Number.isInteger(v) || v < 0 || v > 1e12) throw new HttpError(400, 'invalid tokens')
    return v
  }
  const usage = (v) => {
    if (v === undefined || v === null) return null
    const models = Object.entries(typeof v === 'object' && !Array.isArray(v) ? v : { '': 0 })
    if (models.length > 20 || models.some(([m]) => !MODEL.test(m))) throw new HttpError(400, 'invalid tokens')
    return Object.fromEntries(models.map(([m, t]) => [m, Object.fromEntries(COUNTS.map((k) => [k, count(t?.[k])]))]))
  }
  const pull = (v) => {
    if (v === undefined || v === null) return null
    if (!Number.isInteger(v.number) || v.number < 1 || v.number > 1e9) throw new HttpError(400, 'invalid pr')
    return { number: v.number, state: oneOf(v.state, PR_STATES, 'pr state'), checks: oneOf(v.checks, CHECKS, 'pr checks') }
  }

  /** A sign-in for the board: a link code (once, 2 minutes) or the read-only session it is exchanged for (12 hours). */
  async function key(prefix, who, seconds) {
    const raw = prefix + randomBytes(32).toString('base64url')
    await pool.query('delete from board_keys where expires_at < now()')
    await pool.query(
      'insert into board_keys (hash, member_id, admin_hash, name, expires_at) values ($1, $2, $3, $4, now() + make_interval(secs => $5))',
      [sha256(raw), who.id ?? null, who.id ? null : who.adminHash, who.name, seconds]
    )
    return raw
  }

  /** Who a link code or board session belongs to; a link code works once. Null when it is not one of ours, or too old. */
  async function identify(raw) {
    const link = raw.startsWith(LINK_PREFIX)
    const { rows } = await pool.query(
      link ? 'delete from board_keys where hash = $1 and expires_at > now() returning *' : 'select * from board_keys where hash = $1 and expires_at > now()',
      [sha256(raw)]
    )
    const k = rows[0]
    if (!k) return null
    const who = { role: 'member', name: k.name, [link ? 'link' : 'board']: true }
    if (k.member_id) {
      const m = (await pool.query('select name from members where id = $1 and revoked_at is null', [k.member_id])).rows[0]
      return m ? { ...who, id: k.member_id, name: m.name } : null
    }
    // Made with the admin token: changing that token ends it.
    return adminTokens.some((t) => sha256(t) === k.admin_hash) ? { ...who, adminHash: k.admin_hash } : null
  }

  async function view(who) {
    const mine = ownerOf(who)
    const since = `now() - interval '${DAYS} days'`
    const [claims, live, reported, events] = await Promise.all([
      log.claims(mine),
      pool.query(`select * from presence where updated_at >= now() - interval '1 minute' and tickets <> '{}' limit 5000`).then((r) => r.rows),
      pool.query(`select * from session_work where updated_at >= ${since} order by updated_at limit 20000`).then((r) => r.rows),
      pool.query(`select repo, tickets, at from work_events where at >= ${since} and tickets <> '{}' order by seq desc limit 5000`).then((r) => r.rows)
    ])

    const found = new Map()
    const ticket = (name, repo, at) => {
      const t = found.get(name) ?? { ticket: name, repo, sessions: [], pr: null, holder: null, mine: 0, lastAt: 0 }
      found.set(name, t)
      t.lastAt = Math.max(t.lastAt, +at || 0)
      return t
    }
    for (const e of events) for (const name of e.tickets) ticket(name, e.repo, e.at)
    for (const r of reported) {
      for (const name of r.tickets) {
        const t = ticket(name, r.repo, r.updated_at)
        // Rows are oldest first, so the latest report of a pull request wins.
        if (r.pr) t.pr = r.pr
        if (r.member === mine && r.tokens) t.mine += Object.values(r.tokens).reduce((n, c) => n + total(c), 0)
      }
    }
    for (const p of live) for (const name of p.tickets) ticket(name, p.repo, p.updated_at).sessions.push({ user: p.user_name, agent: p.agent, status: p.status })
    for (const c of claims) ticket(c.ticket, c.repo, Date.parse(c.renewedAt)).holder = { user: c.user, mine: c.mine }

    const list = (await acceptedOnly([...found.values()], (t) => t.repo)).map((t) => ({
      ticket: t.ticket,
      repo: t.repo,
      column: column({ pr: t.pr, sessions: t.sessions, held: !!t.holder }),
      holder: t.holder,
      sessions: t.sessions,
      pr: t.pr,
      ...(t.mine ? { myTokens: t.mine } : {}),
      lastAt: new Date(t.lastAt).toISOString()
    }))
    const counted = await acceptedOnly(reported.filter((r) => r.tokens), (r) => r.repo)
    return {
      you: who.name,
      team: process.env.TEAM_NAME ?? 'AgentDeck team',
      days: DAYS,
      tickets: list.sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, 500),
      totals: {
        minTickets: MIN_TICKETS,
        minPeople: MIN_PEOPLE,
        repos: groups(counted, (r) => [[r.repo, Object.values(r.tokens).reduce((n, c) => n + total(c), 0)]]),
        models: groups(counted, (r) => Object.entries(r.tokens).map(([m, c]) => [m, total(c)]))
      }
    }
  }

  const routes = {
    'PUT /v1/work': async (req, _url, who) => {
      const rows = await body(req)
      if (!Array.isArray(rows) || rows.length > 500) throw new HttpError(400, 'expected an array of sessions')
      for (const p of rows) {
        const w = {
          session: str(p?.id, 'id', 64),
          repo: line(p.repo, 'repo'),
          user: who.role === 'admin' ? line(p.user, 'user', 200) : who.name,
          agent: oneOf(p.agent, AGENTS, 'agent'),
          tickets: tickets(p.tickets),
          // An agent's token shares its counts; where a pull request stands is for a person's sign-in to say.
          pr: who.agent ? null : pull(p.pr),
          tokens: usage(p.tokens)
        }
        // Only work on a ticket is kept.
        if (!w.tickets.length) continue
        await acceptRepo(w.repo)
        const member = ownerOf(who)
        const before = (await pool.query('select member, pr from session_work where session = $1', [w.session])).rows[0]
        if (before && before.member !== member) continue
        if (!before && (await pool.query('select count(*)::int as n from session_work where member = $1', [member])).rows[0].n >= MAX_ROWS) {
          await pool.query('delete from session_work where session = (select session from session_work where member = $1 order by updated_at limit 1)', [member])
        }
        await pool.query(
          `insert into session_work (session, repo, member, user_name, agent, tickets, pr, tokens) values ($1, $2, $3, $4, $5, $6, $7, $8)
           on conflict (session) do update set repo = $2, user_name = $4, agent = $5, tickets = $6, pr = $7, tokens = $8, updated_at = now()
           where session_work.member = $3`,
          [w.session, w.repo, member, w.user, w.agent, w.tickets, w.pr && JSON.stringify(w.pr), w.tokens && JSON.stringify(w.tokens)]
        )
        if (w.pr && JSON.stringify(before?.pr ?? null) !== JSON.stringify(w.pr)) await log.record('pr.updated', { ...w, pr: w.pr })
      }
      return { ok: true }
    },

    // Stopping sharing removes what you shared, not only what comes next.
    'DELETE /v1/work/tokens': async (_req, _url, who) => {
      await pool.query('update session_work set tokens = null where member = $1', [ownerOf(who)])
      return { ok: true }
    },

    'GET /v1/board': async (_req, _url, who) => view(who),

    // The admin token belongs to no member, so the owner's app says what its owner is called.
    'POST /v1/board/link': async (req, _url, who) => {
      const given = who.role === 'admin' ? (await body(req).catch(() => null))?.name : null
      return { code: await key(LINK_PREFIX, given ? { ...who, name: line(given, 'name', 200) } : who, 120) }
    },

    'POST /v1/board/session': async (_req, _url, who) => ({ token: await key(BOARD_PREFIX, who, 12 * 3600), name: who.name })
  }

  return { routes, identify, isKey: (raw) => raw.startsWith(LINK_PREFIX) || raw.startsWith(BOARD_PREFIX) }
}

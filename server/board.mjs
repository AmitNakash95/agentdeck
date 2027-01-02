// The team board (GET /board): who is on which ticket, where its pull request stands, and token totals. The app reports each
// ticket session here (PUT /v1/work), and the row stays after the session ends. Nothing is free text.
//
// Tokens: a person sees their own per ticket. Everyone else sees only totals for a repository or a model, and only when the
// group is at least MIN_TICKETS tickets from MIN_PEOPLE people: with two, your own figure would give you the other one.
import { createHash, randomBytes } from 'node:crypto'
import { inRules } from './repos.mjs'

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
// What the board reads, each a fixed text: see `inRules`. $4 is no tickets at all.
const LIVE = `select * from presence where updated_at >= now() - interval '1 minute' and tickets <> $4 and ${inRules(1)} limit 5000`
const REPORTED = `select * from session_work where updated_at >= now() - interval '${DAYS} days' and ${inRules(1)} order by updated_at limit 20000`
const EVENTS = `select repo, tickets, at from work_events where at >= now() - interval '${DAYS} days' and tickets <> $4 and ${inRules(1)} order by seq desc limit 5000`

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

export function board({ pool, log, body, HttpError, helpers, teamName = 'AgentDeck team', tokens: adminTokens, keyStands = async () => true, hostMembers = false }) {
  const { listedUnder, line, str, oneOf, tickets, acceptRepo, acceptedOnly, within, ownerOf, AGENTS } = helpers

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
      "insert into board_keys (hash, member_id, admin_hash, name, expires_at) values ($1, $2, $3, $4, now() + $5 * interval '1 second')",
      [sha256(raw), who.id ?? null, who.keyHash ?? who.adminHash ?? null, who.name, seconds]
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
      if (k.admin_hash && !(await keyStands(k.admin_hash))) return null
      const m = (await pool.query('select name from members where id = $1 and revoked_at is null', [k.member_id])).rows[0]
      return m ? { ...who, id: k.member_id, name: m.name, ...(k.admin_hash && { keyHash: k.admin_hash }) } : null
    }
    // Made with the admin token: changing that token ends it.
    return adminTokens.some((t) => sha256(t) === k.admin_hash) ? { ...who, adminHash: k.admin_hash } : null
  }

  async function view(who) {
    const mine = ownerOf(who)
    // Left out before anything is put together: one ticket can be worked on in a repository this person sees and in one they do not.
    const rowsFor = async (text, ...params) => acceptedOnly((await pool.query(text, [...(await within(who)), ...params])).rows, (r) => r.repo, who)
    const [claims, live, reported, events] = await Promise.all([
      log.claims(mine).then((rows) => acceptedOnly(rows, (c) => c.repo, who)),
      rowsFor(LIVE, []),
      rowsFor(REPORTED),
      rowsFor(EVENTS, [])
    ])

    const found = new Map()
    const ticket = (name, repo, at) => {
      const t = found.get(name) ?? { ticket: name, repo, sessions: [], people: new Set(), pr: null, holder: null, mine: 0, lastAt: 0 }
      found.set(name, t)
      t.lastAt = Math.max(t.lastAt, +at || 0)
      return t
    }
    for (const e of events) for (const name of e.tickets) ticket(name, e.repo, e.at)
    for (const r of reported) {
      for (const name of r.tickets) {
        const t = ticket(name, r.repo, r.updated_at)
        // Who worked on it, also once their session ended.
        t.people.add(r.user_name)
        // Rows are oldest first, so the latest report of a pull request wins.
        if (r.pr) t.pr = r.pr
        if (r.member === mine && r.tokens) t.mine += Object.values(r.tokens).reduce((n, c) => n + total(c), 0)
      }
    }
    for (const p of live) for (const name of p.tickets) ticket(name, p.repo, p.updated_at).sessions.push({ user: p.user_name, agent: p.agent, status: p.status, ...(p.reason && { reason: p.reason }), ...(p.model && { model: p.model }) })
    for (const c of claims) ticket(c.ticket, c.repo, Date.parse(c.renewedAt)).holder = { user: c.user, mine: c.mine }

    const list = [...found.values()].map((t) => ({
      ticket: t.ticket,
      repo: t.repo,
      column: column({ pr: t.pr, sessions: t.sessions, held: !!t.holder }),
      holder: t.holder,
      sessions: t.sessions,
      people: [...t.people].slice(-20),
      pr: t.pr,
      ...(t.mine ? { myTokens: t.mine } : {}),
      lastAt: new Date(t.lastAt).toISOString()
    }))
    const counted = reported.filter((r) => r.tokens)
    return {
      you: who.name,
      team: teamName,
      ...(hostMembers ? { hostMembers } : {}),
      days: DAYS,
      tickets: list.sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, 500),
      // How many there are, also those past the 500 sent.
      ticketsTotal: list.length,
      totals: {
        minTickets: MIN_TICKETS,
        minPeople: MIN_PEOPLE,
        repos: groups(counted, (r) => [[r.repo, Object.values(r.tokens).reduce((n, c) => n + total(c), 0)]]),
        models: groups(counted, (r) => Object.entries(r.tokens).map(([m, c]) => [m, total(c)]))
      }
    }
  }

  const wasListed = async (session, user) =>
    (await pool.query("select 1 as found from work_events where session = $1 and user_name = $2 and type in ('session.started', 'session.status') limit 1", [session, user])).rows.length > 0

  /** Signing out of a board view ends it. */
  const end = (raw) => pool.query('delete from board_keys where hash = $1', [sha256(raw)])

  const routes = {
    'PUT /v1/work': async (req, _url, who) => {
      const rows = await body(req)
      if (!Array.isArray(rows) || rows.length > 500) throw new HttpError(400, 'expected an array of sessions')
      for (const p of rows) {
        const w = {
          session: str(p?.id, 'id', 64),
          repo: line(p.repo, 'repo'),
          user: listedUnder(who, p.user),
          agent: oneOf(p.agent, AGENTS, 'agent'),
          tickets: tickets(p.tickets),
          // An agent's token shares its counts; where a pull request stands is for a person's sign-in to say.
          pr: who.agent ? null : pull(p.pr),
          tokens: usage(p.tokens)
        }
        // Only work on a ticket is kept.
        if (!w.tickets.length) continue
        await acceptRepo(w.repo, who)
        const member = ownerOf(who)
        // A session belongs to whoever is listing it (presence): nobody else reports its work, the admin included.
        const listed = (await pool.query('select owner from presence where id = $1', [w.session])).rows[0]?.owner
        if (listed && listed !== member) continue
        let before = (await pool.query('select member, user_name, pr from session_work where session = $1', [w.session])).rows[0]
        if (before && before.member !== member) {
          // Somebody else's report got here first. Whoever is listing the session takes it over, unless the one who made
          // it was listed under this id too: then it is their finished session, and it stays theirs.
          if (!listed || (await wasListed(w.session, before.user_name))) continue
          await pool.query('delete from session_work where session = $1 and member = $2', [w.session, before.member])
          before = undefined
        }
        if (!before && (await pool.query('select count(*)::int as n from session_work where member = $1', [member])).rows[0].n >= MAX_ROWS) {
          await pool.query('delete from session_work where session = (select session from session_work where member = $1 order by updated_at limit 1)', [member])
        }
        await pool.query(
          `insert into session_work (session, repo, member, user_name, agent, tickets, pr, tokens) values ($1, $2, $3, $4, $5, $6, $7, $8)
           on conflict (session) do update set repo = $2, user_name = $4, agent = $5, tickets = $6, pr = $7, tokens = $8, updated_at = now()
           where session_work.member = $3`,
          [w.session, w.repo, member, w.user, w.agent, w.tickets, w.pr && JSON.stringify(w.pr), w.tokens && JSON.stringify(w.tokens)]
        )
        // Field by field: a database may hand an object back with its keys in another order.
        if (w.pr && Object.entries(w.pr).some(([k, v]) => before?.pr?.[k] !== v)) await log.record('pr.updated', { ...w, member, pr: w.pr })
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

  return { routes, identify, end, isKey: (raw) => raw.startsWith(LINK_PREFIX) || raw.startsWith(BOARD_PREFIX) }
}

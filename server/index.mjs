// AgentDeck team server: shared learnings and live session presence for a team, on Postgres.
// Env: DATABASE_URL, TEAM_TOKEN (comma-separated for several), PORT (default 8787), DATABASE_SSL, DATABASE_POOL.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import pg from 'pg'

const { DATABASE_URL, TEAM_TOKEN, PORT = '8787' } = process.env
if (!DATABASE_URL || !TEAM_TOKEN) {
  console.error('DATABASE_URL and TEAM_TOKEN are required')
  process.exit(1)
}
const tokens = TEAM_TOKEN.split(',').map((t) => Buffer.from(t.trim())).filter((t) => t.length >= 16)
if (!tokens.length) {
  console.error('TEAM_TOKEN must be at least 16 characters')
  process.exit(1)
}

// DATABASE_SSL: unset = plain (Docker network, Cloud SQL socket); 'require' = encrypted (AWS RDS inside the VPC);
// 'verify' = encrypted and the server certificate checked against the system CAs.
const ssl = { require: { rejectUnauthorized: false }, verify: { rejectUnauthorized: true } }[process.env.DATABASE_SSL ?? '']
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: Number(process.env.DATABASE_POOL ?? 10), ssl })
await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))

const AGENTS = new Set(['claude', 'codex', 'gemini', 'shell'])
const STATUSES = new Set(['running', 'waiting', 'exited'])
const MAX_BODY = 1_000_000

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function authorized(req) {
  const given = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''))
  return tokens.some((t) => t.length === given.length && timingSafeEqual(t, given))
}

async function body(req) {
  let size = 0
  const chunks = []
  for await (const c of req) {
    size += c.length
    if (size > MAX_BODY) throw new HttpError(413, 'body too large')
    chunks.push(c)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

const str = (v, name, max = 500) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(400, `invalid ${name}`)
  return v
}
const oneOf = (v, set, name) => {
  if (!set.has(v)) throw new HttpError(400, `invalid ${name}`)
  return v
}
const time = (v, name) => {
  if (Number.isNaN(Date.parse(v))) throw new HttpError(400, `invalid ${name}`)
  return v
}

const learningRow = (r) => ({
  id: r.id,
  repo: r.repo,
  text: r.text,
  author: r.author,
  session: r.session,
  agent: r.agent,
  createdAt: r.created_at.toISOString()
})
const presenceRow = (r) => ({
  id: r.id,
  repo: r.repo,
  user: r.user_name,
  machine: r.machine,
  title: r.title,
  branch: r.branch,
  agent: r.agent,
  status: r.status,
  updatedAt: r.updated_at.toISOString()
})

const routes = {
  'GET /v1/whoami': async () => ({ ok: true }),

  'GET /v1/learnings': async (_req, url) => {
    const repo = str(url.searchParams.get('repo'), 'repo')
    const { rows } = await pool.query('select * from learnings where repo = $1 order by created_at limit 2000', [repo])
    return rows.map(learningRow)
  },

  'POST /v1/learnings': async (req) => {
    const l = await body(req)
    await pool.query(
      `insert into learnings (id, repo, text, author, session, agent, created_at)
       values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing`,
      [
        str(l.id, 'id', 64),
        str(l.repo, 'repo'),
        str(l.text, 'text', 4000),
        str(l.author, 'author', 200),
        str(l.session, 'session'),
        oneOf(l.agent, AGENTS, 'agent'),
        time(l.createdAt, 'createdAt')
      ]
    )
    return { ok: true }
  },

  'PUT /v1/presence': async (req) => {
    const rows = await body(req)
    if (!Array.isArray(rows) || rows.length > 500) throw new HttpError(400, 'expected an array of sessions')
    for (const p of rows) {
      await pool.query(
        `insert into presence (id, repo, user_name, machine, title, branch, agent, status, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now())
         on conflict (id) do update set repo = $2, user_name = $3, machine = $4, title = $5, branch = $6,
           agent = $7, status = $8, updated_at = now()`,
        [
          str(p.id, 'id', 64),
          str(p.repo, 'repo'),
          str(p.user, 'user', 200),
          str(p.machine, 'machine', 200),
          str(p.title, 'title'),
          str(p.branch, 'branch'),
          oneOf(p.agent, AGENTS, 'agent'),
          oneOf(p.status, STATUSES, 'status')
        ]
      )
    }
    return { ok: true }
  },

  'DELETE /v1/presence': async (req) => {
    const ids = await body(req)
    if (!Array.isArray(ids) || ids.some((i) => typeof i !== 'string')) throw new HttpError(400, 'expected an array of ids')
    await pool.query('delete from presence where id = any($1)', [ids])
    return { ok: true }
  },

  'GET /v1/presence': async (_req, url) => {
    const repos = url.searchParams.getAll('repo')
    const since = time(url.searchParams.get('since') ?? new Date(Date.now() - 60_000).toISOString(), 'since')
    if (!repos.length) return []
    const { rows } = await pool.query(
      'select * from presence where repo = any($1) and updated_at >= $2 order by updated_at desc limit 500',
      [repos, since]
    )
    return rows.map(presenceRow)
  }
}

// Rows nobody refreshed for a day are gone for good.
setInterval(() => void pool.query(`delete from presence where updated_at < now() - interval '1 day'`).catch(() => {}), 3_600_000)

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  try {
    if (url.pathname === '/health') return send(200, { ok: true })
    const route = routes[`${req.method} ${url.pathname}`]
    if (!route) return send(404, { error: 'not found' })
    if (!authorized(req)) return send(401, { error: 'invalid token' })
    send(200, await route(req, url))
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { error: e.message })
    console.error(e)
    send(500, { error: 'internal error' })
  }
}).listen(Number(PORT), () => console.log(`AgentDeck team server on :${PORT}`))

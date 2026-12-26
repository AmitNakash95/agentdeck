// AgentDeck team server: shared learnings and live session presence for a team, on Postgres.
// Env: DATABASE_URL, TEAM_TOKEN (admin token(s), comma-separated), TEAM_NAME (shown in the app), PORT (default 8787), DATABASE_SSL, DATABASE_POOL.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import pg from 'pg'
import { mcp } from './mcp.mjs'
import { normalizeRule, refusal, RepoRules, ruleSql } from './repos.mjs'
import { queueRoutes } from './queues.mjs'
import { agentRoutes, profileRoutes } from './agents.mjs'
import { MAX_LISTED, TICKET, work } from './work.mjs'
import { board } from './board.mjs'
import { ContextError, TEAM_SCOPE, contextInput, contextRow } from './context.mjs'
import { decisionRow, norm, record, verdict } from './review.mjs'
import { lessonMeta, lessonRoutes } from './lessons.mjs'
import { badValue, oneLine, pathsClash, requestUrl } from './input.mjs'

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
// A lost connection (the database restarting, a network drop) is logged, and the pool opens a new one: without these
// listeners Node treats it as an unhandled error and stops the server.
const lost = (e) => console.error('database connection lost:', e.message)
pool.on('error', lost)
pool.on('connect', (client) => client.on('error', lost))
await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
const repoRules = new RepoRules(pool)
/** Refuses a repository this team does not accept (403). */
async function acceptRepo(key) {
  if (!(await repoRules.accepts(key))) throw new HttpError(403, refusal(key))
}
/** Drops rows of repositories the team no longer accepts (written before its admin listed them). */
const acceptedOnly = async (rows, keyOf, applies = () => true) => {
  const rules = await repoRules.list()
  if (!rules.length) return rows
  const ok = await Promise.all(rows.map((r) => (applies(r) ? repoRules.accepts(keyOf(r)) : true)))
  return rows.filter((_, i) => ok[i])
}

const AGENTS = new Set(['claude', 'codex', 'gemini', 'shell', 'mcp'])
const STATUSES = new Set(['running', 'waiting', 'exited'])
const MAX_BODY = 1_000_000

/** Who may approve and reject suggested lessons: 'admin' (the default) or 'members'. Set by the team's creator. */
async function reviewBy() {
  const { rows } = await pool.query("select value from team_settings where key = 'review_by'")
  return rows[0]?.value === 'members' ? 'members' : 'admin'
}

/** Whether a lesson a person saves waits for somebody else, as an agent's does. Set by the team's creator. */
async function secondPerson() {
  const { rows } = await pool.query("select value from team_settings where key = 'second_person'")
  return rows[0]?.value === 'on'
}

/** A lesson's optional details as sent, or a 400 naming the bad one. */
async function metaOf(input) {
  const { meta, error } = lessonMeta(input)
  if (error) throw new HttpError(400, error)
  for (const repo of meta?.repos ?? []) await acceptRepo(repo)
  return meta
}

function admin(who, what = 'manage members') {
  if (who.role !== 'admin') throw new HttpError(403, `only the team admin can ${what}`)
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const sha256 = (t) => createHash('sha256').update(t).digest('hex')

/**
 * Failed sign-ins per client address: after 30 in a minute, further requests from it are refused for the rest of
 * that minute. A valid token is still accepted, so this slows noise rather than guessing: tokens are long and random. (Behind a proxy every client shares the proxy's address; the limit
 * is generous enough for a team.)
 */
const failures = new Map()
const FAIL_LIMIT = 30
function limited(req) {
  const f = failures.get(req.socket.remoteAddress)
  return !!f && f.until > Date.now() && f.count >= FAIL_LIMIT
}
function failed(req) {
  const ip = req.socket.remoteAddress
  const now = Date.now()
  const f = failures.get(ip)
  if (!f || f.until < now) failures.set(ip, { count: 1, until: now + 60_000 })
  else f.count++
  if (failures.size > 10_000) failures.clear()
}

/** Who owns a presence row: the member's id, or 'admin'. */
export const ownerOf = (who) => who.id ?? 'admin'

/** Admin tokens come from TEAM_TOKEN; members get their own tokens from an admin (stored hashed). */
async function identify(req) {
  const raw = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim()
  // A valid token always works: the limit below is only for wrong ones, so one bad client cannot lock out the others.
  const who = raw ? await lookup(raw) : null
  if (who) return who
  if (limited(req)) throw new HttpError(429, 'too many failed sign-ins; try again in a minute')
  failed(req)
  return null
}

async function lookup(raw) {
  const given = Buffer.from(raw)
  if (tokens.some((t) => t.length === given.length && timingSafeEqual(t, given))) return { role: 'admin', name: 'admin', owner: true, adminHash: sha256(raw) }
  if (teamBoard.isKey(raw)) return teamBoard.identify(raw)
  if (raw.startsWith(AGENT_PREFIX) || raw.startsWith(FEED_PREFIX)) return agent(raw)
  const { rows } = await pool.query('select id, name, role from members where token_hash = $1 and revoked_at is null', [sha256(raw)])
  return rows[0] ? { role: rows[0].role, name: rows[0].name, id: rows[0].id } : null
}

/**
 * An agent's token (see POST /v1/agent-token): its owner's name, never their rights, and only the routes in AGENT_ROUTES.
 * It stops working when the member is removed, or the admin token it was made with is changed.
 */
async function agent(raw) {
  const { rows } = await pool.query(
    'select a.member_id, a.admin_hash, a.kind, a.name as admin_name, m.name from agent_tokens a left join members m on m.id = a.member_id and m.revoked_at is null where a.token_hash = $1',
    [sha256(raw)]
  )
  const a = rows[0]
  if (!a) return null
  const scope = a.kind === 'feed' ? { feed: true } : { agent: true }
  if (a.member_id) return a.name ? { role: 'member', name: a.name, id: a.member_id, ...scope } : null
  return tokens.some((t) => sha256(t) === a.admin_hash) ? { role: 'member', name: a.admin_name, ...scope } : null
}

async function body(req) {
  let size = 0
  const chunks = []
  for await (const c of req) {
    size += c.length
    if (size > MAX_BODY) throw new HttpError(413, 'body too large')
    chunks.push(c)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
  // Every route takes an object or a list.
  if (data === null || typeof data !== 'object') throw new HttpError(400, 'invalid JSON')
  return data
}

const str = (v, name, max = 500) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(400, `invalid ${name}`)
  return v
}
/** A name or title, kept on one line. */
const line = (v, name, max = 500) => str(oneLine(str(v, name, max)), name, max)
/** An id the database stores as a uuid: anything else is the caller's mistake (400), never a database error (500). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uid = (v, name = 'id') => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, `invalid ${name}`)
  return v
}
/** Lessons per page when listing a whole team (backups). */
const LESSON_PAGE = 2000
const oneOf = (v, set, name) => {
  if (!set.has(v)) throw new HttpError(400, `invalid ${name}`)
  return v
}
const time = (v, name) => {
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new HttpError(400, `invalid ${name}`)
  return v
}

// No status key for an approved lesson: the same shape as before suggestions existed.
const learningRow = (r) => ({
  id: r.id,
  repo: r.repo,
  text: r.text,
  author: r.author,
  session: r.session,
  agent: r.agent,
  createdAt: r.created_at.toISOString(),
  ...(r.status ? { status: r.status } : {}),
  ...r.meta
})
const DECISION_KINDS = new Set(['suggested', 'saved', 'approved', 'edited', 'rejected', 'removed', 'decision'])
const presenceRow = (r) => ({
  id: r.id,
  repo: r.repo,
  user: r.user_name,
  machine: r.machine,
  title: r.title,
  branch: r.branch,
  agent: r.agent,
  status: r.status,
  updatedAt: r.updated_at.toISOString(),
  ...(r.tickets?.length ? { tickets: r.tickets } : {})
})

const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const SKILL_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
const SKILL_MAX_FILES = 40
const SKILL_MAX_CHARS = 400_000

/** A skill folder as sent: a name, a one-line description and its text files, SKILL.md among them. */
function skillInput(s) {
  const name = str(s?.name, 'name', 64)
  if (!SKILL_NAME.test(name)) throw new HttpError(400, 'name: lowercase letters, digits and dashes')
  const description = line(s?.description ?? '', 'description', 500)
  if (!Array.isArray(s?.files) || !s.files.length || s.files.length > SKILL_MAX_FILES) throw new HttpError(400, `files: 1 to ${SKILL_MAX_FILES}`)
  let chars = 0
  const files = s.files.map((f) => {
    const path = str(f?.path, 'path', 200)
    if (!SKILL_PATH.test(path) || path.split('/').some((p) => p.startsWith('.'))) throw new HttpError(400, `bad file path ${path}`)
    if (typeof f.content !== 'string') throw new HttpError(400, 'file content must be text')
    chars += f.content.length
    return { path, content: f.content }
  })
  if (chars > SKILL_MAX_CHARS) throw new HttpError(400, 'skill too large')
  if (!files.some((f) => f.path === 'SKILL.md')) throw new HttpError(400, 'a skill needs a SKILL.md')
  if (pathsClash(files.map((f) => f.path))) throw new HttpError(400, 'duplicate file paths')
  return { name, description, files }
}

const skillRow = (r) => ({
  id: r.id,
  name: r.name,
  description: r.description,
  files: r.files,
  author: r.author,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  decidedBy: r.decided_by ?? undefined,
  mine: undefined
})

const TOOL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
// The same deny list the tool drafts use: no fetch-and-run, no piping downloads into a shell.
const TOOL_DENY = /(curl|wget)[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b|\beval\s+"?\$\((curl|wget)/

function toolInput(t) {
  const type = t?.type === 'command' ? 'command' : t?.type === 'note' ? 'note' : null
  if (!type) throw new HttpError(400, 'type: command or note')
  const name = str(t?.name, 'name', 64)
  if (!TOOL_NAME.test(name)) throw new HttpError(400, 'name: lowercase letters, digits, dots, dashes and underscores')
  const content = str(t?.content, 'content', 100_000)
  if (type === 'command' && TOOL_DENY.test(content)) throw new HttpError(400, 'a command may not download and run code')
  return {
    type,
    name,
    content,
    description: line(t?.description ?? '', 'description', 500),
    repoKey: str(t?.repoKey, 'repoKey', 300),
    repoName: line(t?.repoName ?? '', 'repoName', 200)
  }
}

const toolRow = (r, who) => ({
  id: r.id,
  repoKey: r.repo_key,
  repoName: r.repo_name,
  type: r.type,
  name: r.name,
  description: r.description,
  content: r.content,
  sha256: r.sha256,
  author: r.author,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  decidedBy: r.decided_by ?? undefined,
  mine: r.author_id === ownerOf(who)
})

/** Two approvals at once would each miss the other's row and both stay approved: the second waits for the first. */
const oneAtATime = (c, what) => c.query('select pg_advisory_xact_lock(hashtext($1))', [`agentdeck:approve:${what}`])

/** Approving a tool replaces the approved one of the same name on that project, in one transaction. */
async function approveTool(id, by) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await oneAtATime(c, 'tool')
    const { rows } = await c.query("update team_tools set status = 'approved', decided_by = $2, decided_at = now() where id = $1 returning repo_key, name", [id, by])
    if (!rows[0]) throw new HttpError(404, 'no such tool')
    await c.query("update team_tools set status = 'superseded' where repo_key = $1 and name = $2 and status = 'approved' and id <> $3", [rows[0].repo_key, rows[0].name, id])
    await c.query('commit')
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}

/** Approving a set replaces the approved one of the same scope (the team, or one project), in one transaction. */
async function approveContext(id, by) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await oneAtATime(c, 'set')
    const { rows } = await c.query("update initial_context set status = 'approved', decided_by = $2, decided_at = now() where id = $1 returning scope", [id, by])
    if (!rows[0]) throw new HttpError(404, 'no such set')
    await c.query("update initial_context set status = 'superseded' where scope = $1 and status = 'approved' and id <> $2", [rows[0].scope, id])
    await c.query('commit')
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}

/** Approving a skill replaces the approved one of the same name, in one transaction. */
async function approveSkill(id, by) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await oneAtATime(c, 'skill')
    const { rows } = await c.query("update skills set status = 'approved', decided_by = $2, decided_at = now() where id = $1 returning name", [id, by])
    if (!rows[0]) throw new HttpError(404, 'no such skill')
    await c.query("update skills set status = 'superseded' where name = $1 and status = 'approved' and id <> $2", [rows[0].name, id])
    await c.query('commit')
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}

async function listSavers() {
  const { rows } = await pool.query('select id from team_savers order by id')
  return rows.map((r) => r.id)
}

const tickets = (v) => {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > 20 || v.some((t) => typeof t !== 'string' || !TICKET.test(t))) throw new HttpError(400, 'invalid tickets')
  return v
}
const log = work({ pool, webhookUrl: process.env.WEBHOOK_URL, webhookSecret: process.env.WEBHOOK_SECRET })

const AGENT_PREFIX = 'agent_'
const FEED_PREFIX = 'feed_'
// Besides /mcp: what the hook reporter calls. Everything else, saving an approved lesson above all, needs a person's token.
/** A member's proposals wait for an admin, and each can be large: a limit keeps the list readable and the database small. */
async function roomToPropose(table, who) {
  if (who.role === 'admin') return
  const { rows } = await pool.query(`select count(*)::int as n from ${table} where author_id = $1 and status = 'proposed'`, [ownerOf(who)])
  if (rows[0].n >= 50) throw new HttpError(429, 'you have 50 proposals waiting; an admin needs to review some first')
}

const BOARD_ROUTES = new Set(['GET /v1/board', 'GET /v1/events'])
const AGENT_ROUTES = new Set(['PUT /v1/presence', 'DELETE /v1/presence', 'GET /v1/claims', 'PUT /v1/work', 'POST /v1/lessons/give', 'POST /v1/lessons/mark'])
const FEED_ROUTES = new Set(['GET /v1/claims', 'GET /v1/events', 'GET /v1/learnings'])

const teamBoard = board({ pool, log, body, HttpError, tokens: tokens.map(String), helpers: { line, str, oneOf, tickets, acceptRepo, acceptedOnly, ownerOf, AGENTS } })

const lessons = lessonRoutes({ pool, body, HttpError, ownerOf, acceptRepo, log, tickets })

// The board's page. It holds no data: everything it shows comes from the API, with the reader's own sign-in.
const PAGES = Object.fromEntries(
  [['/board', 'board.html', 'text/html'], ['/board.js', 'board.js', 'text/javascript'], ['/board.css', 'board.css', 'text/css'], ['/mark.svg', 'mark.svg', 'image/svg+xml']].map(([path, file, type]) => [
    path,
    { type: `${type}; charset=utf-8`, text: readFileSync(new URL(`./web/${file}`, import.meta.url)) }
  ])
)
const PAGE_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-cache'
}

/** A token with less than its maker's rights. Stored hashed; the newest twenty of each kind per person stay. */
async function mint(req, who, prefix, kind) {
  const { name } = await body(req)
  const token = `${prefix}${randomBytes(24).toString('base64url')}`
  const adminHash = who.id ? null : sha256((req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim())
  await pool.query('insert into agent_tokens (token_hash, member_id, admin_hash, name, kind) values ($1, $2, $3, $4, $5)', [sha256(token), who.id ?? null, adminHash, who.id ? '' : line(name || 'admin', 'name'), kind])
  await pool.query('delete from agent_tokens where kind = $2 and member_id is not distinct from $1 and token_hash not in (select token_hash from agent_tokens where kind = $2 and member_id is not distinct from $1 order by created_at desc limit 20)', [who.id ?? null, kind])
  return token
}

const routes = {
  ...teamBoard.routes,
  ...lessons.routes,
  // A token to give a remote agent, instead of your own.
  'POST /v1/agent-token': async (req, _url, who) => ({ token: await mint(req, who, AGENT_PREFIX, 'agent') }),

  // A token for another tool that follows the work: it reads the claims and the events, and can do nothing else.
  'POST /v1/feed-token': async (req, _url, who) => {
    admin(who)
    return { token: await mint(req, who, FEED_PREFIX, 'feed') }
  },
  'DELETE /v1/feed-token': async (_req, _url, who) => {
    admin(who)
    const { rowCount } = await pool.query("delete from agent_tokens where kind = 'feed'")
    return { revoked: rowCount }
  },

  ...queueRoutes({ pool, body, HttpError, acceptRepo, newId: randomUUID }),
  ...agentRoutes({ pool, body, HttpError }),
  ...profileRoutes({ pool, body, HttpError }),
  // The repositories this team accepts. Everyone may read them (AgentDeck refuses a session before it is shared);
  // only the admin changes them.
  'GET /v1/repos': async () => ({ rules: await repoRules.list() }),

  'POST /v1/repos': async (req, _url, who) => {
    admin(who, 'choose which repositories the team accepts')
    const { pattern } = await body(req)
    const rule = normalizeRule(pattern)
    if (!rule) throw new HttpError(400, 'a repository is host/owner/name (or a remote URL); every repository of an owner is host/owner/*')
    await pool.query('insert into repo_rules (pattern, created_by) values ($1, $2) on conflict (pattern) do nothing', [rule, who.name])
    repoRules.forget()
    return { rules: await repoRules.list() }
  },

  'POST /v1/repos/remove': async (req, _url, who) => {
    admin(who, 'choose which repositories the team accepts')
    const { pattern } = await body(req)
    await pool.query('delete from repo_rules where pattern = $1', [str(pattern, 'pattern', 300)])
    repoRules.forget()
    return { rules: await repoRules.list() }
  },

  // Token savers the admin switched on for the team: ids only (the scripts are built into each member's app).
  'GET /v1/savers': async () => ({ savers: await listSavers() }),

  'POST /v1/savers': async (req, _url, who) => {
    admin(who, 'switch token savers on for the team')
    const { id, on } = await body(req)
    const key = str(id, 'id', 40)
    if (!/^[a-z][a-z0-9-]*$/.test(key)) throw new HttpError(400, 'a saver id is lowercase letters, digits and dashes')
    if (on === true) await pool.query('insert into team_savers (id, enabled_by) values ($1, $2) on conflict (id) do nothing', [key, who.name])
    else await pool.query('delete from team_savers where id = $1', [key])
    return { savers: await listSavers() }
  },

  // Initial context: a preprompt and reference files for the team or one project, given to every new session. Members
  // see the approved sets and their own proposals; the admin sees every proposal and decides.
  'GET /v1/context': async (_req, _url, who) => {
    const { rows } =
      who.role === 'admin'
        ? await pool.query("select * from initial_context where status <> 'superseded' order by scope, created_at limit 2000")
        : await pool.query("select * from initial_context where status = 'approved' or (author_id = $1 and status = 'proposed') order by scope, created_at limit 2000", [ownerOf(who)])
    return (await acceptedOnly(rows, (r) => (r.scope === TEAM_SCOPE ? 'any' : r.scope), (r) => r.scope !== TEAM_SCOPE)).map((r) => contextRow(r, ownerOf(who)))
  },

  // The admin's set is approved at once; a member's waits for the admin. One proposal per member and scope.
  'POST /v1/context': async (req, _url, who) => {
    let set
    try {
      set = contextInput(await body(req))
    } catch (e) {
      throw e instanceof ContextError ? new HttpError(400, e.message) : e
    }
    if (set.scope !== TEAM_SCOPE) await acceptRepo(set.scope)
    const id = randomUUID()
    await pool.query("delete from initial_context where scope = $1 and author_id = $2 and status = 'proposed'", [set.scope, ownerOf(who)])
    await roomToPropose('initial_context', who)
    await pool.query(
      "insert into initial_context (id, scope, mode, prompt, files, author, author_id, status) values ($1, $2, $3, $4, $5, $6, $7, 'proposed')",
      [id, set.scope, set.mode, set.prompt, JSON.stringify(set.files), who.name, ownerOf(who)]
    )
    if (who.role === 'admin') await approveContext(id, who.name)
    return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
  },

  'POST /v1/context/decide': async (req, _url, who) => {
    admin(who, 'approve initial context')
    const { id, approve } = await body(req)
    const cid = uid(id)
    if (approve === true) await approveContext(cid, who.name)
    else await pool.query("delete from initial_context where id = $1 and status = 'proposed'", [cid])
    return { ok: true }
  },

  // The admin removes any set (it stops reaching new sessions at the next sync); a member can withdraw their proposal.
  'POST /v1/context/remove': async (req, _url, who) => {
    const { id } = await body(req)
    const cid = uid(id)
    if (who.role === 'admin') await pool.query('delete from initial_context where id = $1', [cid])
    else await pool.query("delete from initial_context where id = $1 and status = 'proposed' and author_id = $2", [cid, ownerOf(who)])
    return { ok: true }
  },

  // Team skills. Members see approved skills and their own proposals; the admin sees every proposal.
  'GET /v1/skills': async (_req, _url, who) => {
    const { rows } =
      who.role === 'admin'
        ? await pool.query("select * from skills where status <> 'superseded' order by name, created_at limit 1000")
        : await pool.query("select * from skills where status = 'approved' or (author_id = $1 and status = 'proposed') order by name, created_at limit 1000", [ownerOf(who)])
    return rows.map((r) => ({ ...skillRow(r), mine: r.author_id === ownerOf(who) }))
  },

  // Share a skill: the admin's is approved at once; a member's waits for the admin.
  'POST /v1/skills': async (req, _url, who) => {
    const s = skillInput(await body(req))
    const id = randomUUID()
    await roomToPropose('skills', who)
    await pool.query(
      "insert into skills (id, name, description, files, author, author_id, status) values ($1, $2, $3, $4, $5, $6, 'proposed')",
      [id, s.name, s.description, JSON.stringify(s.files), who.name, ownerOf(who)]
    )
    if (who.role === 'admin') await approveSkill(id, who.name)
    return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
  },

  'POST /v1/skills/decide': async (req, _url, who) => {
    admin(who, 'approve skills')
    const { id, approve } = await body(req)
    const sid = uid(id)
    if (approve === true) await approveSkill(sid, who.name)
    else await pool.query("delete from skills where id = $1 and status = 'proposed'", [sid])
    return { ok: true }
  },

  // The admin removes any skill; a member can withdraw their own proposal.
  'POST /v1/skills/remove': async (req, _url, who) => {
    const { id } = await body(req)
    const sid = uid(id)
    if (who.role === 'admin') await pool.query('delete from skills where id = $1', [sid])
    else await pool.query("delete from skills where id = $1 and status = 'proposed' and author_id = $2", [sid, ownerOf(who)])
    return { ok: true }
  },

  // Team tools, like skills: members see approved tools and their own proposals; the admin sees every proposal.
  'GET /v1/tools': async (_req, _url, who) => {
    const { rows } =
      who.role === 'admin'
        ? await pool.query("select * from team_tools where status <> 'superseded' order by repo_key, name, created_at limit 2000")
        : await pool.query("select * from team_tools where status = 'approved' or (author_id = $1 and status = 'proposed') order by repo_key, name, created_at limit 2000", [ownerOf(who)])
    return rows.map((r) => toolRow(r, who))
  },

  'POST /v1/tools': async (req, _url, who) => {
    const t = toolInput(await body(req))
    await acceptRepo(t.repoKey)
    const id = randomUUID()
    await roomToPropose('team_tools', who)
    await pool.query(
      "insert into team_tools (id, repo_key, repo_name, type, name, description, content, sha256, author, author_id, status) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'proposed')",
      [id, t.repoKey, t.repoName, t.type, t.name, t.description, t.content, sha256(t.content), who.name, ownerOf(who)]
    )
    if (who.role === 'admin') await approveTool(id, who.name)
    return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
  },

  'POST /v1/tools/decide': async (req, _url, who) => {
    admin(who, 'approve tools')
    const { id, approve } = await body(req)
    const tid = uid(id)
    if (approve === true) await approveTool(tid, who.name)
    else await pool.query("delete from team_tools where id = $1 and status = 'proposed'", [tid])
    return { ok: true }
  },

  // The admin retires any tool (it stops on every machine at the next sync); a member can withdraw their proposal.
  'POST /v1/tools/remove': async (req, _url, who) => {
    const { id } = await body(req)
    const tid = uid(id)
    if (who.role === 'admin') await pool.query('delete from team_tools where id = $1', [tid])
    else await pool.query("delete from team_tools where id = $1 and status = 'proposed' and author_id = $2", [tid, ownerOf(who)])
    return { ok: true }
  },

  'GET /v1/whoami': async (_req, _url, who) => ({ ok: true, role: who.role, owner: !!who.owner, name: who.name, team: process.env.TEAM_NAME ?? 'AgentDeck team', review: true, reviewBy: await reviewBy(), secondPerson: await secondPerson(), features: ['lessons', 'claims', 'versions', 'agent-tokens', 'board'] }),

  // What newer approvals replaced: skills, team tools and initial context. The admin can read and restore them.
  'GET /v1/versions': async (_req, _url, who) => {
    admin(who, 'see old versions')
    const { rows } = await pool.query(
      `select 'skill' as kind, id, name, left(coalesce((select f->>'content' from jsonb_array_elements(files) f where f->>'path' = 'SKILL.md' limit 1), ''), 4000) as preview, author, created_at from skills where status = 'superseded'
       union all select 'tool', id, repo_name || ': ' || name, left(content, 4000), author, created_at from team_tools where status = 'superseded'
       union all select 'context', id, case when scope = $1 then 'Team initial context' else 'Initial context for ' || scope end, left(prompt, 4000), author, created_at from initial_context where status = 'superseded'
       order by created_at desc limit 200`,
      [TEAM_SCOPE]
    )
    return rows.map((r) => ({ kind: r.kind, id: r.id, name: r.name, preview: r.preview, author: r.author, createdAt: r.created_at.toISOString() }))
  },

  // Restoring approves it again, which keeps the one it replaces.
  'POST /v1/versions/restore': async (req, _url, who) => {
    admin(who, 'restore old versions')
    const { kind, id } = await body(req)
    const kinds = { skill: ['skills', approveSkill], tool: ['team_tools', approveTool], context: ['initial_context', approveContext] }
    const [table, approve] = (Object.hasOwn(kinds, kind) && kinds[kind]) || []
    if (!table) throw new HttpError(400, 'invalid kind')
    const vid = uid(id)
    if (!(await pool.query(`select 1 from ${table} where id = $1 and status = 'superseded'`, [vid])).rowCount) throw new HttpError(404, 'no such old version')
    await approve(vid, who.name)
    return { ok: true }
  },

  // Who approves suggested lessons: the admins (default) or every member. Opening it up is the creator's call alone,
  // like making someone an admin.
  'POST /v1/settings/review': async (req, _url, who) => {
    if (!who.owner) throw new HttpError(403, "only the team's creator can change who approves lessons")
    const { reviewBy: value, secondPerson: second } = await body(req)
    const set = (key, v) => pool.query('insert into team_settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, v])
    if (value === undefined && typeof second !== 'boolean') throw new HttpError(400, 'invalid reviewBy')
    if (value !== undefined) await set('review_by', oneOf(value, new Set(['admin', 'members']), 'reviewBy'))
    if (typeof second === 'boolean') await set('second_person', second ? 'on' : 'off')
    return { ok: true, reviewBy: await reviewBy(), secondPerson: await secondPerson() }
  },

  // Members: an admin invites people (each gets a personal token, shown once) and can revoke them.
  'POST /v1/members': async (req, _url, who) => {
    admin(who)
    const { name } = await body(req)
    const token = `adm_${randomBytes(24).toString('base64url')}`
    const id = randomUUID()
    const clean = line(name, 'name', 200)
    await pool.query('insert into members (id, name, token_hash) values ($1, $2, $3)', [id, clean, sha256(token)])
    return { id, name: clean, token }
  },

  'GET /v1/members': async (_req, _url, who) => {
    admin(who)
    const { rows } = await pool.query(
      'select id, name, role, created_at, revoked_at from members order by revoked_at nulls first, created_at desc limit 500'
    )
    return rows.map((r) => ({ id: r.id, name: r.name, role: r.role, createdAt: r.created_at.toISOString(), revoked: !!r.revoked_at }))
  },

  'POST /v1/members/revoke': async (req, _url, who) => {
    admin(who)
    const { id } = await body(req)
    // An admin removes members; removing another admin is up to the team's creator.
    const { rows } = await pool.query('select role from members where id = $1 and revoked_at is null', [uid(id)])
    if (rows[0]?.role === 'admin' && !who.owner) throw new HttpError(403, "only the team's creator can remove an admin")
    await pool.query('update members set revoked_at = now() where id = $1 and revoked_at is null', [uid(id)])
    return { ok: true }
  },

  // Making someone an admin (or a member again) is the creator's call alone: the holder of the server's own admin token.
  'POST /v1/members/role': async (req, _url, who) => {
    if (!who.owner) throw new HttpError(403, "only the team's creator can make someone an admin")
    const { id, role } = await body(req)
    if (role !== 'admin' && role !== 'member') throw new HttpError(400, "role is 'admin' or 'member'")
    const { rowCount } = await pool.query('update members set role = $2 where id = $1 and revoked_at is null', [uid(id), role])
    if (!rowCount) throw new HttpError(404, 'no active member with that id')
    return { ok: true }
  },

  'GET /v1/learnings': async (_req, url, who) => {
    // review=1: suggested and rejected lessons too (the app's Review screen). Without it only approved lessons are sent, so an
    // AgentDeck from before suggestions existed never puts a suggestion into a session.
    // A feed token reads what is approved, never what is waiting.
    const only = url.searchParams.get('review') === '1' && !who.feed ? '' : 'and status is null'
    // all=1: every lesson in the team, for backups.
    // Pages by id (after = the last id of the previous page) so a backup is complete however many lessons there are.
    if (url.searchParams.get('all') === '1') {
      // The id the previous page ended with; the first page (or anything that is not an id) starts from the lowest.
      const given = url.searchParams.get('after') ?? ''
      const after = /^[0-9a-f-]{36}$/i.test(given) ? given : '00000000-0000-0000-0000-000000000000'
      // Filtered in the query, so every page is full and paging by the last id stays complete.
      const rules = await repoRules.list()
      const { exact, like } = ruleSql(rules)
      const { rows } = await pool.query(
        `select * from learnings where id > $1::uuid ${only} ${rules.length ? 'and (repo = any($3) or repo like any($4))' : ''} order by id limit $2`,
        rules.length ? [after, LESSON_PAGE, exact, like] : [after, LESSON_PAGE]
      )
      return rows.map(learningRow)
    }
    const repo = str(url.searchParams.get('repo'), 'repo')
    if (!(await repoRules.accepts(repo))) return []
    // The newest 2000 (oldest first), so a busy repository never loses its latest lessons.
    const { rows } = await pool.query(`select * from (select * from learnings where (repo = $1 or meta->'repos' ? $1) ${only} order by created_at desc limit 2000) recent order by created_at`, [repo])
    // How many sessions were given a lesson and called it wrong, until someone says it is right.
    const marked = await pool.query('select lesson, count(*)::int as n from lesson_given where mark = $1 and not kept and lesson = any($2) group by lesson', ['wrong', rows.map((r) => r.id)])
    const wrong = new Map(marked.rows.map((r) => [r.lesson, r.n]))
    return rows.map((r) => ({ ...learningRow(r), ...(wrong.has(r.id) ? { wrong: wrong.get(r.id) } : {}) }))
  },

  'POST /v1/learnings': async (req, _url, who) => {
    const l = await body(req)
    // Overwriting a lesson (restoring a backup over a changed one) is the admin's call; adding is everyone's.
    if (l.replace === true) admin(who, 'overwrite lessons')
    await acceptRepo(line(l.repo, 'repo'))
    // A member's lessons carry their own name; only the admin restoring a backup keeps the names in it. No dates
    // in the future (they would outrank newer lessons).
    const author = who.role === 'admin' ? line(l.author, 'author', 200) : who.name
    // Suggested: kept, but no session reads it until an admin approves. Only a restore may bring back a rejected one.
    const sent = l.status === undefined || l.status === null ? null : oneOf(l.status, new Set(l.replace === true ? ['suggested', 'rejected'] : ['suggested']), 'status')
    // Where the team asks for a second person, a person's own lesson waits too. A restore keeps what it had.
    const status = sent ?? (l.replace !== true && (await secondPerson()) ? 'suggested' : null)
    const meta = await metaOf(l)
    const lesson = {
      id: uid(l.id),
      repo: line(l.repo, 'repo'),
      text: str(l.text, 'text', 4000),
      author,
      session: line(l.session, 'session'),
      agent: oneOf(l.agent, AGENTS, 'agent'),
      createdAt: time(l.createdAt, 'createdAt')
    }
    // A suggestion sent again (an outbox retry) is stored already: nothing to check or add.
    if (status === 'suggested' && l.replace !== true && !(await pool.query('select 1 from learnings where id = $1', [lesson.id])).rowCount) {
      const v = await verdict(pool, lesson)
      if (v !== 'ok') return { ok: true, skipped: v }
    }
    const { rowCount } = await pool.query(
      `insert into learnings (id, repo, text, author, session, agent, created_at, status, meta, author_id)
       values ($1, $2, $3, $4, $5, $6, least($7::timestamptz, now()), $8, $9, $10)
       on conflict (id) do ${l.replace === true ? 'update set repo = excluded.repo, text = excluded.text, author = excluded.author, session = excluded.session, agent = excluded.agent, created_at = excluded.created_at, status = excluded.status, meta = excluded.meta' : 'nothing'}`,
      [lesson.id, lesson.repo, lesson.text, lesson.author, lesson.session, lesson.agent, lesson.createdAt, status, meta, l.replace === true ? null : ownerOf(who)]
    )
    // The history: who saved or suggested it. Written here, from the token, so it cannot be made up by the sender.
    if (rowCount && l.replace !== true)
      await record(pool, { repo: lesson.repo, kind: status ? 'suggested' : 'saved', subject: lesson.id, text: lesson.text, actor: author, by: status ? 'agent' : 'person', agent: lesson.agent, session: lesson.session })
    return { ok: true, ...(status && !sent ? { waiting: true } : {}) }
  },

  // An admin decides a suggested lesson: approve it (optionally with its text edited), or reject it. Rejecting an approved
  // lesson removes it from every session. The text before an edit is kept in the history, which cannot be changed.
  'POST /v1/learnings/decide': async (req, _url, who) => {
    if (who.role !== 'admin' && (await reviewBy()) !== 'members') throw new HttpError(403, 'only the team admin can approve or reject suggested lessons')
    const sent = await body(req)
    const { id, action, text } = sent
    // Details sent with an approval replace the lesson's; without them they stay as they are.
    const meta = sent.meta === undefined ? undefined : await metaOf(sent.meta)
    const second = await secondPerson()
    oneOf(action, new Set(['approve', 'reject']), 'action')
    const edited = text === undefined || text === null ? null : str(text, 'text', 4000)
    const db = await pool.connect()
    try {
      await db.query('begin')
      const { rows } = await db.query('select * from learnings where id = $1 for update', [uid(id)])
      const row = rows[0]
      if (!row) throw new HttpError(404, 'no lesson with that id')
      await acceptRepo(row.repo)
      if (action === 'approve' && row.status && second && row.author_id === ownerOf(who)) throw new HttpError(409, 'someone else has to approve your own lesson')
      let kind = null
      if (action === 'reject') {
        if (row.status !== 'rejected') kind = row.status ? 'rejected' : 'removed'
      } else if (edited !== null && norm(edited) !== norm(row.text)) kind = 'edited'
      else if (row.status) kind = 'approved'
      if (action === 'approve' && meta !== undefined) await db.query('update learnings set meta = $2 where id = $1', [row.id, meta])
      // Approving again says the lesson is right, whatever sessions marked it.
      if (action === 'approve') await db.query('update lesson_given set kept = true where lesson = $1', [row.id])
      if (kind) {
        await db.query('update learnings set status = $2, text = $3 where id = $1', [row.id, action === 'reject' ? 'rejected' : null, action === 'approve' && edited !== null ? edited : row.text])
        await record(db, {
          repo: row.repo,
          kind,
          subject: row.id,
          text: action === 'approve' && edited !== null ? edited : row.text,
          ...(kind === 'edited' ? { before: row.text } : {}),
          actor: who.name,
          by: 'person',
          agent: row.agent,
          session: row.session
        })
      }
      await db.query('commit')
      return { ok: true, kind }
    } catch (e) {
      await db.query('rollback').catch(() => {})
      throw e
    } finally {
      db.release()
    }
  },

  'GET /v1/decisions': async (_req, url) => {
    const given = url.searchParams.get('since')
    const since = given ? time(given, 'since') : '1970-01-01T00:00:00Z'
    if (url.searchParams.get('all') === '1') {
      const after = url.searchParams.get('after') ?? ''
      const from = /^[0-9a-f-]{36}$/i.test(after) ? after : '00000000-0000-0000-0000-000000000000'
      const rules = await repoRules.list()
      const { exact, like } = ruleSql(rules)
      const { rows } = await pool.query(
        `select * from decisions where id > $1::uuid and created_at >= $2 ${rules.length ? 'and (repo = any($4) or repo like any($5))' : ''} order by id limit $3`,
        rules.length ? [from, since, LESSON_PAGE, exact, like] : [from, since, LESSON_PAGE]
      )
      return rows.map(decisionRow)
    }
    const repo = str(url.searchParams.get('repo'), 'repo')
    if (!(await repoRules.accepts(repo))) return []
    const { rows } = await pool.query('select * from (select * from decisions where repo = $1 and created_at >= $2 order by created_at desc limit 2000) recent order by created_at', [repo, since])
    return rows.map(decisionRow)
  },

  // Project decisions an agent or a person wrote down. Lesson entries are written by the server itself; only the admin
  // restoring a backup may send those, with their names.
  'POST /v1/decisions': async (req, _url, who) => {
    const d = await body(req)
    await acceptRepo(line(d.repo, 'repo'))
    const kind = oneOf(d.kind, DECISION_KINDS, 'kind')
    if (kind !== 'decision' && who.role !== 'admin') throw new HttpError(403, 'only the team admin can add this kind of entry')
    await record(pool, {
      id: uid(d.id),
      repo: line(d.repo, 'repo'),
      kind,
      subject: str(d.subject, 'subject', 200),
      text: typeof d.text === 'string' ? str(d.text, 'text', 4000) : '',
      before: d.before === undefined ? undefined : str(d.before, 'before', 4000),
      actor: who.role === 'admin' ? line(d.actor, 'actor', 200) : who.name,
      by: oneOf(d.by, new Set(['person', 'agent']), 'by'),
      agent: d.agent === undefined ? undefined : line(d.agent, 'agent', 40),
      session: d.session === undefined ? undefined : line(d.session, 'session'),
      at: time(d.at, 'at')
    })
    return { ok: true }
  },

  'PUT /v1/presence': async (req, _url, who) => {
    const rows = await body(req)
    if (!Array.isArray(rows) || rows.length > 500) throw new HttpError(400, 'expected an array of sessions')
    for (const p of rows) await acceptRepo(str(p?.repo, 'repo'))
    for (const p of rows) {
      const s = {
        session: str(p.id, 'id', 64),
        repo: line(p.repo, 'repo'),
        user: who.role === 'admin' ? line(p.user, 'user', 200) : who.name,
        agent: oneOf(p.agent, AGENTS, 'agent'),
        status: oneOf(p.status, STATUSES, 'status'),
        tickets: tickets(p.tickets),
        member: ownerOf(who)
      }
      // A hook reporter says how long to keep the session listed, as it only speaks when something happens.
      const ttl = p.ttlMinutes === undefined ? 1 : p.ttlMinutes
      if (!Number.isInteger(ttl) || ttl < 1 || ttl > 240) throw new HttpError(400, 'invalid ttlMinutes')
      const before = (await pool.query('select status, tickets from presence where id = $1', [s.session])).rows[0]
      // One member cannot fill the list and push everyone else off it.
      if (!before && who.role !== 'admin' && (await log.listed(s.member)) >= MAX_LISTED) continue
      const { rowCount } = await pool.query(
        // A row belongs to whoever created it; others (except the admin) cannot change it. Members appear under
        // their own name.
        `insert into presence (id, repo, user_name, machine, title, branch, agent, status, updated_at, owner, tickets)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(mins => $12 - 1), $9, $11)
         on conflict (id) do update set repo = $2, user_name = $3, machine = $4, title = $5, branch = $6,
           agent = $7, status = $8, updated_at = now() + make_interval(mins => $12 - 1), tickets = $11
         where presence.owner = $9 or presence.owner is null or $10`,
        [s.session, s.repo, s.user, line(p.machine, 'machine', 200), line(p.title, 'title'), line(p.branch, 'branch'), s.agent, s.status, s.member, who.role === 'admin', s.tickets, ttl]
      )
      if (rowCount) await log.seen(s, before)
    }
    return { ok: true }
  },

  'DELETE /v1/presence': async (req, _url, who) => {
    const ids = await body(req)
    if (!Array.isArray(ids) || ids.length > 500 || ids.some((i) => typeof i !== 'string')) throw new HttpError(400, 'expected an array of ids')
    const { rows } = await pool.query('delete from presence where id = any($1) and (owner = $2 or owner is null or $3) returning *', [ids, ownerOf(who), who.role === 'admin'])
    await log.ended(rows)
    return { ok: true }
  },

  'GET /v1/claims': async (_req, _url, who) => acceptedOnly(await log.claims(ownerOf(who)), (c) => c.repo),

  // By ticket, or everything one session holds: your own claims, or anyone's for the admin.
  'POST /v1/claims/release': async (req, _url, who) => {
    const { ticket, session } = await body(req)
    if (ticket === undefined && session === undefined) throw new HttpError(400, 'expected a ticket or a session')
    const released = await log.release(
      { ticket: ticket === undefined ? undefined : str(ticket, 'ticket', 220), session: session === undefined ? undefined : str(session, 'session', 64) },
      ownerOf(who),
      who.role === 'admin'
    )
    return { released }
  },

  // The team's history, for other tools: pass the last `seq` you saw as `after`.
  'GET /v1/events': async (_req, url) => {
    const after = Number(url.searchParams.get('after') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 500)
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new HttpError(400, 'invalid after or limit')
    const events = await log.events({ after, limit, ticket: url.searchParams.get('ticket') ?? undefined })
    return { version: 1, events: await acceptedOnly(events, (e) => e.repo), next: events.at(-1)?.seq ?? after, latest: await log.latest() }
  },

  'GET /v1/presence': async (_req, url) => {
    const repos = url.searchParams.getAll('repo')
    const since = time(url.searchParams.get('since') ?? new Date(Date.now() - 60_000).toISOString(), 'since')
    // all=1: every live session in the team, on any project (people and remote agents).
    const all = url.searchParams.get('all') === '1'
    if (!repos.length && !all) return []
    const { rows } = await pool.query(
      all
        ? 'select * from presence where updated_at >= $1 order by updated_at desc limit 5000'
        : 'select * from presence where repo = any($2) and updated_at >= $1 order by updated_at desc limit 5000',
      all ? [since] : [since, repos]
    )
    return (await acceptedOnly(rows, (r) => r.repo)).map(presenceRow)
  }
}

// Rows nobody refreshed for a day are gone for good.
setInterval(() => void pool.query(`delete from presence where updated_at < now() - interval '1 day'`).catch(() => {}), 3_600_000)

const handleMcp = mcp({
  pool,
  log,
  lessons,
  acceptRepo: (key) => repoRules.accepts(key),
  repoRefusal: refusal,
  teamName: process.env.TEAM_NAME ?? 'AgentDeck team',
  // For invite codes made over MCP: where members reach this server, and how it is hosted.
  publicUrl: process.env.PUBLIC_URL,
  kind: process.env.AGENTDECK_KIND ?? 'selfhosted',
  version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
})

createServer(async (req, res) => {
  const url = requestUrl(req.url)
  const send = (status, data) => {
    // Turned into text first: an answer too big to be a string then fails like any error, not after the headers.
    const text = JSON.stringify(data)
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(text)
  }
  try {
    if (!url) return send(400, { error: 'bad request' })
    if (url.pathname === '/health') return send(200, { ok: true })
    const page = req.method === 'GET' && Object.hasOwn(PAGES, url.pathname) && PAGES[url.pathname]
    if (page) {
      res.writeHead(200, { ...PAGE_HEADERS, 'content-type': page.type })
      return res.end(page.text)
    }
    if (url.pathname === '/mcp') {
      // Streamable HTTP without server-sent streams: POST in, JSON out. GET (a stream) is not offered.
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' })
        return res.end()
      }
      const who = await identify(req)
      if (!who) {
        res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="agentdeck"' })
        return res.end(JSON.stringify({ error: 'invalid token' }))
      }
      // The tools here write. A sign-in that only reads (the board's, its link code, a feed token) has no use for them.
      if (who.feed || who.board || who.link) return send(403, { error: 'this sign-in only reads' })
      const [status, out] = await handleMcp(await body(req), who, req.headers)
      if (out === undefined) {
        res.writeHead(status)
        return res.end()
      }
      return send(status, out)
    }
    const route = routes[`${req.method} ${url.pathname}`]
    if (!route) return send(404, { error: 'not found' })
    const who = await identify(req)
    if (!who) return send(401, { error: 'invalid token' })
    const asked = `${req.method} ${url.pathname}`
    if (who.agent && !AGENT_ROUTES.has(asked)) return send(403, { error: 'an agent token cannot do this' })
    if (who.feed && !FEED_ROUTES.has(asked)) return send(403, { error: 'a feed token only reads claims and events' })
    // A board sign-in reads the board, and a link code does nothing but become one.
    if ((who.board && !BOARD_ROUTES.has(asked)) || (who.link && asked !== 'POST /v1/board/session')) return send(403, { error: 'this sign-in only reads the board' })
    send(200, await route(req, url, who))
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { error: e.message })
    if (badValue(e)) return send(400, { error: 'invalid value' })
    console.error(e)
    if (res.headersSent) return res.destroy()
    send(500, { error: 'internal error' })
  }
}).listen(Number(PORT), () => console.log(`AgentDeck team server on :${PORT}`))

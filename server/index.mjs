// AgentDeck team server: shared learnings and live session presence for a team, on Postgres.
// Env: DATABASE_URL, TEAM_TOKEN (admin token(s), comma-separated), TEAM_NAME (shown in the app), PORT (default 8787), DATABASE_SSL, DATABASE_POOL.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import pg from 'pg'
import { mcp } from './mcp.mjs'
import { normalizeRule, refusal, RepoRules, ruleSql } from './repos.mjs'
import { DEFAULT_TEAM, DEFAULT_DAYS, expiryFor, KINDS, mayIssue, resolveTeam, ROLES, RuleError, teamId as newTeamId, usable } from './workspace.mjs'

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
const TEAM_NAME = process.env.TEAM_NAME ?? 'AgentDeck team'
// The default team is the one team a server had before workspaces: it carries TEAM_NAME, and it holds every row
// and every member written before (members are moved into it once).
await pool.query(
  `insert into teams (id, name) values ($1, $2)
   on conflict (id) do update set name = excluded.name
   where not exists (select 1 from teams t where lower(t.name) = lower(excluded.name) and t.id <> $1)`,
  [DEFAULT_TEAM, TEAM_NAME]
)
{
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query('select pg_advisory_xact_lock(7302)')
    const done = await c.query("insert into meta (key) values ('members-in-default-team') on conflict do nothing")
    if (done.rowCount) await c.query("insert into team_members (team_id, member_id, role) select $1, id, 'member' from members on conflict do nothing", [DEFAULT_TEAM])
    await c.query('commit')
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}
const repoRules = new RepoRules(pool)
/** Refuses a repository the request's team does not accept (403). */
async function acceptRepo(key, who) {
  if (!(await repoRules.accepts(key, who.teamId))) throw new HttpError(403, refusal(key))
}
/** Drops rows of repositories the team no longer accepts (written before its admin listed them). */
const acceptedOnly = async (rows, keyOf, who) => {
  const rules = await repoRules.list(who.teamId)
  if (!rules.length) return rows
  const ok = await Promise.all(rows.map((r) => repoRules.accepts(keyOf(r), who.teamId)))
  return rows.filter((_, i) => ok[i])
}

const AGENTS = new Set(['claude', 'codex', 'gemini', 'shell', 'mcp'])
const STATUSES = new Set(['running', 'waiting', 'exited'])
const MAX_BODY = 1_000_000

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
 * that minute without touching the database. (Behind a proxy every client shares the proxy's address; the limit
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

let teamsCache = null
const forgetTeams = () => (teamsCache = null)
/** The workspace's teams, kept for a few seconds (several server instances may share one database). */
async function allTeams() {
  if (!teamsCache || Date.now() - teamsCache.at > 5_000) {
    const { rows } = await pool.query('select id, name from teams order by created_at, id')
    teamsCache = { at: Date.now(), rows }
  }
  return teamsCache.rows
}

/**
 * Who is calling, and for which team. Admin tokens come from TEAM_TOKEN (the workspace owner, an admin in every
 * team). Everyone else is a person: a named credential (device or agent) or the member's original token. The team
 * is the AgentDeck-Team header, else the person's default (see resolveTeam). lenient: a person in several teams may
 * leave the team out (for listing their teams); who.teamId is then undefined.
 */
async function identify(req, lenient = false) {
  if (limited(req)) throw new HttpError(429, 'too many failed sign-ins; try again in a minute')
  const raw = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim()
  const given = Buffer.from(raw)
  let person = null
  if (tokens.some((t) => t.length === given.length && timingSafeEqual(t, given))) person = { owner: true, name: 'admin' }
  else if (!raw) return failed(req), null
  else {
    const hash = sha256(raw)
    const cred = (
      await pool.query(
        `select c.id, c.kind, c.team_id, c.expires_at, c.revoked_at, m.id as member_id, m.name, m.revoked_at as member_revoked
         from credentials c join members m on m.id = c.member_id where c.token_hash = $1`,
        [hash]
      )
    ).rows[0]
    if (cred) {
      if (usable(cred) && !cred.member_revoked) {
        person = { name: cred.name, memberId: cred.member_id, credential: cred.id, kind: cred.kind, agentTeam: cred.team_id }
        void pool.query("update credentials set last_seen = now() where id = $1 and (last_seen is null or last_seen < now() - interval '1 minute')", [cred.id]).catch(() => {})
      }
    } else {
      const { rows } = await pool.query('select id, name from members where token_hash = $1 and revoked_at is null', [hash])
      if (rows[0]) person = { name: rows[0].name, memberId: rows[0].id, kind: 'legacy' }
    }
    if (!person) return failed(req), null
  }
  const memberships = person.memberId
    ? (await pool.query('select team_id as team, role from team_members where member_id = $1', [person.memberId])).rows
    : []
  const who = { role: person.owner ? 'admin' : 'member', name: person.name, id: person.memberId, owner: !!person.owner, agent: person.kind === 'agent', credential: person.credential, kind: person.kind ?? 'owner' }
  try {
    const { team, role } = resolveTeam({
      teams: await allTeams(),
      memberships,
      owner: who.owner,
      agentTeam: person.agentTeam ?? undefined,
      header: req.headers['agentdeck-team']
    })
    return { ...who, role, teamId: team.id, teamName: team.name, memberships }
  } catch (e) {
    if (!(e instanceof RuleError)) throw e
    if (lenient) return { ...who, memberships }
    throw new HttpError(e.status, e.message)
  }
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
/** Lessons per page when listing a whole team (backups). */
const LESSON_PAGE = 2000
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

const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const SKILL_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
const SKILL_MAX_FILES = 40
const SKILL_MAX_CHARS = 400_000

/** A skill folder as sent: a name, a one-line description and its text files, SKILL.md among them. */
function skillInput(s) {
  const name = str(s?.name, 'name', 64)
  if (!SKILL_NAME.test(name)) throw new HttpError(400, 'name: lowercase letters, digits and dashes')
  const description = str(s?.description ?? '', 'description', 500)
  if (!Array.isArray(s?.files) || !s.files.length || s.files.length > SKILL_MAX_FILES) throw new HttpError(400, `files: 1 to ${SKILL_MAX_FILES}`)
  let chars = 0
  const files = s.files.map((f) => {
    const path = str(f?.path, 'path', 200)
    if (!SKILL_PATH.test(path) || path.split('/').some((p) => p === '..' || p === '.')) throw new HttpError(400, `bad file path ${path}`)
    if (typeof f.content !== 'string') throw new HttpError(400, 'file content must be text')
    chars += f.content.length
    return { path, content: f.content }
  })
  if (chars > SKILL_MAX_CHARS) throw new HttpError(400, 'skill too large')
  if (!files.some((f) => f.path === 'SKILL.md')) throw new HttpError(400, 'a skill needs a SKILL.md')
  if (new Set(files.map((f) => f.path)).size !== files.length) throw new HttpError(400, 'duplicate file paths')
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
    description: str(t?.description ?? '', 'description', 500),
    repoKey: str(t?.repoKey, 'repoKey', 300),
    repoName: str(t?.repoName ?? '', 'repoName', 200)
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

/** Approving a tool replaces the approved one of the same name on that project, in one transaction. */
async function approveTool(id, by, teamId) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    const { rows } = await c.query("update team_tools set status = 'approved', decided_by = $2, decided_at = now() where id = $1 and team_id = $3 returning repo_key, name", [id, by, teamId])
    if (!rows[0]) throw new HttpError(404, 'no such tool')
    await c.query("delete from team_tools where repo_key = $1 and name = $2 and status = 'approved' and id <> $3 and team_id = $4", [rows[0].repo_key, rows[0].name, id, teamId])
    await c.query('commit')
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}

/** Approving a skill replaces the approved one of the same name, in one transaction. */
async function approveSkill(id, by, teamId) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    const { rows } = await c.query("update skills set status = 'approved', decided_by = $2, decided_at = now() where id = $1 and team_id = $3 returning name", [id, by, teamId])
    if (!rows[0]) throw new HttpError(404, 'no such skill')
    await c.query("delete from skills where name = $1 and status = 'approved' and id <> $2 and team_id = $3", [rows[0].name, id, teamId])
    await c.query('commit')
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}

const routes = {
  // The repositories this team accepts. Everyone may read them (AgentDeck refuses a session before it is shared);
  // only the admin changes them.
  'GET /v1/repos': async (_req, _url, who) => ({ rules: await repoRules.list(who.teamId) }),

  'POST /v1/repos': async (req, _url, who) => {
    admin(who, 'choose which repositories the team accepts')
    const { pattern } = await body(req)
    const rule = normalizeRule(pattern)
    if (!rule) throw new HttpError(400, 'a repository is host/owner/name (or a remote URL); every repository of an owner is host/owner/*')
    await pool.query('insert into repo_rules (pattern, created_by, team_id) values ($1, $2, $3) on conflict (team_id, pattern) do nothing', [rule, who.name, who.teamId])
    repoRules.forget(who.teamId)
    return { rules: await repoRules.list(who.teamId) }
  },

  'POST /v1/repos/remove': async (req, _url, who) => {
    admin(who, 'choose which repositories the team accepts')
    const { pattern } = await body(req)
    await pool.query('delete from repo_rules where pattern = $1 and team_id = $2', [str(pattern, 'pattern', 300), who.teamId])
    repoRules.forget(who.teamId)
    return { rules: await repoRules.list(who.teamId) }
  },

  // Team skills. Members see approved skills and their own proposals; the admin sees every proposal.
  'GET /v1/skills': async (_req, _url, who) => {
    const { rows } =
      who.role === 'admin'
        ? await pool.query('select * from skills where team_id = $1 order by name, created_at limit 1000', [who.teamId])
        : await pool.query("select * from skills where team_id = $1 and (status = 'approved' or author_id = $2) order by name, created_at limit 1000", [who.teamId, ownerOf(who)])
    return rows.map((r) => ({ ...skillRow(r), mine: r.author_id === ownerOf(who) }))
  },

  // Share a skill: the admin's is approved at once; a member's waits for the admin.
  'POST /v1/skills': async (req, _url, who) => {
    const s = skillInput(await body(req))
    const id = randomUUID()
    await pool.query(
      "insert into skills (id, name, description, files, author, author_id, status, team_id) values ($1, $2, $3, $4, $5, $6, 'proposed', $7)",
      [id, s.name, s.description, JSON.stringify(s.files), who.name, ownerOf(who), who.teamId]
    )
    if (who.role === 'admin') await approveSkill(id, who.name, who.teamId)
    return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
  },

  'POST /v1/skills/decide': async (req, _url, who) => {
    admin(who, 'approve skills')
    const { id, approve } = await body(req)
    const sid = str(id, 'id', 64)
    if (approve === true) await approveSkill(sid, who.name, who.teamId)
    else await pool.query("delete from skills where id = $1 and status = 'proposed' and team_id = $2", [sid, who.teamId])
    return { ok: true }
  },

  // The admin removes any skill; a member can withdraw their own proposal.
  'POST /v1/skills/remove': async (req, _url, who) => {
    const { id } = await body(req)
    const sid = str(id, 'id', 64)
    if (who.role === 'admin') await pool.query('delete from skills where id = $1 and team_id = $2', [sid, who.teamId])
    else await pool.query("delete from skills where id = $1 and status = 'proposed' and author_id = $2 and team_id = $3", [sid, ownerOf(who), who.teamId])
    return { ok: true }
  },

  // Team tools, like skills: members see approved tools and their own proposals; the admin sees every proposal.
  'GET /v1/tools': async (_req, _url, who) => {
    const { rows } =
      who.role === 'admin'
        ? await pool.query('select * from team_tools where team_id = $1 order by repo_key, name, created_at limit 2000', [who.teamId])
        : await pool.query("select * from team_tools where team_id = $1 and (status = 'approved' or author_id = $2) order by repo_key, name, created_at limit 2000", [who.teamId, ownerOf(who)])
    return rows.map((r) => toolRow(r, who))
  },

  'POST /v1/tools': async (req, _url, who) => {
    const t = toolInput(await body(req))
    await acceptRepo(t.repoKey, who)
    const id = randomUUID()
    await pool.query(
      "insert into team_tools (id, repo_key, repo_name, type, name, description, content, sha256, author, author_id, status, team_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'proposed', $11)",
      [id, t.repoKey, t.repoName, t.type, t.name, t.description, t.content, sha256(t.content), who.name, ownerOf(who), who.teamId]
    )
    if (who.role === 'admin') await approveTool(id, who.name, who.teamId)
    return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
  },

  'POST /v1/tools/decide': async (req, _url, who) => {
    admin(who, 'approve tools')
    const { id, approve } = await body(req)
    const tid = str(id, 'id', 64)
    if (approve === true) await approveTool(tid, who.name, who.teamId)
    else await pool.query("delete from team_tools where id = $1 and status = 'proposed' and team_id = $2", [tid, who.teamId])
    return { ok: true }
  },

  // The admin retires any tool (it stops on every machine at the next sync); a member can withdraw their proposal.
  'POST /v1/tools/remove': async (req, _url, who) => {
    const { id } = await body(req)
    const tid = str(id, 'id', 64)
    if (who.role === 'admin') await pool.query('delete from team_tools where id = $1 and team_id = $2', [tid, who.teamId])
    else await pool.query("delete from team_tools where id = $1 and status = 'proposed' and author_id = $2 and team_id = $3", [tid, ownerOf(who), who.teamId])
    return { ok: true }
  },

  // Teams of this workspace. Everyone sees the teams they are in; only the workspace owner creates them.
  'GET /v1/teams': async (_req, _url, who) => {
    const teams = await allTeams()
    const mine = who.owner ? teams.map((t) => ({ ...t, role: 'admin' })) : teams.filter((t) => who.memberships.some((m) => m.team === t.id)).map((t) => ({ ...t, role: who.memberships.find((m) => m.team === t.id).role }))
    return mine.filter((t) => !who.agent || t.id === who.teamId)
  },

  'POST /v1/teams': async (req, _url, who) => {
    if (!who.owner) throw new HttpError(403, 'only the workspace owner can create teams')
    const name = str((await body(req)).name, 'name', 100).trim()
    const teams = await allTeams()
    if (teams.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `there is already a team called ${name}`)
    const id = newTeamId(name, teams.map((t) => t.id))
    await pool.query('insert into teams (id, name) values ($1, $2)', [id, name])
    forgetTeams()
    return { id, name }
  },

  // A person's place in the team the request is for. A team's admin (or the owner) adds people and sets their role.
  'POST /v1/teams/members': async (req, _url, who) => {
    admin(who, 'change who is in the team')
    const { member_id, role = 'member' } = await body(req)
    if (!ROLES.has(role)) throw new HttpError(400, 'role: admin or member')
    const mid = str(member_id, 'member_id', 64)
    const { rows } = await pool.query('select 1 from members where id::text = $1 and revoked_at is null', [mid])
    if (!rows[0]) throw new HttpError(404, 'no such person')
    await pool.query(
      'insert into team_members (team_id, member_id, role) values ($1, $2, $3) on conflict (team_id, member_id) do update set role = excluded.role',
      [who.teamId, mid, role]
    )
    return { ok: true }
  },

  'POST /v1/teams/members/remove': async (req, _url, who) => {
    admin(who, 'change who is in the team')
    const { member_id } = await body(req)
    await pool.query('delete from team_members where team_id = $1 and member_id::text = $2', [who.teamId, str(member_id, 'member_id', 64)])
    return { ok: true }
  },

  // Named credentials. A person lists their own; a team's admin lists the team's. Tokens are shown once, at creation.
  'GET /v1/credentials': async (_req, url, who) => {
    const all = url.searchParams.get('all') === '1'
    if (all) admin(who, "list the team's credentials")
    const { rows } = await pool.query(
      `select c.*, m.name as member_name from credentials c join members m on m.id = c.member_id
       where ${all ? "c.member_id in (select member_id from team_members where team_id = $1)" : 'c.member_id::text = $1'}
       order by c.revoked_at nulls first, c.created_at desc limit 500`,
      [all ? who.teamId : who.id ?? '']
    )
    return rows.map((r) => ({
      id: r.id,
      memberId: r.member_id,
      member: r.member_name,
      kind: r.kind,
      name: r.name,
      team: r.team_id ?? undefined,
      createdAt: r.created_at.toISOString(),
      createdBy: r.created_by,
      expiresAt: r.expires_at.toISOString(),
      lastSeen: r.last_seen?.toISOString(),
      revoked: !!r.revoked_at,
      expired: !usable({ expires_at: r.expires_at }),
      current: r.id === who.credential
    }))
  },

  'POST /v1/credentials': async (req, _url, who) => {
    const { name, kind, days, member_id } = await body(req)
    if (!KINDS.has(kind)) throw new HttpError(400, 'kind: device or agent')
    const target = member_id === undefined ? who.id : str(member_id, 'member_id', 64)
    if (!target) throw new HttpError(400, 'member_id: whose credential this is')
    if (!mayIssue({ role: who.role, agent: who.agent, ownPerson: !!who.id }, kind, target === who.id))
      throw new HttpError(403, who.agent ? 'an agent cannot create credentials' : 'you can create agent credentials for yourself; machine credentials and other people\'s come from a team admin')
    let expires
    try {
      expires = expiryFor(kind, days)
    } catch (e) {
      throw new HttpError(e.status ?? 400, e.message)
    }
    const { rows } = await pool.query(
      'select 1 from team_members tm join members m on m.id = tm.member_id where tm.team_id = $1 and tm.member_id::text = $2 and m.revoked_at is null',
      [who.teamId, target]
    )
    if (!rows[0]) throw new HttpError(404, 'that person is not in this team')
    const token = `${kind === 'agent' ? 'ada' : 'add'}_${randomBytes(24).toString('base64url')}`
    const id = randomUUID()
    await pool.query(
      'insert into credentials (id, member_id, kind, name, team_id, token_hash, created_by, expires_at) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, target, kind, str(name, 'name', 200).trim(), kind === 'agent' ? who.teamId : null, sha256(token), who.name, expires]
    )
    return { id, name, kind, token, expiresAt: expires.toISOString(), team: kind === 'agent' ? who.teamName : undefined }
  },

  // A machine keeps its own credential alive; one that stops being used runs out. Agents are reissued instead.
  'POST /v1/credentials/renew': async (_req, _url, who) => {
    if (who.kind !== 'device') throw new HttpError(400, 'only a machine credential renews itself')
    const expires = expiryFor('device', DEFAULT_DAYS.device)
    await pool.query('update credentials set expires_at = $2 where id = $1', [who.credential, expires])
    return { expiresAt: expires.toISOString() }
  },

  'POST /v1/credentials/revoke': async (req, _url, who) => {
    const { id } = await body(req)
    const cid = str(id, 'id', 64)
    // Your own, or (as a team's admin) one of a person in the team.
    const { rowCount } = await pool.query(
      `update credentials set revoked_at = now() where id::text = $1 and revoked_at is null
       and (member_id::text = $2 or ($3 and member_id in (select member_id from team_members where team_id = $4)))`,
      [cid, who.id ?? '', who.role === 'admin', who.teamId]
    )
    if (!rowCount) throw new HttpError(404, 'no such credential')
    return { ok: true }
  },

  'GET /v1/whoami': async (_req, _url, who) => ({ ok: true, role: who.role, name: who.name, team: who.teamName, teamId: who.teamId, owner: who.owner }),

  // Members: an admin invites people (each gets a personal token, shown once) and can revoke them.
  'POST /v1/members': async (req, _url, who) => {
    admin(who)
    const { name } = await body(req)
    const token = `adm_${randomBytes(24).toString('base64url')}`
    const id = randomUUID()
    await pool.query('insert into members (id, name, token_hash) values ($1, $2, $3)', [id, str(name, 'name', 200), sha256(token)])
    await pool.query("insert into team_members (team_id, member_id, role) values ($1, $2, 'member')", [who.teamId, id])
    return { id, name, token }
  },

  'GET /v1/members': async (_req, _url, who) => {
    admin(who)
    const { rows } = await pool.query(
      `select m.id, m.name, m.created_at, m.revoked_at, tm.role from team_members tm join members m on m.id = tm.member_id
       where tm.team_id = $1 order by m.revoked_at nulls first, m.created_at desc limit 500`,
      [who.teamId]
    )
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at.toISOString(), revoked: !!r.revoked_at, role: r.role }))
  },

  'POST /v1/members/revoke': async (req, _url, who) => {
    admin(who)
    const { id } = await body(req)
    const mid = str(id, 'id', 64)
    // The workspace owner revokes a person everywhere; a team's admin takes them out of that team.
    if (who.owner) await pool.query('update members set revoked_at = now() where id = $1 and revoked_at is null', [mid])
    else await pool.query('delete from team_members where team_id = $1 and member_id = $2', [who.teamId, mid])
    return { ok: true }
  },

  'GET /v1/learnings': async (_req, url, who) => {
    // all=1: every lesson in the team, for backups.
    // Pages by id (after = the last id of the previous page) so a backup is complete however many lessons there are.
    if (url.searchParams.get('all') === '1') {
      // The id the previous page ended with; the first page (or anything that is not an id) starts from the lowest.
      const given = url.searchParams.get('after') ?? ''
      const after = /^[0-9a-f-]{36}$/i.test(given) ? given : '00000000-0000-0000-0000-000000000000'
      // Filtered in the query, so every page is full and paging by the last id stays complete.
      const rules = await repoRules.list(who.teamId)
      const { exact, like } = ruleSql(rules)
      const { rows } = await pool.query(
        `select * from learnings where team_id = $3 and id > $1::uuid ${rules.length ? 'and (repo = any($4) or repo like any($5))' : ''} order by id limit $2`,
        rules.length ? [after, LESSON_PAGE, who.teamId, exact, like] : [after, LESSON_PAGE, who.teamId]
      )
      return rows.map(learningRow)
    }
    const repo = str(url.searchParams.get('repo'), 'repo')
    if (!(await repoRules.accepts(repo, who.teamId))) return []
    const { rows } = await pool.query('select * from learnings where repo = $1 and team_id = $2 order by created_at limit 2000', [repo, who.teamId])
    return rows.map(learningRow)
  },

  'POST /v1/learnings': async (req, _url, who) => {
    const l = await body(req)
    // Overwriting a lesson (restoring a backup over a changed one) is the admin's call; adding is everyone's.
    if (l.replace === true) admin(who, 'overwrite lessons')
    await acceptRepo(str(l.repo, 'repo'), who)
    // A member's lessons carry their own name; only the admin restoring a backup keeps the names in it. No dates
    // in the future (they would outrank newer lessons).
    const author = who.role === 'admin' ? str(l.author, 'author', 200) : who.name
    await pool.query(
      `insert into learnings (id, repo, text, author, session, agent, created_at, team_id)
       values ($1, $2, $3, $4, $5, $6, least($7::timestamptz, now()), $8)
       on conflict (id) do ${l.replace === true ? 'update set repo = excluded.repo, text = excluded.text, author = excluded.author, session = excluded.session, agent = excluded.agent, created_at = excluded.created_at where learnings.team_id = excluded.team_id' : 'nothing'}`,
      [
        str(l.id, 'id', 64),
        str(l.repo, 'repo'),
        str(l.text, 'text', 4000),
        author,
        str(l.session, 'session'),
        oneOf(l.agent, AGENTS, 'agent'),
        time(l.createdAt, 'createdAt'),
        who.teamId
      ]
    )
    return { ok: true }
  },

  'PUT /v1/presence': async (req, _url, who) => {
    const rows = await body(req)
    if (!Array.isArray(rows) || rows.length > 500) throw new HttpError(400, 'expected an array of sessions')
    for (const p of rows) await acceptRepo(str(p?.repo, 'repo'), who)
    for (const p of rows) {
      await pool.query(
        // A row belongs to whoever created it; others (except the admin) cannot change it. Members appear under
        // their own name.
        `insert into presence (id, repo, user_name, machine, title, branch, agent, status, updated_at, owner, team_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9, $11)
         on conflict (id) do update set repo = $2, user_name = $3, machine = $4, title = $5, branch = $6,
           agent = $7, status = $8, updated_at = now(), team_id = $11
         where presence.owner = $9 or (presence.team_id = $11 and (presence.owner is null or $10))`,
        [
          str(p.id, 'id', 64),
          str(p.repo, 'repo'),
          who.role === 'admin' ? str(p.user, 'user', 200) : who.name,
          str(p.machine, 'machine', 200),
          str(p.title, 'title'),
          str(p.branch, 'branch'),
          oneOf(p.agent, AGENTS, 'agent'),
          oneOf(p.status, STATUSES, 'status'),
          ownerOf(who),
          who.role === 'admin',
          who.teamId
        ]
      )
    }
    return { ok: true }
  },

  'DELETE /v1/presence': async (req, _url, who) => {
    const ids = await body(req)
    if (!Array.isArray(ids) || ids.length > 500 || ids.some((i) => typeof i !== 'string')) throw new HttpError(400, 'expected an array of ids')
    await pool.query('delete from presence where id = any($1) and team_id = $4 and (owner = $2 or owner is null or $3)', [ids, ownerOf(who), who.role === 'admin', who.teamId])
    return { ok: true }
  },

  'GET /v1/presence': async (_req, url, who) => {
    const repos = url.searchParams.getAll('repo')
    const since = time(url.searchParams.get('since') ?? new Date(Date.now() - 60_000).toISOString(), 'since')
    // all=1: every live session in the team, on any project (people and remote agents).
    const all = url.searchParams.get('all') === '1'
    if (!repos.length && !all) return []
    const { rows } = await pool.query(
      all
        ? 'select * from presence where team_id = $2 and updated_at >= $1 order by updated_at desc limit 500'
        : 'select * from presence where team_id = $3 and repo = any($2) and updated_at >= $1 order by updated_at desc limit 500',
      all ? [since, who.teamId] : [since, repos, who.teamId]
    )
    return (await acceptedOnly(rows, (r) => r.repo, who)).map(presenceRow)
  }
}

// Rows nobody refreshed for a day are gone for good.
setInterval(() => void pool.query(`delete from presence where updated_at < now() - interval '1 day'`).catch(() => {}), 3_600_000)

const handleMcp = mcp({
  pool,
  acceptRepo: (key, teamId) => repoRules.accepts(key, teamId),
  repoRefusal: refusal,
  // For invite codes made over MCP: where members reach this server, and how it is hosted.
  publicUrl: process.env.PUBLIC_URL,
  kind: process.env.AGENTDECK_KIND ?? 'selfhosted',
  version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
})

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  try {
    if (url.pathname === '/health') return send(200, { ok: true })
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
      const [status, out] = await handleMcp(await body(req), who, req.headers)
      if (out === undefined) {
        res.writeHead(status)
        return res.end()
      }
      return send(status, out)
    }
    const route = routes[`${req.method} ${url.pathname}`]
    if (!route) return send(404, { error: 'not found' })
    const who = await identify(req, req.method + ' ' + url.pathname === 'GET /v1/teams')
    if (!who) return send(401, { error: 'invalid token' })
    send(200, await route(req, url, who))
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { error: e.message })
    console.error(e)
    send(500, { error: 'internal error' })
  }
}).listen(Number(PORT), () => console.log(`AgentDeck team server on :${PORT}`))

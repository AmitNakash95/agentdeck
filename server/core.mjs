// The team server's rules, without a host: shared lessons, live sessions, tickets, the board, skills, tools and queues.
// It reads no environment, opens no port and starts no timer, so the same rules run anywhere JavaScript does.
// index.mjs hosts it on Node and Postgres (Docker, and every cloud in deploy/); docs/hosting.md says how to host it elsewhere.
import { secretIn, secretMessage } from './secrets.mjs'
import { MODES, personalIn, personalRefusal, personalWarning } from './personal.mjs'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { mcp } from './mcp.mjs'
import { NOTHING, accepts, both, covers, inRules, normalizeRule, notYours, refusal, RepoRules, ruleValues } from './repos.mjs'
import { queueRoutes } from './queues.mjs'
import { agentRoutes, profileRoutes } from './agents.mjs'
import { MAX_LISTED, MIN_HISTORY_DAYS, TICKET, forgetOlder, historyDaysOf, listedAs, modelOf, reasonOf, ticketRepos, work } from './work.mjs'
import { serverRoutes } from './teams.mjs'
import { board } from './board.mjs'
import { ContextError, TEAM_SCOPE, contextInput, contextRow } from './context.mjs'
import { LABELS, decisionRow, details, historyEntry, norm, record, replacedAs, suggest, takeLesson, visible, LIMITS, lessonLimits, lessonMaximums, wholeIn } from './review.mjs'
import { lessonMeta, lessonRoutes } from './lessons.mjs'
import { askRoutes } from './asks.mjs'
import { helpDesk, helpRoutes } from './help.mjs'
import { passkeys, passkeyRoutes } from './passkeys.mjs'
import { sso } from './sso.mjs'
import { oauth, sameOrigin } from './oauth.mjs'
import { ACCESS_PREFIX, lifetimes, sessionStore } from './sessions.mjs'
import { badValue, downloadsAndRuns, hiddenIn, oneLine, noSlash, pathsClash, readBody, requestUrl, stored } from './input.mjs'

const AGENTS = new Set(['claude', 'codex', 'gemini', 'ollama', 'atomic', 'shell', 'mcp'])
const STATUSES = new Set(['running', 'waiting', 'exited'])
const MAX_BODY = 1_000_000

function admin(who, what = 'manage members') {
  if (who.role !== 'admin') throw new HttpError(403, `only the team admin can ${what}`)
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const sha256 = (t) => createHash('sha256').update(t).digest('hex')

/** Who owns a presence row: the member's id, or 'admin'. */
export const ownerOf = (who) => who.id ?? 'admin'

async function body(req) {
  const text = await readBody(req, MAX_BODY)
  if (text === null) throw new HttpError(413, 'body too large')
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
  // Every route takes an object or a list.
  if (data === null || typeof data !== 'object') throw new HttpError(400, 'invalid JSON')
  // What a signed-in person or agent sends to be kept is read for keys first. Not the sign-in routes, which carry them.
  if (req.screen) req.warning = await req.screen(data)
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
  return v.toLowerCase()
}
/** Lessons per page when listing a whole team (backups). */
const LESSON_PAGE = 2000
// What is read about several repositories at once, each a fixed text: see `inRules`.
const LESSONS = `select * from learnings where id > $1::uuid and ${inRules(3)} order by id limit $2`
const APPROVED_LESSONS = `select * from learnings where id > $1::uuid and status is null and ${inRules(3)} order by id limit $2`
const DECISIONS = `select * from decisions where id > $1::uuid and created_at >= $2 and ${inRules(4)} order by id limit $3`
const LIVE = `select * from presence where updated_at >= $1 and ${inRules(2)} order by updated_at desc limit 5000`
const LIVE_ON = `select * from presence where updated_at >= $1 and repo = any($5) and ${inRules(2)} order by updated_at desc limit 5000`
const oneOf = (v, set, name) => {
  if (!set.has(v)) throw new HttpError(400, `invalid ${name}`)
  return v
}
const ISO_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:(Z)|([+-]\d{2}):?(\d{2})?)?)?$/i
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*'
/** "Jan 1, 2026", "Thu, 1 Jan 2026", "2026/1/1", "1/31/2026": Date also makes a day out of "1" or "room 12". */
const OTHER_DATE = new RegExp(`^(?:[a-z]{3,9},? )?(?:\\d{1,2} ${MONTH}|${MONTH} \\d{1,2}),? \\d{4}\\b|^\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}\\b|^\\d{1,2}/\\d{1,2}/\\d{4}\\b`, 'i')
const NAMES_ZONE = /\b(?:z|gmt|utc|[ecmp][sd]t)\b|:\d{2} ?[+-]\d{2}/i
/**
 * A time in the one form every store keeps in order. ISO 8601 is what the app sends, and only days that exist: not 2026-02-30.
 * Other forms a date can be written in ("Jan 1 2026") are read too. UTC when it names no zone.
 */
const time = (v, name) => {
  if (typeof v !== 'string') throw new HttpError(400, `invalid ${name}`)
  const iso = ISO_TIME.exec(v)
  let at
  if (iso) {
    const [, day, hours = '00:00', , offset, minutes = '00'] = iso
    if (new Date(`${day}T00:00Z`).toJSON()?.startsWith(day)) at = new Date(`${day}T${hours}${offset ? `${offset}:${minutes}` : 'Z'}`)
  } else if (OTHER_DATE.test(v)) at = new Date(NAMES_ZONE.test(v) ? v : `${v} UTC`)
  if (!(at?.getUTCFullYear() >= 1 && at.getUTCFullYear() <= 9999)) throw new HttpError(400, `invalid ${name}`)
  return at.toISOString()
}
/** Where a page of a backup starts: after the id the previous page ended with, or (anything that is not an id) at the lowest. */
const pageAfter = (url) => {
  const given = url.searchParams.get('after') ?? ''
  return UUID.test(given) ? given.toLowerCase() : '00000000-0000-0000-0000-000000000000'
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
  ...(r.reason ? { reason: r.reason } : {}),
  ...(r.model ? { model: r.model } : {}),
  updatedAt: r.updated_at.toISOString(),
  ...(r.tickets?.length ? { tickets: r.tickets } : {})
})

/** What an admin approves is kept exactly as sent, so it is refused when part of it cannot be seen. */
const seenWhole = (text, name) => {
  const why = hiddenIn(text, name)
  if (why) throw new HttpError(400, why)
}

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
    seenWhole(f.content, path)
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

function toolInput(t) {
  const type = t?.type === 'command' ? 'command' : t?.type === 'note' ? 'note' : null
  if (!type) throw new HttpError(400, 'type: command or note')
  const name = str(t?.name, 'name', 64)
  if (!TOOL_NAME.test(name)) throw new HttpError(400, 'name: lowercase letters, digits, dots, dashes and underscores')
  const content = str(t?.content, 'content', 100_000)
  seenWhole(content, name)
  if (type === 'command' && downloadsAndRuns(content)) throw new HttpError(400, 'a command may not download and run code')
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

const tickets = (v) => {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > 20 || v.some((t) => typeof t !== 'string' || !TICKET.test(t))) throw new HttpError(400, 'invalid tickets')
  return v
}

const AGENT_PREFIX = 'agent_'
const FEED_PREFIX = 'feed_'

// Reading the board, and signing out of it.
const BOARD_ROUTES = new Set(['GET /v1/board', 'GET /v1/events', 'DELETE /v1/session'])
// Besides /mcp: what the hook reporter calls. Everything else, saving an approved lesson above all, needs a person's token.
const AGENT_ROUTES = new Set(['GET /v1/repos', 'PUT /v1/presence', 'DELETE /v1/presence', 'GET /v1/claims', 'PUT /v1/work', 'POST /v1/lessons/give', 'POST /v1/lessons/mark'])
// The web console: the board, lesson review and the member list, and nothing an app or an agent does.
const WEB_ROUTES = new Set(['GET /v1/whoami', 'GET /v1/board', 'GET /v1/events', 'GET /v1/learnings', 'POST /v1/learnings/decide', 'POST /v1/erase', 'GET /v1/members', 'POST /v1/members', 'POST /v1/members/invite', 'POST /v1/members/revoke', 'POST /v1/members/role', 'DELETE /v1/session',
  // Asking the team for help: these refuse every other sign-in.
  'GET /v1/help', 'POST /v1/help/settings', 'POST /v1/help/open', 'POST /v1/help/approve', 'POST /v1/help/cancel', 'POST /v1/help/skill', 'POST /v1/help/choose', 'POST /v1/help/offer', 'POST /v1/help/app', 'POST /v1/help/app/remove', 'POST /v1/help/notify', 'POST /v1/help/notify/off',
  'GET /v1/web/passkeys', 'POST /v1/web/passkeys/options', 'POST /v1/web/passkeys', 'POST /v1/web/passkeys/remove',
  // The team's settings. Each route checks itself who may: an admin, or the team's creator.
  'GET /v1/repos', 'POST /v1/repos', 'POST /v1/repos/remove', 'POST /v1/settings/review', 'GET /v1/settings/limits', 'POST /v1/settings/limits', 'GET /v1/savers', 'POST /v1/savers', 'GET /v1/server', 'POST /v1/server/teams', 'POST /v1/server/teams/close', 'POST /v1/server/teams/enter', 'GET /v1/server/overview', 'POST /v1/server/settings'])
/**
 * What a sign-in that only reads may still send: signing in and out, saying what it is working on, and being given lessons.
 * Everything else that is not a GET keeps something for the team, so a new route is closed to readers until listed here.
 */
const READER_ROUTES = new Set(['PUT /v1/presence', 'DELETE /v1/presence', 'DELETE /v1/work/tokens', 'POST /v1/session', 'DELETE /v1/session', 'POST /v1/agent-token', 'POST /v1/feed-token', 'DELETE /v1/feed-token', 'POST /v1/board/link', 'POST /v1/board/session', 'POST /v1/lessons/give', 'POST /v1/web/passkeys/options', 'POST /v1/web/passkeys', 'POST /v1/web/passkeys/remove', 'POST /v1/help/cancel', 'POST /v1/help/notify/off', 'POST /v1/help/app/remove'])
const FEED_ROUTES = new Set(['GET /v1/claims', 'GET /v1/events', 'GET /v1/learnings'])

const PAGE_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-cache'
}

/**
 * Failed sign-ins per client address: after 30 in a minute, further requests from it are refused for the rest of
 * that minute. A valid token is still accepted, so this slows noise rather than guessing: tokens are long and random. (Behind a proxy every client shares the proxy's address; the limit
 * is generous enough for a team.)
 */
export function failedSignIns(max = 30) {
  const failures = new Map()
  return {
    limited(address) {
      const f = failures.get(address)
      return !!f && f.until > Date.now() && f.count >= max
    },
    failed(address) {
      const now = Date.now()
      const f = failures.get(address)
      if (!f || f.until < now) failures.set(address, { count: 1, until: now + 60_000 })
      else f.count++
      if (failures.size > 10_000) failures.clear()
    }
  }
}

/** Context sets, skills and tools in one page. Each can be large. */
const PAGE = 50
// What one person sees of the context sets, skills and tools: everything but replaced ones when $1 (an admin), else the
// approved ones and $2's own proposals. Fixed texts, so whoever asks is only ever a value. A page is the ids after $3.
const SHARED = {
  initial_context: {
    whole: `select * from initial_context where (($1 and status <> 'superseded') or (not $1 and (status = 'approved' or (author_id = $2 and status = 'proposed')))) order by scope, created_at limit 2000`,
    page: `select * from initial_context where (($1 and status <> 'superseded') or (not $1 and (status = 'approved' or (author_id = $2 and status = 'proposed')))) and id > $3 order by id limit $4`
  },
  skills: {
    whole: `select * from skills where (($1 and status <> 'superseded') or (not $1 and (status = 'approved' or (author_id = $2 and status = 'proposed')))) order by name, created_at limit 1000`,
    page: `select * from skills where (($1 and status <> 'superseded') or (not $1 and (status = 'approved' or (author_id = $2 and status = 'proposed')))) and id > $3 order by id limit $4`
  },
  team_tools: {
    whole: `select * from team_tools where (($1 and status <> 'superseded') or (not $1 and (status = 'approved' or (author_id = $2 and status = 'proposed')))) order by repo_key, name, created_at limit 2000`,
    page: `select * from team_tools where (($1 and status <> 'superseded') or (not $1 and (status = 'approved' or (author_id = $2 and status = 'proposed')))) and id > $3 order by id limit $4`
  }
}
const PAGE_CURSOR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MOST_HISTORY_DAYS = 36_500

/**
 * A team server for a host to run. Only `pool` is required.
 *
 * pool: where everything is kept. `query(text, params)` answers { rows, rowCount }; `batch(statements, { lock })` runs several
 *   [text, params] together or not at all, one holder of a lock at a time. See postgres.mjs and d1.mjs.
 * adminTokens: the creator's own tokens. Members' tokens are kept in the database.
 * signIn(token): a host's own sign-in, asked about a token AgentDeck does not know. Answers { id, name, role, owner } for someone
 *   in the members table, or null.
 * keyStands(hash): whether the host's own token with this SHA-256 (hex) still signs somebody in. Agent, feed and board tokens made
 *   with one are asked about here each time, so they end with it.
 * hostMembers: the host decides who is in the team, so inviting, removing and promoting are refused here, and everyone's sessions
 *   are listed under the name the host gives them.
 * ticketsOnly: only sessions on a ticket are listed, under the ticket instead of their title and branch.
 * browserUser({ headers }): for a host with hostMembers that signs browsers in itself: who the request is from, as signIn
 *   answers it ({ id, name, role } of someone in the members table), or null. With it the web console and an assistant's
 *   connect page work without invite codes. reposOf still applies.
 * browserDays: how long such a sign-in of an assistant lasts before the browser is asked again, 1 (the default) to 30.
 *   Revoking the member ends it at once.
 * reposOf(who): the repositories one person sees, asked about everybody who is not an admin. Answers null for every one, or a list of
 *   host/owner/name and host/owner/*, where an empty list is none. What is about another repository is then left out for them, and
 *   refused from them. `who.id` is the person, also for their agent, feed and board, which are members even when an admin made them;
 *   it is missing for the creator's own and for a route the host runs itself. Without this, everybody in the team sees everything.
 * readOnly(who): true for somebody who reads lessons and the board but saves nothing, asked about everybody who is not an admin,
 *   as reposOf is. It covers everything kept for the team, over the app's routes and over MCP; their sessions are still listed.
 * pages: the board's page, { '/board': { type, text } }.
 * historyDays: delete activity history (see forgetOlder in work.mjs) older than this, 30 or more, when cleanUp runs. Without
 *   it everything is kept.
 * serverSettings(): for a server with several teams (teams.mjs), { defaults, maximums } it sets for all of them.
 * serverAdmin: the same server's teams and settings, for the creator to manage. Only the first team is given it.
 * lessonMaximums: the most an admin can set the lesson limits to ({ lessonsPerMinute, lessonsPerDay, suggestionsWaiting }).
 * attempts: counts wrong tokens (failedSignIns by default, in memory).
 * background(promise): work that outlives its request (the webhook), for a host that stops once it has answered.
 * onAnswer({ who, address, method, path, tools, status }): told about each answered request, for a host's own audit log. `tools` is what an
 *   agent did over MCP, by name: not what was refused.
 */
export function teamServer({
  pool,
  adminTokens = [],
  signIn = async () => null,
  keyStands = async () => true,
  hostMembers = false,
  oidc = null,
  oidcFetch,
  /** How long invites, sign-ins and agent tokens last (see lifetimes in sessions.mjs). */
  life: lifeSettings,
  ticketsOnly = false,
  reposOf,
  readOnly,
  browserUser,
  browserDays = 1,
  historyDays,
  lessonMaximums: maximumsGiven,
  serverSettings,
  serverAdmin,
  furtherTeam = false,
  ownerRemoved,
  teamName = 'AgentDeck team',
  publicUrl,
  kind = 'selfhosted',
  version = '',
  pages = {},
  /** Extra addresses an assistant's browser sign-in may return to, besides Claude's and this computer's. */
  oauthRedirects = [],
  webhookUrl,
  webhookSecret,
  attempts = failedSignIns(),
  // Challenges cost a row each, so one address gets only so many a minute.
  challenges = failedSignIns(300),
  background = () => {},
  onAnswer = () => {},
  onError = (e) => console.error(e)
}) {
  const tokens = adminTokens.map((t) => Buffer.from(t))
  if (tokens.some((t) => t.length < 16)) throw new Error('an admin token must be at least 16 characters')
  const repoRules = new RepoRules(pool)
  const keepDays = historyDaysOf(historyDays)
  const ownMaximums = lessonMaximums(maximumsGiven)

  /** The maximums and standard values in force: the host's, lowered by what a server with several teams sets for all. */
  async function inForce() {
    const set = (await serverSettings?.()) ?? { defaults: {}, maximums: {} }
    const maximums = Object.fromEntries(Object.entries(ownMaximums).map(([name, most]) => [name, Math.min(most, set.maximums[name] ?? most)]))
    const days = [keepDays, set.maximums.historyDays].filter(Boolean)
    return { maximums, standards: set.defaults, mostDays: days.length ? Math.min(...days) : null, standardDays: set.defaults.historyDays ?? null }
  }

  /** What the host answered about one person, checked: a wrong answer is an error, never "every repository". */
  const ownRules = (given) => {
    if (given === null) return null
    const rules = Array.isArray(given) ? given.map(normalizeRule) : [null]
    if (rules.includes(null)) throw new Error('reposOf answers null (every repository) or a list of host/owner/name and host/owner/*')
    return rules
  }
  const answers = new WeakMap()
  /** The repositories somebody sees: null for every one, or rules. Asked once a request; a host that runs routes itself may keep one `who`, so it is asked again after 5 seconds. */
  async function reposFor(who) {
    // `who` is read before anything else, so a route that forgets to say who asks breaks on every server, not only where people are limited.
    if (who.role === 'admin' || !reposOf) return null
    const known = answers.get(who)
    if (known && Date.now() - known.at < 5_000) return known.rules
    const { keyHash, adminHash, ...person } = who
    const rules = (async () => ownRules(await reposOf(person)))()
    answers.set(who, { at: Date.now(), rules })
    rules.catch(() => answers.delete(who))
    return rules
  }
  /** Whether this person sees a repository. */
  async function maySee(key, who) {
    const own = await reposFor(who)
    return !own || covers(own, key)
  }
  /** Whether this person may claim a ticket from a session on `repo`: not an issue of a repository they do not see. */
  async function mayClaim(who, ticket, repo) {
    // Holding a ticket stops others from taking it: not for somebody who only reads.
    if (who.reader) return false
    const where = ticketRepos(ticket, repo)
    if (!where) return true
    for (const key of where) if (await maySee(key, who)) return true
    return false
  }
  /** Why this person may not use a repository here, or null when they may. */
  async function whyNot(key, who) {
    if (!(await repoRules.accepts(key))) return refusal(key)
    return (await maySee(key, who)) ? null : notYours(key)
  }
  /** Refuses a repository the team does not accept, or this person may not see (403). */
  async function acceptRepo(key, who) {
    const why = await whyNot(key, who)
    if (why) throw new HttpError(403, why)
  }
  /** Drops rows of repositories this person may not see, or the team no longer accepts (written before its admin listed them). */
  const acceptedOnly = async (rows, keyOf, who, applies = () => true) => {
    const rules = await repoRules.list()
    const own = await reposFor(who)
    if (!rules.length && !own) return rows
    return rows.filter((r) => !applies(r) || (accepts(rules, keyOf(r)) && (!own || covers(own, keyOf(r)))))
  }
  /** The values for `inRules` that leave out the repositories this person may not see, so that a limit counts only what they do. */
  const within = async (who) => ruleValues(await reposFor(who))
  /** The same with the team's own list, for what is read in pages: every page is then full, and paging by the last id stays complete. */
  const listedFor = async (who) => {
    const rules = await repoRules.list()
    const own = await reposFor(who)
    if (own) return ruleValues(both(rules, own))
    return ruleValues(rules.length ? rules : null)
  }
  /** Lessons as this person may read them: each names only the repositories they see. One that is there as another repository's too is about the one they asked for. */
  async function lessonsFor(who, rows, asked) {
    const own = await reposFor(who)
    if (!own) return rows
    return rows.map((r) => {
      const { repos, ...meta } = r.meta ?? {}
      const seen = repos?.filter((repo) => covers(own, repo))
      return { ...r, repo: covers(own, r.repo) ? r.repo : asked, meta: { ...meta, ...(seen?.length ? { repos: seen } : {}) } }
    })
  }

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

  /** How many days of activity history the team's creator chose to keep: null when they chose nothing. */
  async function teamHistoryDays() {
    const { rows } = await pool.query("select value from team_settings where key = 'history_days'")
    const days = Number(rows[0]?.value)
    return wholeIn(days, MIN_HISTORY_DAYS, MOST_HISTORY_DAYS) ? days : null
  }

  /** The days kept in fact: the team's choice or the server's standard, never above the maximum. Null keeps everything. */
  async function daysKept() {
    const { mostDays, standardDays } = await inForce()
    const set = [mostDays, (await teamHistoryDays()) ?? standardDays].filter(Boolean)
    return set.length ? Math.min(...set) : null
  }

  const limitsAnswer = async () => {
    const { maximums, mostDays, standardDays } = await inForce()
    return {
      limits: await lessonLimits(pool, inForce),
      maximums,
      // What is kept in fact: the maximum may have been lowered since the creator chose.
      historyDays: ((await teamHistoryDays()) ?? standardDays) && (await daysKept()),
      hostHistoryDays: mostDays,
      // What a team that chooses nothing gets, where the server sets one for all its teams.
      standardHistoryDays: standardDays && Math.min(standardDays, mostDays ?? standardDays),
      minHistoryDays: MIN_HISTORY_DAYS
    }
  }

  /**
   * The context sets, skills or tools one person sees (everything but replaced ones for an admin, else the approved ones
   * and their own proposals). With ?page=<cursor> they come PAGE at a time, by id, and `next` is the cursor after them.
   * Without it, as older apps ask, all at once in the order they show.
   */
  async function shared(url, who, table) {
    const after = url.searchParams.get('page')
    if (after && !PAGE_CURSOR.test(after)) throw new HttpError(400, 'invalid page')
    const seen = [who.role === 'admin', ownerOf(who)]
    if (after === null) return { rows: (await pool.query(SHARED[table].whole, seen)).rows }
    const { rows } = await pool.query(SHARED[table].page, [...seen, after || '00000000-0000-0000-0000-000000000000', PAGE + 1])
    return { rows: rows.slice(0, PAGE), next: rows.length > PAGE ? rows[PAGE - 1].id : null }
  }

  /** The bare list for a request without ?page, as before. */
  const answered = (next, items) => (next === undefined ? items : { items, next })

  /** A lesson's optional details as sent, or a 400 naming the bad one. */
  async function metaOf(input, who) {
    const { meta, error } = lessonMeta(input)
    if (error) throw new HttpError(400, error)
    for (const repo of meta?.repos ?? []) await acceptRepo(repo, who)
    return meta
  }

  const life = { ...lifetimes(), ...lifeSettings }
  const adminHashes = () => tokens.map((t) => sha256(t))
  const signIns = sessionStore({ pool, HttpError, life, adminHashes, ssoDays: oidc?.days })
  // Where the host decides who is in the team, there are no invite codes to sign in with.
  if (browserUser && !hostMembers) throw new Error('browserUser is for a host that decides who is in the team (hostMembers)')
  if (!wholeIn(browserDays, 1, 30)) throw new Error('browserDays must be a whole number from 1 to 30')

  /** The host's answer for a browser, held to the members table: someone revoked or unknown is nobody. */
  async function inBrowser(headers) {
    const theirs = await browserUser({ headers })
    if (!theirs?.id) return null
    const { rows } = await pool.query('select id, name, role from members where id = $1 and revoked_at is null', [theirs.id])
    return rows[0] ?? null
  }

  // Where the host decides who is in the team, it signs its own browsers in.
  const keys = passkeys({ pool, HttpError, adminHashes, elsewhere: furtherTeam, ownerRemoved })
  const passkeysHere = !hostMembers && Object.hasOwn(pages, '/passkey.js')
  const assistants = (!hostMembers || browserUser) && oauth({ keys: passkeysHere ? keys : null, pool, HttpError, signIns, teamName, redirects: oauthRedirects, adminHashes, attempts, challenges, browser: browserUser && inBrowser, browserDays })
  const single = oidc && sso({ pool, config: oidc, HttpError, signIns, ...(oidcFetch ? { fetch: oidcFetch } : {}) })

  /** Admin tokens come from the host (TEAM_TOKEN); members get their own tokens from an admin (stored hashed). */
  /** Whether the host says this person only reads. A wrong answer is an error, never "may save". */
  async function onlyReads(who) {
    if (who.role === 'admin' || !readOnly) return false
    const { keyHash, adminHash, ...person } = who
    const answer = await readOnly(person)
    if (typeof answer !== 'boolean') throw new Error('readOnly answers true or false')
    return answer
  }
  const cannotSave = () => `Your sign-in can only read: ${teamName} does not take anything saved from it.`

  /** What the team does about personal details: warn (the default), block or off. */
  async function personalMode() {
    const { rows } = await pool.query("select value from team_settings where key = 'personal_data'")
    return MODES.has(rows[0]?.value) ? rows[0].value : 'warn'
  }
  /** Reads what is about to be kept: a key is always refused; a personal detail as the team chose. */
  async function screen(data, how) {
    const secret = secretIn(data, how)
    if (secret) return { refused: secretMessage(secret) }
    const personal = personalIn(data)
    if (!personal) return {}
    const mode = await personalMode()
    return mode === 'block' ? { refused: personalRefusal(personal) } : mode === 'warn' ? { warning: personalWarning(personal) } : {}
  }

  const bearer = (req) => (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim()

  async function identify(req, address) {
    const raw = bearer(req)
    // A valid token always works: the limit below is only for wrong ones, so one bad client cannot lock out the others.
    const who = raw ? await lookup(raw) : null
    if (who) return who
    if (await attempts.limited(address)) throw new HttpError(429, 'too many failed sign-ins; try again in a minute')
    await attempts.failed(address)
    return null
  }

  async function lookup(raw) {
    const given = Buffer.from(raw)
    if (tokens.some((t) => t.length === given.length && timingSafeEqual(t, given))) return { role: 'admin', name: 'admin', owner: true, adminHash: sha256(raw) }
    if (teamBoard.isKey(raw)) return teamBoard.identify(raw)
    if (raw.startsWith(ACCESS_PREFIX)) return signedIn(raw)
    if (raw.startsWith(AGENT_PREFIX) || raw.startsWith(FEED_PREFIX)) return agent(raw)
    // A permanent member token from before sign-ins rotated: good for one thing only, being swapped for a rotating one.
    const { rows } = await pool.query('select id, name, role from members where token_hash = $1 and revoked_at is null', [sha256(raw)])
    if (rows[0]) return { role: rows[0].role, name: rows[0].name, id: rows[0].id, old: true }
    const theirs = await signIn(raw)
    return theirs && { ...theirs, keyHash: sha256(raw) }
  }

  /**
   * An agent's token (see POST /v1/agent-token): its owner's name, never their rights, and only the routes in AGENT_ROUTES.
   * It stops working when the member is removed, the admin token it was made with is changed, or the host's own token it was made
   * with ends.
   */
  /** Someone who came in by single sign-on holds tokens that outlast it: they work only while a sign-in of theirs does. */
  async function signOnLapsed(memberId) {
    const theirs = await pool.query('select 1 as x from sso_members where member_id = $1', [memberId])
    if (!theirs.rows.length) return false
    const live = await pool.query('select ends_at, expires_at from sessions where member_id = $1 order by ends_at desc limit 20', [memberId])
    return !live.rows.some((r) => r.ends_at.getTime() > Date.now() && r.expires_at.getTime() > Date.now())
  }

  /** An access token of a sign-in (see sessions.mjs): the server token's holder, or a member. */
  async function signedIn(raw) {
    const s = await signIns.check(raw)
    if (!s) return null
    let who
    // Changing the server's token ends the sign-ins made with it.
    if (s.admin_hash) {
      if (!adminHashes().includes(s.admin_hash)) return null
      who = { role: 'admin', name: s.name || 'admin', owner: true, adminHash: s.admin_hash, session: s.id }
    } else {
      const { rows } = await pool.query('select id, name, role from members where id = $1 and revoked_at is null', [s.member_id])
      if (!rows[0]) return null
      who = { role: rows[0].role, name: rows[0].name, id: rows[0].id, session: s.id }
    }
    if (!s.scope) return who
    // An assistant signed in through the browser reaches /mcp only, and without the person's rights unless they gave them.
    if (s.scope === 'mcp-agent') return { ...who, role: 'member', owner: false, agent: true, only: 'mcp' }
    return { ...who, only: s.scope === 'web' ? 'web' : 'mcp' }
  }

  async function agent(raw) {
    const { rows } = await pool.query(
      'select a.member_id, a.admin_hash, a.kind, a.created_at, a.name as admin_name, m.name from agent_tokens a left join members m on m.id = a.member_id and m.revoked_at is null where a.token_hash = $1',
      [sha256(raw)]
    )
    const a = rows[0]
    if (!a) return null
    // Agent and feed tokens run out; make a new one where the old was used.
    if (a.created_at.getTime() + (a.kind === 'feed' ? life.feedDays : life.agentDays) * 86_400_000 <= Date.now()) return null
    const scope = a.kind === 'feed' ? { feed: true } : { agent: true }
    if (a.member_id && (await signOnLapsed(a.member_id))) return null
    if (a.member_id) return a.name && (!a.admin_hash || (await keyStands(a.admin_hash))) ? { role: 'member', name: a.name, id: a.member_id, ...scope } : null
    return tokens.some((t) => sha256(t) === a.admin_hash) ? { role: 'member', name: a.admin_name, ...scope } : null
  }

  /** What can be approved, and what makes two versions the same thing: approving one replaces the other. */
  const APPROVED = { tool: ['team_tools', 'repo_key, name'], set: ['initial_context', 'scope'], skill: ['skills', 'name'] }

  /**
   * Approving a tool, a set or a skill replaces the approved one with the same name (on that project, or for that scope), together
   * or not at all. Two approvals at once would each miss the other's row and both stay approved: the second waits for the first.
   * Approved first, then the old one replaced: if this one was withdrawn meanwhile, nothing changes and the old one stays.
   */
  async function putInForce(what, id, by) {
    const [table, same] = APPROVED[what]
    // Looked at again: one that waited since before hidden characters were refused.
    const row = (await pool.query(`select * from ${table} where id = $1`, [id])).rows[0]
    if (row?.content) seenWhole(row.content, row.name)
    if (row?.prompt) seenWhole(row.prompt, 'prompt')
    for (const f of row?.files ?? []) seenWhole(f.content, f.path ?? f.name)
    const [done] = await pool.batch(
      [
        [`update ${table} set status = 'approved', decided_by = $2, decided_at = now() where id = $1 returning id`, [id, by]],
        [`update ${table} set status = 'superseded' where status = 'approved' and id <> $1 and (${same}) = (select ${same} from ${table} where id = $1)`, [id]]
      ],
      { lock: `agentdeck:approve:${what}` }
    )
    if (!done.rows.length) throw new HttpError(404, `no such ${what}`)
  }

  async function listSavers() {
    const { rows } = await pool.query('select id from team_savers order by id')
    return rows.map((r) => r.id)
  }

  /** A member's proposals wait for an admin, and each can be large: a limit keeps the list readable and the database small. */
  async function roomToPropose(table, who) {
    if (who.role === 'admin') return
    const { rows } = await pool.query(`select count(*)::int as n from ${table} where author_id = $1 and status = 'proposed'`, [ownerOf(who)])
    if (rows[0].n >= 50) throw new HttpError(429, 'you have 50 proposals waiting; an admin needs to review some first')
  }

  /** Where the host decides who is in the team, it is done there. */
  function ownMembers() {
    if (hostMembers) throw new HttpError(409, `${teamName} gets its members from the service that hosts it; add, change or remove people there`)
  }

  const log = work({ pool, webhookUrl, webhookSecret, background })

  /** Whose name a session is listed under. The creator's token has no name of its own, so an admin's app says it. */
  const listedUnder = (who, given, name = 'user') => (who.role === 'admin' && !hostMembers ? line(given, name, 200) : who.name)

  const teamBoard = board({ pool, log, body, HttpError, teamName, tokens: adminTokens, keyStands, hostMembers, helpers: { listedUnder, line, str, oneOf, tickets, acceptRepo, acceptedOnly, within, ownerOf, AGENTS } })

  const lessons = lessonRoutes({ pool, body, HttpError, ownerOf, acceptRepo, within, lessonsFor, log, tickets, uid })

  /**
   * Somebody is no longer in the team: every way in, and what would go on showing them at work. What they made stays, until an
   * admin erases it. Answers whether they were in the team; asked again, it clears what a failure left.
   */
  async function removeMember(id) {
    const { rowCount } = await pool.query('update members set revoked_at = now() where id = $1 and revoked_at is null', [id])
    const listed = [
      // Whose these were, for erasing their activity later: a session from before that was kept has no other trace of it.
      ['insert into session_members (session, member) select id, $1 from presence where owner = $1 on conflict do nothing', [id]],
      ['insert into session_members (session, member) select session, $1 from ticket_claims where member = $1 on conflict do nothing', [id]],
      ['delete from presence where owner = $1 returning *', [id]]
    ]
    const ways = ['invites', 'oauth_codes', 'agent_tokens', 'board_keys'].map((table) => [`delete from ${table} where member_id = $1`, [id]])
    const devices = ['passkeys', 'help_notify', 'help_approvers'].map((table) => [`delete from ${table} where member = $1`, [id]])
    const done = await pool.batch([...listed, ...ways, ...devices, ['delete from review_asks where from_id = $1 or to_id = $1', [id]], ['delete from team_queue_claims where member = $1', [id]]])
    await log.ended(done[2].rows)
    await log.releaseAll(id)
    return rowCount > 0
  }

  /** Takes sessions off the list: your own, or anyone's for the admin. */
  async function unlist(ids, who) {
    const { rows } = await pool.query('delete from presence where id = any($1) and (owner = $2 or owner is null or $3) returning *', [ids, ownerOf(who), who.role === 'admin'])
    await log.ended(rows)
  }

  /** A token with less than its maker's rights. Stored hashed; the newest twenty of each kind per person stay. */
  async function mint(req, who, prefix, kind) {
    const { name } = await body(req)
    const token = `${prefix}${randomBytes(24).toString('base64url')}`
    // The token it is made with, when that is not a member's own: the creator's, or the host's.
    const madeWith = who.keyHash ?? who.adminHash ?? null
    await pool.query('insert into agent_tokens (token_hash, member_id, admin_hash, name, kind) values ($1, $2, $3, $4, $5)', [sha256(token), who.id ?? null, madeWith, who.id ? '' : line(name || 'admin', 'name'), kind])
    await pool.query('delete from agent_tokens where kind = $2 and member_id is not distinct from $1 and token_hash not in (select token_hash from agent_tokens where kind = $2 and member_id is not distinct from $1 order by created_at desc limit 20)', [who.id ?? null, kind])
    return token
  }

  // A server with teams (teams.mjs) has the owner's switch. A host that runs one team itself has none, and help stays on.
  const helpOn = async () => !serverSettings || !!(await serverSettings()).help
  const desk = helpDesk({ pool, maySee, acceptRepo, teamName, creator: adminTokens.length > 0, enabled: helpOn })

  const routes = {
    ...(serverAdmin ? serverRoutes(serverAdmin, body, HttpError) : {}),
    ...teamBoard.routes,
    ...lessons.routes,
    ...helpRoutes({ desk, body, HttpError }),
    ...passkeyRoutes({ keys, body, HttpError, hostMembers }),
    ...askRoutes({ pool, body, HttpError, ownerOf, uid, line, teamName, maySee, notYours, creator: adminTokens.length > 0 }),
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

    ...queueRoutes({ pool, body, HttpError, acceptRepo, maySee, newId: randomUUID, creator: adminTokens.length > 0 }),
    ...agentRoutes({ pool, body, HttpError }),
    ...profileRoutes({ pool, body, HttpError }),
    // The repositories this team accepts, and of those the ones this person sees. Everyone may read them (AgentDeck refuses
    // a session before it is shared); only the admin changes them.
    'GET /v1/repos': async (_req, _url, who) => {
      const rules = await repoRules.list()
      const own = await reposFor(who)
      if (!own) return { rules }
      const theirs = both(rules, own)
      return { rules: theirs.length ? theirs : [NOTHING] }
    },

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
    'GET /v1/context': async (_req, url, who) => {
      const { rows, next } = await shared(url, who, 'initial_context')
      return answered(next, (await acceptedOnly(rows, (r) => r.scope, who, (r) => r.scope !== TEAM_SCOPE)).map((r) => contextRow(r, ownerOf(who))))
    },

    // The admin's set is approved at once; a member's waits for the admin. One proposal per member and scope.
    'POST /v1/context': async (req, _url, who) => {
      let set
      try {
        set = contextInput(await body(req))
      } catch (e) {
        throw e instanceof ContextError ? new HttpError(400, e.message) : e
      }
      if (set.scope !== TEAM_SCOPE) await acceptRepo(set.scope, who)
      const id = randomUUID()
      await pool.query("delete from initial_context where scope = $1 and author_id = $2 and status = 'proposed'", [set.scope, ownerOf(who)])
      await roomToPropose('initial_context', who)
      await pool.query(
        "insert into initial_context (id, scope, mode, prompt, files, author, author_id, status) values ($1, $2, $3, $4, $5, $6, $7, 'proposed')",
        [id, set.scope, set.mode, set.prompt, stored(set.files), who.name, ownerOf(who)]
      )
      if (who.role === 'admin') await putInForce('set', id, who.name)
      return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
    },

    'POST /v1/context/decide': async (req, _url, who) => {
      admin(who, 'approve initial context')
      const { id, approve } = await body(req)
      const cid = uid(id)
      if (approve === true) await putInForce('set', cid, who.name)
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
    'GET /v1/skills': async (_req, url, who) => {
      const { rows, next } = await shared(url, who, 'skills')
      return answered(next, rows.map((r) => ({ ...skillRow(r), mine: r.author_id === ownerOf(who) })))
    },

    // Share a skill: the admin's is approved at once; a member's waits for the admin.
    'POST /v1/skills': async (req, _url, who) => {
      const s = skillInput(await body(req))
      const id = randomUUID()
      await roomToPropose('skills', who)
      await pool.query(
        "insert into skills (id, name, description, files, author, author_id, status) values ($1, $2, $3, $4, $5, $6, 'proposed')",
        [id, s.name, s.description, stored(s.files), who.name, ownerOf(who)]
      )
      if (who.role === 'admin') await putInForce('skill', id, who.name)
      return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
    },

    'POST /v1/skills/decide': async (req, _url, who) => {
      admin(who, 'approve skills')
      const { id, approve } = await body(req)
      const sid = uid(id)
      if (approve === true) await putInForce('skill', sid, who.name)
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
    'GET /v1/tools': async (_req, url, who) => {
      const { rows, next } = await shared(url, who, 'team_tools')
      const own = await reposFor(who)
      return answered(next, rows.filter((r) => !own || covers(own, r.repo_key)).map((r) => toolRow(r, who)))
    },

    'POST /v1/tools': async (req, _url, who) => {
      const t = toolInput(await body(req))
      await acceptRepo(t.repoKey, who)
      const id = randomUUID()
      await roomToPropose('team_tools', who)
      await pool.query(
        "insert into team_tools (id, repo_key, repo_name, type, name, description, content, sha256, author, author_id, status) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'proposed')",
        [id, t.repoKey, t.repoName, t.type, t.name, t.description, t.content, sha256(t.content), who.name, ownerOf(who)]
      )
      if (who.role === 'admin') await putInForce('tool', id, who.name)
      return { id, status: who.role === 'admin' ? 'approved' : 'proposed' }
    },

    'POST /v1/tools/decide': async (req, _url, who) => {
      admin(who, 'approve tools')
      const { id, approve } = await body(req)
      const tid = uid(id)
      if (approve === true) await putInForce('tool', tid, who.name)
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

    'GET /v1/whoami': async (_req, _url, who) => ({ ok: true, role: who.role, owner: !!who.owner, name: who.name, ...(who.reader ? { readOnly: true } : {}), team: teamName, version, review: true, reviewBy: await reviewBy(), secondPerson: await secondPerson(), personalData: await personalMode(), features: ['lessons', 'claims', 'versions', 'agent-tokens', 'board', 'review-asks', 'sessions', 'limits', ...((await helpOn()) ? ['help', 'help-app'] : []), 'erase'], ...(hostMembers ? { hostMembers } : {}), ...(Object.hasOwn(pages, '/board') ? {} : { boardPage: false }) }),

    // What newer approvals replaced: skills, team tools and initial context. The admin can read and restore them.
    'GET /v1/versions': async (_req, _url, who) => {
      admin(who, 'see old versions')
      const { rows } = await pool.query(
        `select 'skill' as kind, id, name, substr(coalesce((select f.value->>'content' from jsonb_array_elements(files) as f(value) where f.value->>'path' = 'SKILL.md' limit 1), ''), 1, 4000) as preview, author, created_at from skills where status = 'superseded'
         union all select 'tool', id, repo_name || ': ' || name, substr(content, 1, 4000), author, created_at from team_tools where status = 'superseded'
         union all select 'context', id, case when scope = $1 then 'Team initial context' else 'Initial context for ' || scope end, substr(prompt, 1, 4000), author, created_at from initial_context where status = 'superseded'
         order by created_at desc limit 200`,
        [TEAM_SCOPE]
      )
      return rows.map((r) => ({ kind: r.kind, id: r.id, name: r.name, preview: r.preview, author: r.author, createdAt: r.created_at.toISOString() }))
    },

    // Restoring approves it again, which keeps the one it replaces.
    'POST /v1/versions/restore': async (req, _url, who) => {
      admin(who, 'restore old versions')
      const { kind, id } = await body(req)
      const kinds = { skill: 'skill', tool: 'tool', context: 'set' }
      const what = Object.hasOwn(kinds, kind) && kinds[kind]
      if (!what) throw new HttpError(400, 'invalid kind')
      const vid = uid(id)
      if (!(await pool.query(`select 1 from ${APPROVED[what][0]} where id = $1 and status = 'superseded'`, [vid])).rowCount) throw new HttpError(404, 'no such old version')
      await putInForce(what, vid, who.name)
      return { ok: true }
    },

    'GET /v1/settings/limits': async (_req, _url, who) => {
      if (who.role !== 'admin') throw new HttpError(403, 'only an admin can see the limits')
      return limitsAnswer()
    },

    // The lesson limits are an admin's to change. How long history is kept is the creator's alone, because shortening it
    // deletes what is older. null goes back to the standard limit, or to keeping everything.
    'POST /v1/settings/limits': async (req, _url, who) => {
      if (who.role !== 'admin') throw new HttpError(403, 'only an admin can change the limits')
      const given = await body(req)
      const { maximums, mostDays } = await inForce()
      const changes = []
      for (const [name, { key }] of Object.entries(LIMITS)) {
        const value = given[name]
        if (value === undefined) continue
        if (value !== null && !wholeIn(value, 1, maximums[name])) throw new HttpError(400, `${LABELS[name]}: a whole number from 1 to ${maximums[name]}`)
        changes.push([key, value])
      }
      const days = given.historyDays
      if (days !== undefined) {
        if (!who.owner) throw new HttpError(403, "only the team's creator can change how long history is kept")
        const most = mostDays ?? MOST_HISTORY_DAYS
        if (days !== null && !wholeIn(days, MIN_HISTORY_DAYS, most)) throw new HttpError(400, `${LABELS.historyDays}: a whole number from ${MIN_HISTORY_DAYS} to ${most}`)
        changes.push(['history_days', days])
      }
      if (!changes.length) throw new HttpError(400, 'nothing to change')
      for (const [key, value] of changes) {
        if (value === null) await pool.query('delete from team_settings where key = $1', [key])
        else await pool.query('insert into team_settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, String(value)])
      }
      return limitsAnswer()
    },

    // Who approves suggested lessons: the admins (default) or every member. Opening it up is the creator's call alone,
    // like making someone an admin.
    'POST /v1/settings/review': async (req, _url, who) => {
      if (!who.owner) throw new HttpError(403, "only the team's creator can change who approves lessons")
      const { reviewBy: value, secondPerson: second, personalData: personal } = await body(req)
      const set = (key, v) => pool.query('insert into team_settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, v])
      if (value === undefined && typeof second !== 'boolean' && personal === undefined) throw new HttpError(400, 'invalid reviewBy')
      if (personal !== undefined) await set('personal_data', oneOf(personal, MODES, 'personalData'))
      if (value !== undefined) await set('review_by', oneOf(value, new Set(['admin', 'members']), 'reviewBy'))
      if (typeof second === 'boolean') await set('second_person', second ? 'on' : 'off')
      return { ok: true, reviewBy: await reviewBy(), secondPerson: await secondPerson(), personalData: await personalMode() }
    },

    // Members: an admin invites people (each gets a personal token, shown once) and can revoke them.
    'POST /v1/members': async (req, _url, who) => {
      admin(who)
      ownMembers()
      const { name } = await body(req)
      const id = randomUUID()
      const clean = line(name, 'name', 200)
      await pool.query('insert into members (id, name, token_hash) values ($1, $2, $3)', [id, clean, sha256(randomBytes(32).toString('hex'))])
      return { id, name: clean, ...(await signIns.invite(id, true)) }
    },

    // A new code for someone already in the team: a new computer, or a lapsed sign-in.
    'POST /v1/members/invite': async (req, _url, who) => {
      admin(who)
      ownMembers()
      const id = uid((await body(req)).id)
      const { rows } = await pool.query('select name, role from members where id = $1 and revoked_at is null', [id])
      if (!rows.length) throw new HttpError(404, 'no active member with that id')
      // The code signs its holder in as that person.
      if (rows[0].role === 'admin' && !who.owner) throw new HttpError(403, "only the team's creator can make a new code for an admin")
      // Someone who has joined has things only they may read (agent and profile backups, work plans).
      const pending = await pool.query('select first_join from invites where member_id = $1', [id])
      const firstJoin = !!pending.rows[0]?.first_join
      if (!firstJoin && !who.owner) throw new HttpError(403, "only the team's creator can make a new code for someone who has already joined")
      return { id, name: rows[0].name, ...(await signIns.invite(id, firstJoin)) }
    },

    // Swaps a long-lived token (the server's own, or a member's from before sign-ins rotated) for a rotating pair.
    'POST /v1/session': async (_req, _url, who) => {
      if (who.session || who.keyHash || who.agent || who.feed) throw new HttpError(400, 'this sign-in cannot be exchanged')
      if (who.owner) return signIns.open({ adminHash: who.adminHash })
      const pair = await signIns.open({ memberId: who.id })
      await signIns.retire(who.id)
      return pair
    },

    // Signing out: leaving a team ends the sign-in, not only forgets it.
    'DELETE /v1/session': async (req, _url, who) => {
      if (who.board) await teamBoard.end(bearer(req))
      else if (who.session) await signIns.end(who.session)
      return { ok: true }
    },

    'GET /v1/members': async (_req, _url, who) => {
      admin(who)
      const { rows } = await pool.query(
        'select id, name, role, created_at, revoked_at from members order by revoked_at nulls first, created_at desc limit 500'
      )
      const unused = await pool.query('select member_id, expires_at, first_join from invites')
      const codes = new Map(unused.rows.map((r) => [r.member_id, { inviteExpires: r.expires_at.toISOString(), ...(r.first_join ? { neverJoined: true } : {}) }]))
      // Whose sign-in only reads, where the host says so.
      const readers = await Promise.all(rows.map((r) => !r.revoked_at && onlyReads({ id: r.id, name: r.name, role: r.role })))
      return rows.map((r, i) => ({ id: r.id, name: r.name, role: r.role, createdAt: r.created_at.toISOString(), revoked: !!r.revoked_at, ...(readers[i] ? { readOnly: true } : {}), ...codes.get(r.id) }))
    },

    'POST /v1/members/revoke': async (req, _url, who) => {
      admin(who)
      ownMembers()
      const id = uid((await body(req)).id)
      // An admin removes members; removing another admin is up to the team's creator.
      const { rows } = await pool.query('select role from members where id = $1', [id])
      if (rows[0]?.role === 'admin' && !who.owner) throw new HttpError(403, "only the team's creator can remove an admin")
      if (rows[0]) await removeMember(id)
      return { ok: true }
    },

    // What a removed member's account leaves that is about them: their sign-in email, the private copies of their agents
    // and profiles, their work plans with what others reported on them, and the record of their activity. Their name stays on lessons and in the history.
    'POST /v1/members/erase': async (req, _url, who) => {
      admin(who)
      ownMembers()
      const id = uid((await body(req)).id)
      const { rows } = await pool.query('select name, role from members where id = $1 and revoked_at is not null', [id])
      if (!rows[0]) throw new HttpError(409, 'remove this person from the team first')
      if (rows[0].role === 'admin' && !who.owner) throw new HttpError(403, "only the team's creator can erase an admin's data")
      const { name } = rows[0]
      // Events carry a name, not a member: with two people of one name, only those tied to this one's sessions go.
      const namesake = (await pool.query('select 1 as x from members where name = $1 and id <> $2 limit 1', [name, id])).rows.length
      await pool.batch([
        // The link to the identity provider stays, without the email: it is what keeps them from signing in again.
        ['update sso_members set email = $2 where member_id = $1', [id, '']],
        ['delete from agent_defs where owner = $1', [id]],
        ['delete from profile_defs where owner = $1', [id]],
        ['delete from work_events where session in (select session from session_work where member = $1)', [id]],
        // Also what their app listed under another name.
        ['delete from work_events where session in (select session from session_members where member = $1)', [id]],
        ['delete from work_events where session in (select id from presence where owner = $1)', [id]],
        ['delete from work_events where session in (select session from ticket_claims where member = $1)', [id]],
        ...(namesake ? [] : [['delete from work_events where user_name = $1', [name]]]),
        ['delete from session_members where member = $1', [id]],
        ['delete from team_queue_replies where member = $1 or queue_id in (select id from team_queues where owner = $1)', [id]],
        ['delete from team_queue_claims where member = $1 or queue_id in (select id from team_queues where owner = $1)', [id]],
        ['delete from team_queues where owner = $1', [id]],
        ['delete from session_work where member = $1', [id]],
        ['delete from lesson_given where member = $1', [id]],
        ['delete from presence where owner = $1', [id]],
        ['delete from ticket_claims where member = $1', [id]],
        ['delete from review_asks where from_id = $1 or to_id = $1', [id]],
        // Team help: what they asked (with its offers), what they offered or reported, what they help with, and their devices.
        ['delete from help_log where actor = $1 or request_id in (select id from help_requests where from_id = $1)', [id]],
        ['delete from help_offers where member = $1 or request_id in (select id from help_requests where from_id = $1)', [id]],
        ['delete from help_requests where from_id = $1', [id]],
        ...['help_settings', 'help_prompts', 'help_reported', 'help_notify', 'help_approvers', 'passkeys', 'lesson_quota'].map((table) => [`delete from ${table} where member = $1`, [id]])
      ])
      return { ok: true }
    },

    // Making someone an admin (or a member again) is the creator's call alone: the holder of the server's own admin token.
    'POST /v1/members/role': async (req, _url, who) => {
      if (!who.owner) throw new HttpError(403, "only the team's creator can make someone an admin")
      ownMembers()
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
        const { rows } = await pool.query(only ? APPROVED_LESSONS : LESSONS, [pageAfter(url), LESSON_PAGE, ...(await listedFor(who))])
        return (await lessonsFor(who, rows)).map(learningRow)
      }
      const repo = str(url.searchParams.get('repo'), 'repo')
      if (await whyNot(repo, who)) return []
      // The newest 2000 (oldest first), so a busy repository never loses its latest lessons.
      const { rows } = await pool.query(`select * from (select * from learnings where (repo = $1 or meta->'repos' ? $1) ${only} order by created_at desc limit 2000) recent order by created_at`, [repo])
      // How many sessions were given a lesson and called it wrong, until someone says it is right.
      const marked = await pool.query('select lesson, count(*)::int as n from lesson_given where mark = $1 and not kept and lesson = any($2) group by lesson', ['wrong', rows.map((r) => r.id)])
      const wrong = new Map(marked.rows.map((r) => [r.lesson, r.n]))
      return (await lessonsFor(who, rows, repo)).map((r) => ({ ...learningRow(r), ...(wrong.has(r.id) ? { wrong: wrong.get(r.id) } : {}) }))
    },

    'POST /v1/learnings': async (req, _url, who) => {
      const l = await body(req)
      // Overwriting a lesson (restoring a backup over a changed one) is the admin's call; adding is everyone's.
      if (l.replace === true) admin(who, 'overwrite lessons')
      await acceptRepo(line(l.repo, 'repo'), who)
      // A member's lessons carry their own name; only the admin restoring a backup keeps the names in it. No dates
      // in the future (they would outrank newer lessons).
      const author = l.replace === true ? line(l.author, 'author', 200) : listedUnder(who, l.author, 'author')
      // Suggested: kept, but no session reads it until an admin approves. Only a restore may bring back a rejected one.
      const sent = l.status === undefined || l.status === null ? null : oneOf(l.status, new Set(l.replace === true ? ['suggested', 'rejected'] : ['suggested']), 'status')
      // Where the team asks for a second person, a person's own lesson waits too. A restore keeps what it had.
      const second = await secondPerson()
      let status = sent ?? (l.replace !== true && second ? 'suggested' : null)
      const meta = await metaOf(l, who)
      const text = l.replace === true ? str(l.text, 'text', 4000) : str(visible(str(l.text, 'text', 4000)), 'text', 4000)
      const lesson = {
        id: uid(l.id),
        repo: line(l.repo, 'repo'),
        text,
        author,
        session: line(l.session, 'session'),
        agent: oneOf(l.agent, AGENTS, 'agent'),
        createdAt: time(l.createdAt, 'createdAt')
      }
      // Read first, for the history: what a restore writes over.
      const before = (await pool.query('select repo, text, author, status, meta from learnings where id = $1', [lesson.id])).rows[0]
      // A restore can approve, so where a second person has to it is the creator's alone. An admin's brings back what is approved
      // as it is; anything it would add or change waits, under their name, for somebody else.
      const held = second && l.replace === true && !who.owner && status === null && !(before && before.status === null && replacedAs(before, { ...lesson, status, meta }) === null)
      if (held) status = 'suggested'
      // Whoever writes over a lesson, or adds one that waits, is its latest author: they cannot be the one who approves it.
      const theirs = held || (second && l.replace === true && !who.owner && replacedAs(before, { ...lesson, status, meta }) !== null)
      // Sent again (an outbox retry): stored already, so there is nothing to check, add or count.
      if (before && l.replace !== true) return { ok: true, ...(status && !sent ? { waiting: true } : {}) }
      // Erased stays erased: a restored backup does not bring the text back.
      if ((await pool.query('select 1 from erasures where target = $1', [lesson.id])).rows.length) return { ok: true, skipped: 'rejected' }
      // A restore is not held to the limits: the admin overwriting, or adding back a lesson the team no longer has (the app
      // says `restore`; an older one is known by a date before yesterday).
      const restoring = l.replace === true || (who.role === 'admin' && (l.restore === true || Date.parse(lesson.createdAt) < Date.now() - 86_400_000))
      const room = restoring ? null : await takeLesson(pool, ownerOf(who), status === 'suggested', inForce)
      if (room?.refused) throw new HttpError(429, room.refused)
      let stored = false
      try {
        if (status === 'suggested' && l.replace !== true) {
          const done = await suggest(pool, { ...lesson, meta, authorId: ownerOf(who) })
          if (done.skipped) return { ok: true, skipped: done.skipped }
          stored = done.stored
        } else stored = (await pool.query(
          `insert into learnings (id, repo, text, author, session, agent, created_at, status, meta, author_id)
           values ($1, $2, $3, $4, $5, $6, least($7::timestamptz, now()), $8, $9, $10)
           on conflict (id) do ${l.replace === true ? `update set repo = excluded.repo, text = excluded.text, author = excluded.author, session = excluded.session, agent = excluded.agent, created_at = excluded.created_at, status = excluded.status, meta = excluded.meta${theirs ? ', author_id = excluded.author_id' : ''}` : 'nothing'}`,
          [lesson.id, lesson.repo, lesson.text, lesson.author, lesson.session, lesson.agent, lesson.createdAt, status, meta, l.replace === true && !theirs ? null : ownerOf(who)]
        )).rowCount > 0
      } finally {
        if (!stored) await room?.giveBack()
      }
      // The history: who saved, suggested or overwrote it. Written here, from the token, so it cannot be made up by the sender.
      if (stored) {
        const entry = { repo: lesson.repo, subject: lesson.id, text: lesson.text, agent: lesson.agent, session: lesson.session }
        if (l.replace !== true) await record(pool, { ...entry, kind: status ? 'suggested' : 'saved', actor: author, by: sent ? 'agent' : 'person' })
        else {
          const kind = replacedAs(before, { ...lesson, status, meta })
          if (kind) await record(pool, { ...entry, kind, ...(before && before.text !== lesson.text ? { before: before.text } : {}), actor: who.name, by: 'person' })
        }
      }
      return { ok: true, ...(status && !sent ? { waiting: true } : {}) }
    },

    // An admin decides a suggested lesson: approve it (optionally with its text edited), or reject it. Rejecting an approved
    // lesson removes it from every session. The text before an edit is kept in the history, which cannot be changed.
    'POST /v1/learnings/decide': async (req, _url, who) => {
      if (who.role !== 'admin' && (await reviewBy()) !== 'members') throw new HttpError(403, 'only the team admin can approve or reject suggested lessons')
      const sent = await body(req)
      const { id, action, text } = sent
      // The text the approver had in front of them, from a page that says so: another one is not approved in its place.
      const opened = typeof sent.read === 'string' ? sent.read : null
      // And where it stood then ('suggested', 'approved' or 'rejected'), so a decision made since is not silently undone.
      const stood = sent.seenStatus === undefined || sent.seenStatus === null ? null : oneOf(sent.seenStatus, new Set(['suggested', 'approved', 'rejected']), 'seenStatus')
      // And its details, which they would otherwise approve, or replace, unseen.
      const openedDetails = sent.readDetails && typeof sent.readDetails === 'object' ? details(sent.readDetails) : null
      // Details sent with an approval replace the lesson's; without them they stay as they are.
      const meta = sent.meta === undefined ? undefined : await metaOf(sent.meta, who)
      const second = await secondPerson()
      oneOf(action, new Set(['approve', 'reject']), 'action')
      const edited = text === undefined || text === null ? null : str(visible(str(text, 'text', 4000)), 'text', 4000)
      const lid = uid(id)
      // What is left of an erased lesson is the note that it was erased: that never reaches a session.
      if ((await pool.query('select 1 from erasures where target = $1', [lid])).rows.length) throw new HttpError(409, 'this lesson was erased')
      // Read, decided here, and written only if the lesson is still as it was read: two people deciding at once each get their turn.
      for (let turn = 0; turn < 100; turn++) {
        const row = (await pool.query('select * from learnings where id = $1', [lid])).rows[0]
        // Every project the lesson is for, as when it was saved: a decision counts in all of them.
        const seen = await Promise.all((row ? [row.repo, ...(row.meta?.repos ?? [])] : []).map((repo) => maySee(repo, who)))
        if (!seen.includes(true)) throw new HttpError(404, 'no lesson with that id')
        // Without saying which: the lesson as they read it leaves that out too.
        if (seen.includes(false)) throw new HttpError(403, 'this lesson is also for a repository you have no access to in this team; ask one of its admins to decide')
        await acceptRepo(row.repo, who)
        if (stood !== null && stood !== (row.status ?? 'approved')) throw new HttpError(409, `someone else already decided this lesson: it is ${row.status ?? 'approved'} now`)
        if (action === 'approve' && row.status && second && row.author_id === ownerOf(who)) throw new HttpError(409, 'someone else has to approve your own lesson')
        if (action === 'approve' && ((opened !== null && opened !== row.text) || (openedDetails !== null && openedDetails !== details(row.meta)))) throw new HttpError(409, 'this lesson was changed after you opened it: read it again')
        let kind = null
        const reworded = action === 'approve' && edited !== null && norm(edited) !== norm(row.text)
        const redetailed = action === 'approve' && meta !== undefined && details(meta) !== details(row.meta)
        // Whoever changes a lesson is its latest author, so where a second person approves, somebody else does that.
        const waits = second && (reworded || redetailed)
        if (action === 'reject') {
          if (row.status !== 'rejected') kind = row.status ? 'rejected' : 'removed'
        } else if (reworded || waits) kind = 'edited'
        else if (row.status) kind = 'approved'
        else if (redetailed) kind = 'edited'
        const text = action === 'approve' && edited !== null ? edited : row.text
        const asRead = 'id = $1 and text = $2 and status is not distinct from $3'
        const read = [row.id, row.text, row.status]
        const statements = [[`select id from learnings where ${asRead} for update`, read]]
        if (action === 'approve' && meta !== undefined) statements.push([`update learnings set meta = $4 where ${asRead}`, [...read, meta]])
        // Approving again says the lesson is right, whatever sessions marked it.
        if (action === 'approve' && !waits) statements.push([`update lesson_given set kept = true where lesson = (select id from learnings where ${asRead})`, read])
        if (kind) {
          const entry = { repo: row.repo, kind, subject: row.id, text, ...(reworded ? { before: row.text } : {}), actor: who.name, by: 'person', agent: row.agent, session: row.session }
          statements.push(historyEntry(entry, row))
          statements.push([`update learnings set status = $4, text = $5${waits ? ', author_id = $6' : ''} where ${asRead}`, [...read, action === 'reject' ? 'rejected' : waits ? 'suggested' : null, text, ...(waits ? [ownerOf(who)] : [])]])
        }
        const [still] = await pool.batch(statements)
        if (still.rows.length) return { ok: true, kind, ...(waits ? { waiting: true } : {}) }
      }
      throw new HttpError(409, 'this lesson is being changed by someone else; try again')
    },

    // Erases what a lesson or a history entry says, for good: a key or somebody's details that should never have been
    // stored. The record stays (what, who, when), with a line saying who erased it. An admin's call, never an agent's.
    'POST /v1/erase': async (req, _url, who) => {
      admin(who, 'erase text')
      const { kind, id } = await body(req)
      oneOf(kind, new Set(['lesson', 'history']), 'kind')
      const target = uid(id)
      const entry = kind === 'history' ? (await pool.query('select id, repo, subject from decisions where id = $1', [target])).rows[0] : null
      if (kind === 'history' && !entry) throw new HttpError(404, 'no history entry with that id')
      // An entry about a lesson holds the lesson's text: the whole lesson goes, with every entry about it.
      const about = entry ? entry.subject : target
      const lesson = UUID.test(about) ? (await pool.query('select id, repo from learnings where id = $1', [about])).rows[0] : null
      if (kind === 'lesson' && !lesson) throw new HttpError(404, 'no lesson with that id')
      const repo = lesson?.repo ?? entry.repo
      // Also for a repository the team no longer accepts: what was stored about it still has to be removable.
      const note = `Erased by ${who.name} on ${new Date().toISOString().slice(0, 10)}.`
      const entries = lesson ? (await pool.query('select id from decisions where subject = $1', [lesson.id])).rows : [entry]
      const listed = (of) => ['insert into erasures (target, repo, erased_by) values ($1, $2, $3) on conflict (target) do nothing', [String(of), repo, who.name]]
      const statements = [...(lesson ? [listed(lesson.id)] : []), ...entries.map((e) => listed(e.id))]
      // A decision's subject is its title, written by a person or an agent; a lesson entry's is the lesson's id.
      for (const e of entries)
        statements.push([`update decisions set text = $2, before_text = null, session = null${lesson ? '' : ', subject = $2'} where id = $1`, [e.id, note]])
      // Rejected, so that no session reads it again.
      if (lesson) statements.push(["update learnings set text = $2, meta = null, session = 'erased', status = 'rejected' where id = $1", [lesson.id, note]])
      await pool.batch(statements)
      await record(pool, { repo, kind: 'removed', subject: lesson ? lesson.id : 'Erased text', text: note, actor: who.name, by: 'person' })
      return { ok: true }
    },

    'GET /v1/decisions': async (_req, url, who) => {
      const given = url.searchParams.get('since')
      const since = given ? time(given, 'since') : '1970-01-01T00:00:00Z'
      if (url.searchParams.get('all') === '1') {
        const { rows } = await pool.query(DECISIONS, [pageAfter(url), since, LESSON_PAGE, ...(await listedFor(who))])
        return rows.map(decisionRow)
      }
      const repo = str(url.searchParams.get('repo'), 'repo')
      if (await whyNot(repo, who)) return []
      const { rows } = await pool.query('select * from (select * from decisions where repo = $1 and created_at >= $2 order by created_at desc limit 2000) recent order by created_at', [repo, since])
      return rows.map(decisionRow)
    },

    // Project decisions an agent or a person wrote down. Lesson entries are written by the server itself; only the admin
    // restoring a backup may send those, with their names.
    'POST /v1/decisions': async (req, _url, who) => {
      const d = await body(req)
      await acceptRepo(line(d.repo, 'repo'), who)
      const kind = oneOf(d.kind, DECISION_KINDS, 'kind')
      if (kind !== 'decision' && who.role !== 'admin') throw new HttpError(403, 'only the team admin can add this kind of entry')
      // Erased stays erased, also when a backup sends its old entries under new ids.
      const ids = [d.id, d.subject].filter((v) => typeof v === 'string' && UUID.test(v)).map((v) => v.toLowerCase())
      for (const id of ids) if ((await pool.query('select 1 from erasures where target = $1', [id])).rows.length) return { ok: true, skipped: 'erased' }
      await record(pool, {
        id: uid(d.id),
        repo: line(d.repo, 'repo'),
        kind,
        subject: str(d.subject, 'subject', 200),
        text: typeof d.text === 'string' ? str(d.text, 'text', 4000) : '',
        before: d.before === undefined ? undefined : str(d.before, 'before', 4000),
        // An admin restoring a backup keeps the names in it. Where the host decides members, a decision written now is
        // under the name the host gives.
        actor: who.role === 'admin' && !(hostMembers && kind === 'decision' && Date.parse(time(d.at, 'at')) > Date.now() - 86_400_000) ? line(d.actor, 'actor', 200) : who.name,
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
      for (const p of rows) await acceptRepo(str(p?.repo, 'repo'), who)
      const unlisted = []
      let warning
      for (let p of rows) {
        let checked = await screen(p)
        if (checked.refused) {
          // Listed without the words that cannot be kept; one that holds more than that is not listed.
          warning = checked.refused
          p = { ...p, title: 'Session', branch: 'HEAD' }
          checked = await screen(p)
          if (checked.refused) {
            unlisted.push(str(p.id, 'id', 64))
            continue
          }
        }
        warning ??= checked.warning
        const s = {
          session: str(p.id, 'id', 64),
          repo: line(p.repo, 'repo'),
          user: listedUnder(who, p.user),
          agent: oneOf(p.agent, AGENTS, 'agent'),
          status: oneOf(p.status, STATUSES, 'status'),
          tickets: tickets(p.tickets),
          member: ownerOf(who)
        }
        s.reason = reasonOf(s.status, p.reason)
        s.model = modelOf(p.model)
        // A hook reporter says how long to keep the session listed, as it only speaks when something happens.
        const ttl = p.ttlMinutes === undefined ? 1 : p.ttlMinutes
        if (!Number.isInteger(ttl) || ttl < 1 || ttl > 240) throw new HttpError(400, 'invalid ttlMinutes')
        if (ticketsOnly && !s.tickets.length) {
          unlisted.push(s.session)
          continue
        }
        const as = listedAs(ticketsOnly, { title: line(p.title, 'title'), branch: line(p.branch, 'branch'), tickets: s.tickets })
        const before = (await pool.query('select status, reason, model, tickets from presence where id = $1', [s.session])).rows[0]
        // One member cannot fill the list and push everyone else off it.
        if (!before && who.role !== 'admin' && (await log.listed(s.member)) >= MAX_LISTED) continue
        const { rowCount } = await pool.query(
          // A row belongs to whoever created it; others (except the admin) cannot change it. Members appear under
          // their own name.
          `insert into presence (id, repo, user_name, machine, title, branch, agent, status, updated_at, owner, tickets, reason, model)
           values ($1, $2, $3, $4, $5, $6, $7, $8, now() + $12 * interval '1 second', $9, $11, $13, $14)
           on conflict (id) do update set repo = $2, user_name = $3, machine = $4, title = $5, branch = $6,
             agent = $7, status = $8, updated_at = now() + $12 * interval '1 second', tickets = $11, reason = $13, model = $14
           where presence.owner = $9 or presence.owner is null or $10`,
          [s.session, s.repo, s.user, line(p.machine, 'machine', 200), as.title, as.branch, s.agent, s.status, s.member, who.role === 'admin', s.tickets, (ttl - 1) * 60, s.reason, s.model]
        )
        if (rowCount) await log.seen(s, before, (ticket, repo) => mayClaim(who, ticket, repo))
      }
      // One that left its ticket is no longer listed.
      if (unlisted.length) await unlist(unlisted, who)
      return { ok: true, ...(warning ? { warning } : {}) }
    },

    'DELETE /v1/presence': async (req, _url, who) => {
      const ids = await body(req)
      if (!Array.isArray(ids) || ids.length > 500 || ids.some((i) => typeof i !== 'string')) throw new HttpError(400, 'expected an array of ids')
      await unlist(ids, who)
      return { ok: true }
    },

    'GET /v1/claims': async (_req, _url, who) => acceptedOnly(await log.claims(ownerOf(who)), (c) => c.repo, who),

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
    'GET /v1/events': async (_req, url, who) => {
      const after = Number(url.searchParams.get('after') ?? 0)
      const limit = Number(url.searchParams.get('limit') ?? 500)
      if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new HttpError(400, 'invalid after or limit')
      const events = await log.events({ after, limit, ticket: url.searchParams.get('ticket') ?? undefined })
      return { version: 1, events: await acceptedOnly(events, (e) => e.repo, who), next: events.at(-1)?.seq ?? after, latest: await log.latest() }
    },

    'GET /v1/presence': async (_req, url, who) => {
      const repos = url.searchParams.getAll('repo')
      const since = time(url.searchParams.get('since') ?? new Date(Date.now() - 60_000).toISOString(), 'since')
      // all=1: every live session in the team, on any project (people and remote agents).
      const all = url.searchParams.get('all') === '1'
      if (!repos.length && !all) return []
      const mine = await within(who)
      const { rows } = await (all ? pool.query(LIVE, [since, ...mine]) : pool.query(LIVE_ON, [since, ...mine, repos]))
      return (await acceptedOnly(rows, (r) => r.repo, who)).map(presenceRow)
    }
  }

  const handleMcp = mcp({ screen: (args) => screen(args, { remotes: true }),
    pool,
    desk,
    removeMember,
    maximums: inForce,
    signIns,
    log,
    lessons,
    whyNot,
    maySee,
    mayClaim,
    acceptedOnly,
    within,
    lessonsFor,
    teamName,
    // For invite codes made over MCP: where members reach this server, and how it is hosted.
    publicUrl,
    kind,
    version,
    hostMembers,
    ticketsOnly
  })

  /** A page without the one line that points at invite codes. Found by plain search: no pattern to run over the page. */
  function withoutInvites(html) {
    const from = html.indexOf('<span data-invites>')
    const to = from < 0 ? -1 : html.indexOf('</span>', from)
    return to < 0 ? html : html.slice(0, from) + html.slice(to + '</span>'.length)
  }

  /** Whether the database answers within two seconds. Each request asks for itself: a query that hangs holds only its own. */
  async function storageAnswers() {
    const asked = Promise.resolve()
      .then(() => pool.query('select 1 as ok'))
      .then(() => true, () => false)
    let late
    const answered = await Promise.race([asked, new Promise((resolve) => (late = setTimeout(resolve, 2000, false)))])
    clearTimeout(late)
    return answered
  }

  /** Answers one request. `call` is filled in with who asked and for what. */
  async function answer(req, address, call) {
    const url = requestUrl(req.url)
    // Turned into text here, inside the try below: an answer too big to be a string then fails like any error.
    const send = (status, data, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) })
    try {
      if (!url) return send(400, { error: 'bad request' })
      call.path = url.pathname
      // /health: the process answers (load balancers replace a server that does not). /ready: the database answers too.
      if (url.pathname === '/health') return send(200, { ok: true })
      if (url.pathname === '/ready') return (await storageAnswers()) ? send(200, { ok: true }) : send(503, { ok: false, error: 'the database does not answer' })
      // A notifier's own token: it lists what waits for its person, by id, and opens nothing else.
      if (url.pathname === '/v1/help/notices' && req.method === 'GET') {
        const given = String(req.headers.authorization ?? '').replace(/^Bearer /, '')
        const person = await desk.notifier(given, adminHashes())
        // Single sign-on that has lapsed stops this too.
        if (person && !(person.id && (await signOnLapsed(person.id)))) return send(200, { notices: await desk.notices(person) })
        if (await attempts.limited(address)) return send(429, { error: 'too many failed sign-ins; try again in a minute' })
        await attempts.failed(address)
        return send(401, { error: 'this notification token no longer works: make a new one on the team’s web page' })
      }
      const page = req.method === 'GET' && Object.hasOwn(pages, url.pathname) && pages[url.pathname]
      // Where the host decides who is in the team, the page does not point anyone at invite codes.
      if (page) return { status: 200, headers: { ...PAGE_HEADERS, 'content-type': page.type }, body: hostMembers ? withoutInvites(page.text.replace('<body>', browserUser ? '<body data-browser-signin>' : '<body data-host-members>')) : page.text }
      // This server's own address, as the person reaching it knows it.
      const base = noSlash(publicUrl || call.base || `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`)
      // Made from the Host header, which anybody can write anything in.
      if (!publicUrl && !call.base && !URL.canParse(base)) return send(400, { error: 'bad request: the Host header is not an address' })
      if (assistants) {
        const out = await assistants.handle(req, url, { base, address })
        if (out) return out
      }
      // The calls made before there is a token.
      // A one-time code (or the server's token) signs a browser in to the web console, for half a day.
      // The same for a browser the host already knows. Its cookie comes along with any request, so only our own pages may ask.
      if (url.pathname === '/v1/web/session' && req.method === 'POST' && browserUser) {
        if (!sameOrigin(req.headers, base)) return send(403, { error: 'only this server’s own page can sign a browser in' })
        const person = await inBrowser(req.headers)
        if (!person) return send(401, { error: 'not signed in' })
        const pair = await signIns.open({ memberId: person.id, scope: 'web', maxMs: 12 * 3_600_000 })
        return send(200, { ...pair, team: teamName, kind })
      }
      if (url.pathname === '/v1/web/session' && req.method === 'POST' && !hostMembers) {
        if (await attempts.limited(address)) return send(429, { error: 'too many failed sign-ins; try again in a minute' })
        try {
          const who = await signIns.use((await body(req)).code)
          const pair = await signIns.open({ memberId: who.memberId, adminHash: who.adminHash, scope: 'web', maxMs: 12 * 3_600_000 })
          return send(200, { ...pair, team: teamName, kind })
        } catch (e) {
          if (e.status === 401) await attempts.failed(address)
          throw e
        }
      }
      // Signing in with a passkey: a challenge, then the browser's signature of it, for the same half day a code gives.
      if (url.pathname === '/v1/web/passkeys/challenge' && req.method === 'POST' && !hostMembers) {
        if (await attempts.limited(address)) return send(429, { error: 'too many failed sign-ins; try again in a minute' })
        // Asked and counted in one go: with a wait in between, many at once would all pass.
        if (challenges.limited(address)) return send(429, { error: 'too many sign-in attempts; try again in a minute' })
        challenges.failed(address)
        return send(200, { challenge: await keys.challenge(null), rpId: new URL(base).hostname })
      }
      if (url.pathname === '/v1/web/passkeys/signin' && req.method === 'POST' && !hostMembers) {
        if (await attempts.limited(address)) return send(429, { error: 'too many failed sign-ins; try again in a minute' })
        try {
          const who = await keys.use(await body(req))
          const pair = await signIns.open({ memberId: who.memberId, adminHash: who.adminHash, scope: 'web', maxMs: 12 * 3_600_000 })
          return send(200, { ...pair, team: teamName, kind })
        } catch (e) {
          if (e.status === 401) await attempts.failed(address)
          throw e
        }
      }
      if (url.pathname === '/v1/invites/redeem' || url.pathname === '/v1/session/refresh') {
        if (req.method !== 'POST') return { status: 405, headers: { allow: 'POST' } }
        // A refresh is only held back once it is wrong (see oauth.mjs); guessing at invite codes is held back up front.
        const redeeming = url.pathname === '/v1/invites/redeem'
        const tooMany = () => send(429, { error: 'too many failed sign-ins; try again in a minute' })
        if (redeeming && (await attempts.limited(address))) return tooMany()
        const sent = await body(req)
        try {
          if (url.pathname === '/v1/invites/redeem') return send(200, { ...(await signIns.redeem(sent.invite)), team: teamName })
          const { adminHash, ...pair } = await signIns.refresh(sent.refreshToken)
          if (adminHash && !tokens.some((t) => sha256(t) === adminHash)) throw new HttpError(401, 'the server token was changed: connect again with the new one')
          return send(200, pair)
        } catch (e) {
          if (e.status === 401) {
            if (!redeeming && (await attempts.limited(address))) return tooMany()
            await attempts.failed(address)
          }
          throw e
        }
      }
      if (url.pathname === '/v1/sso') {
        if (!single) return send(404, { error: 'this team has no single sign-on' })
        if (req.method === 'GET') return send(200, { ...single.public(), team: teamName })
        if (req.method !== 'POST') return { status: 405, headers: { allow: 'GET, POST' } }
        if (await attempts.limited(address)) return send(429, { error: 'too many failed sign-ins; try again in a minute' })
        try {
          return send(200, { ...(await single.signIn((await body(req)).idToken)), team: teamName })
        } catch (e) {
          if (e.status === 401 || e.status === 403) await attempts.failed(address)
          throw e
        }
      }
      if (url.pathname === '/mcp') {
        // Streamable HTTP without server-sent streams: POST in, JSON out. GET (a stream) is not offered.
        if (req.method !== 'POST') return { status: 405, headers: { allow: 'POST' } }
        const who = (call.who = await identify(req, address))
        if (!who) return send(401, { error: 'invalid token' }, { 'www-authenticate': `Bearer realm="agentdeck"${assistants ? `, resource_metadata="${base}/.well-known/oauth-protected-resource"` : ''}` })
        if (who.old) return send(401, { error: 'this token is from an older version: connect again with a new invite code' })
        if (who.only && who.only !== 'mcp') return send(403, { error: 'this sign-in is for the web page' })
        // The tools here write. A sign-in that only reads (the board's, its link code, a feed token) has no use for them.
        if (who.feed || who.board || who.link) return send(403, { error: 'this sign-in only reads' })
        // Held on to before the tools are listed or run.
        who.reader = await onlyReads(who)
        const asked = await body(req)
        call.tools = []
        const [status, out] = await handleMcp(asked, who, req.headers, { base, ran: call.tools })
        return out === undefined ? { status, headers: {} } : send(status, out)
      }
      const asked = `${req.method} ${url.pathname}`
      const route = Object.hasOwn(routes, asked) && routes[asked]
      if (!route) return send(404, { error: 'not found' })
      const who = (call.who = await identify(req, address))
      if (!who) return send(401, { error: 'invalid token' })
      if (who.old && asked !== 'POST /v1/session') return send(401, { error: 'this token is from an older version: update AgentDeck, or ask for a new invite code' })
      if (who.only === 'mcp') return send(403, { error: 'this sign-in is for an assistant: it works over MCP only' })
      if (who.only === 'web' && !WEB_ROUTES.has(asked)) return send(403, { error: 'the web page cannot do this' })
      if (who.agent && !AGENT_ROUTES.has(asked)) return send(403, { error: 'an agent token cannot do this' })
      if (who.feed && !FEED_ROUTES.has(asked)) return send(403, { error: 'a feed token only reads claims and events' })
      // A board sign-in reads the board, and a link code does nothing but become one.
      if ((who.board && !BOARD_ROUTES.has(asked)) || (who.link && asked !== 'POST /v1/board/session')) return send(403, { error: 'this sign-in only reads the board' })
      if (await onlyReads(who)) {
        if (req.method !== 'GET' && !READER_ROUTES.has(asked)) return send(403, { error: cannotSave() })
        who.reader = true
      }
      req.base = base
      if (!url.pathname.startsWith('/v1/web/passkeys') && asked !== 'PUT /v1/presence')
        req.screen = async (data) => {
          const { refused, warning } = await screen(data)
          if (refused) throw new HttpError(400, refused)
          return warning
        }
      const out = await route(req, url, who)
      return send(200, req.warning && out && !Array.isArray(out) ? { ...out, warning: req.warning } : out)
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message })
      if (badValue(e)) return send(400, { error: 'invalid value' })
      onError(e)
      return send(500, { error: 'internal error' })
    }
  }

  /** One request in Node's shape: { method, url, headers, and the body to iterate }. Answers { status, headers, body }. */
  async function handle(req, { address, base } = {}) {
    const call = { who: null, method: req.method, path: null, base }
    const out = await answer(req, address, call)
    // The work is done and saved by now, so a host that cannot write it down does not turn the answer into an error.
    try {
      const { who, method, path, tools } = call
      const { keyHash, adminHash, ...asked } = who ?? {}
      await onAnswer({ who: who && asked, method, path, tools, address, status: out.status })
    } catch (e) {
      onError(e)
    }
    return out
  }

  return {
    handle,

    /** This team's board as its owner sees it, for the view over every team (teams.mjs). */
    board: () => routes['GET /v1/board']({ headers: {} }, new URL('http://server/v1/board'), { id: null, role: 'admin', owner: true, name: `${teamName} admin` }),

    /** The server's owner removed a passkey on the first team: what they hold here ends (teams.mjs). */
    endOwner: () => keys.endOwner(),

    /** A web page sign-in for the holder of a server token, on a server that holds several teams (teams.mjs). */
    openWeb: async (adminHash) => ({ ...(await signIns.open({ adminHash, scope: 'web', maxMs: 12 * 3_600_000 })), team: teamName, kind }),

    /** The same for a web standard Request, where `prefix` is the path this server is under. Answers a Response. */
    async fetch(request, { prefix: under = '', address } = {}) {
      const url = new URL(request.url)
      const prefix = under.replace(/(?<!\/)\/+$/, '')
      const inside = `${url.pathname}/`.startsWith(`${prefix}/`)
      const out = await handle(
        {
          method: request.method,
          url: inside ? (url.pathname.slice(prefix.length) || '/') + url.search : '/not-found',
          headers: Object.fromEntries(request.headers),
          async *[Symbol.asyncIterator]() {
            if (request.body) yield* request.body
          }
        },
        { address, base: url.origin + prefix }
      )
      return new Response(out.body, { status: out.status, headers: out.headers })
    },

    /** Every route: what it is, whether it changes anything, which limited sign-ins may use it, and `run(req, url, who)`. */
    routes: Object.entries(routes).map(([asked, run]) => {
      const [method, path] = asked.split(' ')
      return { method, path, writes: method !== 'GET', agent: AGENT_ROUTES.has(asked), feed: FEED_ROUTES.has(asked), board: BOARD_ROUTES.has(asked), run }
    }),

    /** What is on which ticket, and what happened (work.mjs), for a host that shows it itself. */
    work: log,

    /**
     * For the host to run about once an hour: sessions nobody refreshed for a day are gone for good, and with `historyDays`
     * so is activity history older than that.
     */
    async cleanUp() {
      const gone = await pool.query("delete from presence where updated_at < now() - interval '1 day'")
      const days = await daysKept()
      if (days) await forgetOlder(pool, days)
      await desk.forget()
      return gone
    }
  }
}

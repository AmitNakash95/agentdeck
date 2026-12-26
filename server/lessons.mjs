// A lesson's optional details, and which lessons a session is given. A lesson keeps one repository; its details can
// add more, narrow it to topics, and say where and when it was learned. What agents do with a lesson they were given
// is recorded as a mark, without free text.
import { oneLine } from './input.mjs'

export const GIVE_MAX = 8
const GIVE_CHARS = 6000
export const MARKS = new Set(['helped', 'not_needed', 'wrong'])

const line = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? oneLine(v) : null)
const list = (v, max, each, clean) => {
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || v.length > max) return null
  const out = v.map((x) => line(x, each)).map((x) => x && clean(x))
  return out.every(Boolean) ? [...new Set(out)] : null
}
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

const FIELDS = {
  title: (v) => line(v, 120),
  source: (v) => (typeof v === 'string' && /^https:\/\/[^\s<>"'`]{1,490}$/.test(v) ? v : null),
  commit: (v) => (typeof v === 'string' && /^[0-9a-f]{7,40}$/i.test(v) ? v.toLowerCase() : null),
  checkedOn: (v) => (typeof v === 'string' && isDay(v) && Date.parse(v) <= Date.now() + 86_400_000 ? v : null),
  repos: (v) => list(v, 20, 300, (x) => x.toLowerCase()),
  topics: (v) => list(v, 10, 60, (x) => x)
}

/** The details sent with a lesson: only known fields, or a message naming the one that cannot be stored. */
export function lessonMeta(input) {
  const meta = {}
  for (const [name, read] of Object.entries(FIELDS)) {
    const given = input?.[name]
    if (given === undefined || given === null || given === '') continue
    const value = read(given)
    if (value === null) return { error: `invalid ${name}` }
    if (!Array.isArray(value) || value.length) meta[name] = value
  }
  return { meta: Object.keys(meta).length ? meta : null }
}

const words = (text) =>
  String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}+#]+/u)
    .filter(Boolean)
    .join(' ')

/** How well a lesson fits a session: 0 not at all, 1 by its repository, 2 by a topic as well. */
export function fit(meta, about) {
  const topics = meta?.topics ?? []
  if (!topics.length) return 1
  return topics.some((t) => words(t) && ` ${words(about)} `.includes(` ${words(t)} `)) ? 2 : 0
}

/** The best fitting of these lessons (newest first), within what a session can take in. */
export function choose(rows, about) {
  let left = GIVE_CHARS
  return rows
    .map((r) => ({ r, score: fit(r.meta, about) }))
    .filter((x) => x.score)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.r)
    .filter((r) => r.text.length <= left && (left -= r.text.length) >= 0)
    .slice(0, GIVE_MAX)
}

export function lessonRoutes({ pool, body, HttpError, ownerOf, acceptRepo, log, tickets }) {
  const str = (v, name, max) => {
    const out = line(v, max)
    if (!out) throw new HttpError(400, `invalid ${name}`)
    return out
  }

  /** The approved lessons for one session on one ticket. Asked again, the same ones are given. */
  async function give(who, { session, repo, ticket, branch, agent }) {
    const id = str(session, 'session', 64)
    const key = str(repo, 'repo', 300).toLowerCase()
    const [name] = tickets([ticket])
    await acceptRepo(key)
    const member = ownerOf(who)
    let { rows } = await pool.query(
      `select l.id, l.text, l.meta from lesson_given g join learnings l on l.id = g.lesson
       where g.session = $1 and g.ticket = $2 and g.member = $3 and l.status is null order by g.n`,
      [id, name, member]
    )
    if (!rows.length) {
      const found = await pool.query(
        `select id, text, meta from learnings where status is null and (repo = $1 or meta->'repos' ? $1) order by created_at desc limit 500`,
        [key]
      )
      rows = choose(found.rows, `${name} ${typeof branch === 'string' ? branch.slice(0, 500) : ''}`)
      for (const [n, r] of rows.entries())
        await pool.query(
          'insert into lesson_given (session, lesson, ticket, repo, member, n) values ($1, $2, $3, $4, $5, $6) on conflict do nothing',
          [id, r.id, name, key, member, n + 1]
        )
      if (rows.length) await log.record('lessons.given', { repo: key, user: who.name, session: id, agent: agent === 'claude' || agent === 'codex' ? agent : 'mcp', tickets: [name], lessons: rows.map((r) => r.id) })
    }
    return rows.map((r) => ({ id: r.id, text: r.text, ...r.meta }))
  }

  /** What a lesson was worth, said for one your own session was given. */
  async function mark(who, { lesson, mark: said, session }) {
    if (!MARKS.has(said)) throw new HttpError(400, 'mark is helped, not_needed or wrong')
    const { rows } = await pool.query(
      // One mark is about one piece of work: the latest one that was given the lesson.
      `update lesson_given set mark = $3, kept = false where lesson = $1 and (session, ticket) = (
         select session, ticket from lesson_given where lesson = $1 and member = $2 and ($4::text is null or session = $4)
           and given_at > now() - interval '30 days' order by given_at desc limit 1)
       returning ticket, repo`,
      [lesson, ownerOf(who), said, session ?? null]
    )
    if (!rows.length) throw new HttpError(404, 'no session of yours was given that lesson')
    // No name and no session: a mark is about the lesson, not about who said so.
    await log.record('lesson.marked', { repo: rows[0].repo, user: '', session: '', agent: 'mcp', tickets: [rows[0].ticket], lessons: [lesson], mark: said })
    return { ok: true }
  }

  return {
    give,
    mark,
    routes: {
      'POST /v1/lessons/give': async (req, _url, who) => ({ lessons: await give(who, await body(req)) }),
      'POST /v1/lessons/mark': async (req, _url, who) => mark(who, await body(req))
    }
  }
}

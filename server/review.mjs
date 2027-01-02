// Suggested lessons and the decision history, shared by the REST routes (core.mjs) and the MCP tools (mcp.mjs).
// Same rules as src/shared/review.ts: keep the two in step.
import { randomUUID } from 'node:crypto'
import { visible } from './input.mjs'

const wordsOf = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => !['a', 'an', 'the'].includes(w))
const CHANGES_MEANING = /\d|^(not|no|never|without|only|except|dont|don|doesn|isn|cannot|can|t|לא|אל|בלי|רק)$/
export const norm = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase()

export { visible }

/** Whether a new lesson says nothing an existing one does not (src/shared/review.ts has the same rule and explains it). */
export function sameLesson(candidate, existing) {
  const a = wordsOf(candidate)
  const b = wordsOf(existing)
  if (!a.length || !b.length) return norm(candidate) === norm(existing)
  if (a.length < 8 ? a.length !== b.length : a.length < b.length * 0.9) return false
  let i = 0
  const left = []
  for (const w of b) {
    if (w === a[i]) i++
    else left.push(w)
  }
  return i === a.length && !left.some((w) => CHANGES_MEANING.test(w))
}

/** The details of a lesson in one order: a database may hand an object back with its keys in another. */
export const details = (meta) => JSON.stringify(Object.entries(meta ?? {}).sort(([a], [b]) => a.localeCompare(b)))

/** What the history says of a lesson written over (`before`: as it was, if it was there), or null when nothing changed. */
export function replacedAs(before, now) {
  if (!before) return now.status === 'rejected' ? 'rejected' : now.status ? 'suggested' : 'saved'
  if (now.status !== before.status) {
    if (now.status === 'rejected') return before.status ? 'rejected' : 'removed'
    return now.status ? 'suggested' : 'approved'
  }
  const same = ['repo', 'text', 'author'].every((k) => now[k] === before[k]) && details(now.meta) === details(before.meta)
  return same ? null : 'edited'
}

/**
 * One entry of the history, as a statement. id: given for entries from a client (re-sending one is harmless), made here otherwise.
 * lesson: written only while that lesson is still as it was read, for an entry that goes with a change to it.
 */
export function historyEntry(e, lesson) {
  const values = [e.id ?? randomUUID(), e.repo, e.kind, e.subject, e.text ?? '', e.before ?? null, e.actor, e.by, e.agent ?? null, e.session ?? null, e.at ?? new Date().toISOString()]
  const columns = 'insert into decisions (id, repo, kind, subject, text, before_text, actor, actor_type, agent, session, created_at)'
  const entry = '$1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, least($11::timestamptz, now())'
  if (!lesson) return [`${columns} values (${entry}) on conflict (id) do nothing`, values]
  return [`${columns} select ${entry} where exists (select 1 from learnings where id = $12 and text = $13 and status is not distinct from $14)`, [...values, lesson.id, lesson.text, lesson.status]]
}

export async function record(db, e) {
  await db.query(...historyEntry(e))
}

/**
 * Whether a suggestion is taken: 'ok', or why not. 'rejected': a person rejected or removed the same lesson.
 * 'duplicate': it is saved or waiting already.
 */
export async function verdict(db, { id, repo, text }) {
  const { rows } = await db.query('select text, status from learnings where repo = $1 and id <> $2 order by created_at desc limit 5000', [repo, id])
  const same = rows.filter((r) => sameLesson(text, r.text))
  if (same.some((r) => r.status === 'rejected')) return 'rejected'
  return same.length ? 'duplicate' : 'ok'
}

/**
 * Stores a suggestion unless it is taken, also when the same one is on its way twice. It is written only while the
 * repository holds as many lessons as when they were compared: Postgres takes one writer per repository at a time (the
 * lock), D1 runs a batch alone, and a writer that finds one more compares again.
 * Answers { skipped } (see `verdict`) or { stored }: false when this id is stored already.
 */
export async function suggest(db, l) {
  for (let turn = 0; turn < 100; turn++) {
    const { n } = (await db.query('select count(*)::int as n from learnings where repo = $1', [l.repo])).rows[0]
    const v = await verdict(db, l)
    if (v !== 'ok') return { skipped: v }
    const [done] = await db.batch(
      [[
        `insert into learnings (id, repo, text, author, session, agent, created_at, status, meta, author_id)
         select $1::uuid, $2, $3, $4, $5, $6, least($7::timestamptz, now()), 'suggested', $8, $9
         where (select count(*) from learnings where repo = $2) = $10 on conflict (id) do nothing`,
        [l.id, l.repo, l.text, l.author, l.session, l.agent, l.createdAt, l.meta, l.authorId, n]
      ]],
      { lock: `lessons:${l.repo}` }
    )
    if (done.rowCount) return { stored: true }
    if ((await db.query('select 1 from learnings where id = $1', [l.id])).rows.length) return { stored: false }
  }
  throw Object.assign(new Error('too many lessons are being saved for this repository at once; try again'), { status: 409 })
}

/** How many lessons one person may save or suggest in a day (UTC), and how many of theirs may wait for review. */
export const LESSONS_A_MINUTE = 30
export const DAILY_LESSONS = 1000
export const MAX_WAITING = 200

/** The limits an admin can change: where each is kept, what it is until then, and the most anyone can set it to. */
export const LIMITS = {
  lessonsPerMinute: { key: 'lessons_per_minute', standard: LESSONS_A_MINUTE, most: 1000 },
  lessonsPerDay: { key: 'lessons_per_day', standard: DAILY_LESSONS, most: 100_000 },
  suggestionsWaiting: { key: 'suggestions_waiting', standard: MAX_WAITING, most: 5000 }
}

/** What the web page calls each of these settings: a refusal names it so. */
export const LABELS = {
  lessonsPerMinute: 'Lessons a person can add a minute',
  lessonsPerDay: 'Lessons a person can add a day',
  suggestionsWaiting: 'Suggestions a person can have waiting for review',
  historyDays: 'Days of activity history to keep'
}

export const wholeIn = (value, least, most) => Number.isInteger(value) && value >= least && value <= most

/** teamServer's `lessonMaximums`: the most an admin of this server can set. A wrong value stops the server with a plain reason. */
export function lessonMaximums(given = {}) {
  const out = {}
  for (const [name, { most }] of Object.entries(LIMITS)) {
    const value = given[name]
    if (value === undefined || value === null || String(value).trim() === '') out[name] = most
    else if (wholeIn(Number(value), 1, most)) out[name] = Number(value)
    else throw new Error(`the maximum for ${name} must be a whole number from 1 to ${most}`)
  }
  return out
}

/**
 * The limits in force: what a team's admin chose, else the standard one, and never above the maximum. `rules` is the
 * host's maximums, or a function answering { maximums, standards } where a server sets its own for all its teams.
 */
export async function lessonLimits(db, rules = lessonMaximums()) {
  const { maximums, standards = {} } = typeof rules === 'function' ? await rules() : { maximums: rules }
  const { rows } = await db.query('select key, value from team_settings where key = any($1)', [Object.values(LIMITS).map((l) => l.key)])
  const kept = new Map(rows.map((r) => [r.key, Number(r.value)]))
  return Object.fromEntries(Object.entries(LIMITS).map(([name, l]) => [name, Math.min(kept.get(l.key) || standards[name] || l.standard, maximums[name])]))
}

/**
 * Takes one of this person's lessons for this minute and today, before it is checked and stored. Answers { refused } with
 * why not, or { giveBack } to call when nothing was stored after all: that returns the day's count only, because the work
 * of checking it was done, and the minute is what paces that work. Both are taken in one statement, so requests sent at
 * once cannot pass them. The waiting cap is counted first, so requests at once can pass it by at most a minute's worth.
 */
export async function takeLesson(db, member, suggested, maximums) {
  const { lessonsPerMinute, lessonsPerDay, suggestionsWaiting } = await lessonLimits(db, maximums)
  if (suggested) {
    const waiting = await db.query("select count(*)::int as n from learnings where author_id = $1 and status = 'suggested'", [member])
    if (waiting.rows[0].n >= suggestionsWaiting) return { refused: `you have ${suggestionsWaiting} suggested lessons waiting; some need to be reviewed first` }
  }
  const minute = new Date().toISOString().slice(0, 16)
  const day = minute.slice(0, 10)
  const { rows } = await db.query(
    `insert into lesson_quota (member, day, n, minute, m) values ($1, $2, 1, $3, 1)
     on conflict (member) do update set day = $2, n = case when lesson_quota.day = $2 then lesson_quota.n + 1 else 1 end,
       minute = $3, m = case when lesson_quota.minute = $3 then lesson_quota.m + 1 else 1 end
     where (lesson_quota.day <> $2 or lesson_quota.n < $4) and (lesson_quota.minute <> $3 or lesson_quota.m < $5) returning n`,
    [member, day, minute, lessonsPerDay, lessonsPerMinute]
  )
  if (!rows.length) {
    const used = await db.query('select day, n from lesson_quota where member = $1', [member])
    if (used.rows[0]?.day === day && used.rows[0].n >= lessonsPerDay) return { refused: `you reached the limit of ${lessonsPerDay} lessons a day; it starts again at midnight UTC` }
    return { refused: `more than ${lessonsPerMinute} lessons in a minute; try again in a minute` }
  }
  return { giveBack: () => db.query('update lesson_quota set n = n - 1 where member = $1 and day = $2 and n > 0', [member, day]) }
}

export const decisionRow = (r) => ({
  id: r.id,
  repo: r.repo,
  kind: r.kind,
  subject: r.subject,
  text: r.text,
  ...(r.before_text ? { before: r.before_text } : {}),
  actor: r.actor,
  by: r.actor_type,
  ...(r.agent ? { agent: r.agent } : {}),
  ...(r.session ? { session: r.session } : {}),
  at: r.created_at.toISOString()
})

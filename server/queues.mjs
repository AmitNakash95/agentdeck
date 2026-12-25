// Shared task queues. A queue is private to its owner and the members invited to it (admins included: they see only
// their own). Only the owner changes a queue; each member writes only their own answer and progress. Nothing here ever
// runs: a member's app runs a task only after that member approved its exact text on their own computer.

import { oneLine } from './input.mjs'

const AGENTS = ['claude', 'ollama', 'codex', 'gemini']
const STATUSES = ['proposed', 'queued', 'running', 'done', 'failed']
// Never starting with a dash: it becomes an argument of the agent's command line.
const MODEL = /^\w[\w.:/@-]{0,99}$/
const ID = /^[\w-]{1,64}$/

const text = (v, max) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : null)
/** A name or title, on one line. */
const label = (v, max) => text(typeof v === 'string' ? oneLine(v) : v, max)

/** The queue as stored, or null when something in it is not acceptable. */
export function cleanQueue(input) {
  const name = label(input?.name, 120)
  const repo = label(input?.repo, 300)
  if (!name || !repo || !Array.isArray(input.tasks) || input.tasks.length > 100 || !Array.isArray(input.members) || input.members.length > 50) return null
  const members = [...new Set(input.members.filter((m) => typeof m === 'string' && ID.test(m)))]
  const tasks = []
  for (const t of input.tasks) {
    const prompt = text(t?.prompt, 4000)
    if (!prompt || !ID.test(t.id ?? '') || !AGENTS.includes(t.agent)) return null
    if (t.model && !MODEL.test(t.model)) return null
    tasks.push({
      id: t.id,
      title: label(t.title, 120) ?? oneLine(prompt).slice(0, 120),
      prompt,
      agent: t.agent,
      ...(t.model ? { model: t.model } : {}),
      assignee: typeof t.assignee === 'string' && ID.test(t.assignee) ? t.assignee : ''
    })
  }
  return { name, repo, members, tasks, started: input.started === true, share: input.share === true }
}

export function cleanStatuses(input) {
  return Object.fromEntries(
    Object.entries(input && typeof input === 'object' ? input : {})
      .filter(([k, v]) => ID.test(k) && STATUSES.includes(v))
      .slice(0, 100)
  )
}

export function cleanReports(input) {
  return Object.fromEntries(
    Object.entries(input && typeof input === 'object' ? input : {})
      .filter(([k, v]) => ID.test(k) && typeof v === 'string')
      .slice(0, 100)
      .map(([k, v]) => [k, v.slice(0, 4000)])
  )
}

export function queueRoutes({ pool, body, HttpError, acceptRepo, newId }) {
  const me = (who) => who.id ?? 'admin'
  async function find(id) {
    const { rows } = await pool.query('select id, owner, doc from team_queues where id = $1', [String(id)])
    return rows[0]
  }
  const invited = (row, who) => row && (row.owner === me(who) || row.doc.members.includes(me(who)))
  const gone = () => new HttpError(404, 'no such queue')
  return {
    'GET /v1/queues': async (_req, _url, who) => {
      const [{ rows }, people, creator] = await Promise.all([
        pool.query(
          // Your own first: queues others invite you to cannot push yours off the list.
          'select id, owner, doc from team_queues where owner = $1 or doc->\'members\' ? $1 order by (owner = $1) desc, updated_at desc limit 100',
          [me(who)]
        ),
        pool.query('select id, name from members where revoked_at is null order by name limit 500'),
        pool.query("select value from team_settings where key = 'creator_name'")
      ])
      const claims = rows.length
        ? (await pool.query('select queue_id, task_id, member from team_queue_claims where queue_id = any($1)', [rows.map((r) => r.id)])).rows
        : []
      const replies = rows.length
        ? (await pool.query('select queue_id, member, answer, hash, tasks, reports from team_queue_replies where queue_id = any($1)', [rows.map((r) => r.id)])).rows
        : []
      return {
        me: me(who),
        people: [{ id: 'admin', name: creator.rows[0]?.value ?? 'Team creator' }, ...people.rows.map((p) => ({ id: p.id, name: p.name }))],
        queues: rows.map((r) => ({
          ...r.doc,
          id: r.id,
          owner: r.owner,
          claims: Object.fromEntries(claims.filter((c) => c.queue_id === r.id).map((c) => [c.task_id, c.member])),
          replies: replies.filter((x) => x.queue_id === r.id).map((x) => ({ member: x.member, answer: x.answer, hash: x.hash, tasks: x.tasks, reports: r.doc.share ? x.reports : {} }))
        }))
      }
    },

    'POST /v1/queues': async (req, _url, who) => {
      const input = await body(req)
      const doc = cleanQueue(input)
      if (!doc) throw new HttpError(400, 'a queue needs a name, a repository and valid tasks')
      await acceptRepo(doc.repo)
      // The creator signs in with the server's own token, which carries no name: keep the one their app sends.
      const by = who.owner && label(input.by, 200)
      if (by) await pool.query(`insert into team_settings (key, value) values ('creator_name', $1) on conflict (key) do update set value = excluded.value`, [by])
      if (input.id) {
        const row = await find(input.id)
        if (!row || row.owner !== me(who)) throw gone()
        await pool.query('update team_queues set doc = $2, updated_at = now() where id = $1', [row.id, doc])
        // A claim lasts while its task is unassigned and its claimer is in the plan, so nobody who is away holds a task for good.
        const open = doc.tasks.filter((t) => !t.assignee).map((t) => t.id)
        await pool.query('delete from team_queue_claims where queue_id = $1 and not (task_id = any($2) and member = any($3))', [row.id, open, [row.owner, ...doc.members]])
        return { id: row.id }
      }
      const id = newId()
      const owned = await pool.query('select count(*)::int as n from team_queues where owner = $1', [me(who)])
      if (owned.rows[0].n >= 50) throw new HttpError(429, 'you have 50 shared queues; delete one first')
      await pool.query('insert into team_queues (id, owner, doc) values ($1, $2, $3)', [id, me(who), doc])
      return { id }
    },

    'POST /v1/queues/remove': async (req, _url, who) => {
      const { id } = await body(req)
      await pool.query('delete from team_queues where id = $1 and owner = $2', [String(id), me(who)])
      return { ok: true }
    },

    'POST /v1/queues/claim': async (req, _url, who) => {
      const { id, task } = await body(req)
      const row = await find(id)
      if (!invited(row, who)) throw gone()
      const free = row.doc.started && row.doc.tasks.some((t) => t.id === task && !t.assignee)
      const approved = (await pool.query("select 1 from team_queue_replies where queue_id = $1 and member = $2 and answer = 'approved'", [row.id, me(who)])).rowCount
      if (!free || (!approved && row.owner !== me(who))) return { won: false }
      await pool.query('insert into team_queue_claims (queue_id, task_id, member) values ($1, $2, $3) on conflict do nothing', [row.id, task, me(who)])
      const { rows } = await pool.query('select member from team_queue_claims where queue_id = $1 and task_id = $2', [row.id, task])
      return { won: rows[0]?.member === me(who) }
    },

    'POST /v1/queues/reply': async (req, _url, who) => {
      const { id, answer, hash, tasks, reports } = await body(req)
      if (answer !== 'approved' && answer !== 'declined') throw new HttpError(400, 'answer is approved or declined')
      const row = await find(id)
      if (!invited(row, who)) throw gone()
      await pool.query(
        `insert into team_queue_replies (queue_id, member, answer, tasks, hash, reports) values ($1, $2, $3, $4, $5, $6)
         on conflict (queue_id, member) do update set answer = $3, tasks = $4, hash = $5, reports = $6`,
        [String(id), me(who), answer, cleanStatuses(tasks), typeof hash === 'string' ? hash.slice(0, 64) : '', row.doc.share ? cleanReports(reports) : {}]
      )
      // Stepping out frees what you had claimed, for someone else.
      if (answer === 'declined') await pool.query('delete from team_queue_claims where queue_id = $1 and member = $2', [String(id), me(who)])
      return { ok: true }
    }
  }
}

// Suggested lessons and the decision history, shared by the REST routes (index.mjs) and the MCP tools (mcp.mjs).
// Same rules as src/shared/review.ts: keep the two in step.

/** Per agent session, and per agent a day (a rolling 24 hours): suggestions beyond these are declined until the window passes. */
export const LIMITS = { perSession: 5, perDay: 20, windowMs: 24 * 3_600_000 }

/** The same text, ignoring case and spacing: how "suggested again" is recognised. */
export const norm = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase()

/** One entry of the history. id: given for entries from a client (re-sending one is harmless), made here otherwise. */
export async function record(db, e) {
  await db.query(
    `insert into decisions (id, repo, kind, subject, text, before_text, actor, actor_type, agent, session, created_at)
     values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, least($11::timestamptz, now()))
     on conflict (id) do nothing`,
    [e.id ?? null, e.repo, e.kind, e.subject, e.text ?? '', e.before ?? null, e.actor, e.by, e.agent ?? null, e.session ?? null, e.at ?? new Date().toISOString()]
  )
}

/**
 * Whether a suggestion is taken: 'ok', or why not. 'rejected': a person rejected or removed the same text. 'duplicate':
 * it is saved or waiting already. 'limit': this agent session (or this agent today) used up its suggestions.
 */
export async function verdict(db, { id, repo, text, author, agent, session }) {
  const t = norm(text)
  const { rows } = await db.query('select text, status from learnings where repo = $1 and id <> $2 order by created_at desc limit 5000', [repo, id])
  const same = rows.filter((r) => norm(r.text) === t)
  if (same.some((r) => r.status === 'rejected')) return 'rejected'
  if (same.length) return 'duplicate'
  const { rows: c } = await db.query(
    `select count(*) filter (where session = $3)::int as in_session, count(*) filter (where agent = $4)::int as in_day
       from decisions where kind = 'suggested' and actor = $2 and created_at >= $1`,
    [new Date(Date.now() - LIMITS.windowMs), author, session, agent]
  )
  return c[0].in_session >= LIMITS.perSession || c[0].in_day >= LIMITS.perDay ? 'limit' : 'ok'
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

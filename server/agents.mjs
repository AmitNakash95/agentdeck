// Private copies of a person's own agents. Every query is by owner: nobody else, the admin included, can list, read,
// change or remove them through this server (whoever runs the database can read it, as with everything else here).
import { createHash } from 'node:crypto'

const MAX_PER_OWNER = 200
const MAX_CHARS = 40_000

/** The member's id; the admin token's own hash, so two admin tokens never see each other's agents. */
export const agentOwner = (who, authorization) =>
  who.id ?? `admin:${createHash('sha256').update((authorization ?? '').replace(/^Bearer\s+/i, '').trim()).digest('hex')}`

export function agentRoutes({ pool, body, HttpError }) {
  const owner = (req, who) => agentOwner(who, req.headers.authorization)
  const id = (v) => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(v)) throw new HttpError(400, 'invalid id')
    return v
  }
  return {
    'GET /v1/agents': async (req, _url, who) => {
      const { rows } = await pool.query('select def from agent_defs where owner = $1 order by id', [owner(req, who)])
      return rows.map((r) => r.def)
    },

    'PUT /v1/agents': async (req, _url, who) => {
      const def = await body(req)
      const key = id(def.id)
      const text = JSON.stringify(def)
      if (Array.isArray(def) || typeof def.title !== 'string' || !Array.isArray(def.checklist) || text.length > MAX_CHARS)
        throw new HttpError(400, 'invalid agent')
      const mine = owner(req, who)
      const { rows } = await pool.query('select count(*)::int as n from agent_defs where owner = $1 and id <> $2', [mine, key])
      if (rows[0].n >= MAX_PER_OWNER) throw new HttpError(429, `you can keep ${MAX_PER_OWNER} agents here`)
      await pool.query(
        'insert into agent_defs (owner, id, def) values ($1, $2, $3) on conflict (owner, id) do update set def = excluded.def, updated_at = now()',
        [mine, key, text]
      )
      return { ok: true }
    },

    'POST /v1/agents/remove': async (req, _url, who) => {
      const { id: key } = await body(req)
      await pool.query('delete from agent_defs where owner = $1 and id = $2', [owner(req, who), id(key)])
      return { ok: true }
    }
  }
}

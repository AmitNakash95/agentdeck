// Private copies of a person's own agents and profiles. Every query is by owner: nobody else, the admin included, can list, read,
// change or remove them through this server (whoever runs the database can read it, as with everything else here).
import { createHash } from 'node:crypto'

/** The member's id; the admin token's own hash, so two admin tokens never see each other's agents. */
export const agentOwner = (who, authorization) =>
  who.id ?? `admin:${createHash('sha256').update((authorization ?? '').replace(/^Bearer\s+/i, '').trim()).digest('hex')}`

function privateRoutes({ pool, body, HttpError }, { path, table, what, max, chars, valid }) {
  const owner = (req, who) => agentOwner(who, req.headers.authorization)
  const id = (v) => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(v)) throw new HttpError(400, 'invalid id')
    return v
  }
  return {
    [`GET ${path}`]: async (req, _url, who) => {
      const { rows } = await pool.query(`select def from ${table} where owner = $1 order by id`, [owner(req, who)])
      return rows.map((r) => r.def)
    },

    [`PUT ${path}`]: async (req, _url, who) => {
      const def = await body(req)
      const key = id(def.id)
      const text = JSON.stringify(def)
      if (Array.isArray(def) || typeof def.title !== 'string' || !valid(def) || text.length > chars)
        throw new HttpError(400, `invalid ${what}`)
      const mine = owner(req, who)
      const { rows } = await pool.query(`select count(*)::int as n from ${table} where owner = $1 and id <> $2`, [mine, key])
      if (rows[0].n >= max) throw new HttpError(429, `you can keep ${max} ${what}s here`)
      await pool.query(
        `insert into ${table} (owner, id, def) values ($1, $2, $3) on conflict (owner, id) do update set def = excluded.def, updated_at = now()`,
        [mine, key, text]
      )
      return { ok: true }
    },

    [`POST ${path}/remove`]: async (req, _url, who) => {
      const { id: key } = await body(req)
      await pool.query(`delete from ${table} where owner = $1 and id = $2`, [owner(req, who), id(key)])
      return { ok: true }
    }
  }
}

export const agentRoutes = (deps) =>
  privateRoutes(deps, { path: '/v1/agents', table: 'agent_defs', what: 'agent', max: 200, chars: 40_000, valid: (d) => Array.isArray(d.checklist) })

export const profileRoutes = (deps) =>
  privateRoutes(deps, { path: '/v1/profiles', table: 'profile_defs', what: 'profile', max: 50, chars: 300_000, valid: (d) => typeof d.instructions === 'string' })

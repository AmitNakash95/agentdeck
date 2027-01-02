// Several teams on one server. Each team is a team server of its own (core.mjs) over storage of its own, so there is no
// query that could mix them: the first team keeps the storage and address the server has, and each further one is at
// /t/<name>. The design is in docs/hosting.md.
import { HttpError, teamServer, failedSignIns } from './core.mjs'
import { noSlash } from './input.mjs'
import { LABELS, LIMITS, wholeIn } from './review.mjs'
import { MIN_HISTORY_DAYS } from './work.mjs'

const NAME = /^[a-z][a-z0-9-]{1,30}$/
const MOST = { ...Object.fromEntries(Object.entries(LIMITS).map(([name, l]) => [name, l.most])), historyDays: 36_500 }
const LEAST = { historyDays: MIN_HISTORY_DAYS }

/** The owner's routes: the further teams, and the values the server sets for every team. */
export const serverRoutes = (server, body, HttpError) => {
  const ownerOnly = (who) => {
    if (!who.owner) throw new HttpError(403, "only the server's owner can manage its teams")
  }
  return {
    'GET /v1/server': async (_req, _url, who) => {
      ownerOnly(who)
      return server.describe()
    },
    // Every team's board at once, for the owner's web page.
    'GET /v1/server/overview': async (_req, _url, who) => {
      ownerOnly(who)
      if (who.only !== 'web') throw new HttpError(403, 'do this on the team’s web page')
      return { teams: await server.overview() }
    },
    'POST /v1/server/teams': async (req, _url, who) => {
      ownerOnly(who)
      const { slug, name } = await body(req)
      if (typeof slug !== 'string' || !NAME.test(slug)) throw new HttpError(400, 'an address is 2 to 31 lower case letters, digits and dashes, starting with a letter')
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 200) throw new HttpError(400, 'a team needs a name of up to 200 characters')
      if (!(await server.create(slug, name.trim()))) throw new HttpError(409, 'that address is taken, or the database still holds data for it')
      return server.describe()
    },
    // The owner's web page moving to another team's console: a sign-in there, for the server token it already holds.
    'POST /v1/server/teams/enter': async (req, _url, who) => {
      ownerOnly(who)
      if (who.only !== 'web') throw new HttpError(403, 'do this on the team’s web page')
      const { slug } = await body(req)
      const pair = await server.enter(String(slug), who.adminHash)
      if (!pair) throw new HttpError(404, 'no such team')
      return pair
    },
    'POST /v1/server/teams/close': async (req, _url, who) => {
      ownerOnly(who)
      const { slug, closed } = await body(req)
      if (typeof closed !== 'boolean' || !(await server.close(String(slug), closed))) throw new HttpError(404, 'no such team')
      return server.describe()
    },
    // { defaults, maximums }, each by name, and help: true or false. null goes back to what the server has without it.
    'POST /v1/server/settings': async (req, _url, who) => {
      ownerOnly(who)
      const given = await body(req)
      const changes = []
      for (const kind of ['defaults', 'maximums']) {
        for (const [name, value] of Object.entries(given[kind] ?? {})) {
          if (!Object.hasOwn(MOST, name)) throw new HttpError(400, `there is no setting called ${String(name).slice(0, 40)}`)
          const least = LEAST[name] ?? 1
          if (value !== null && !wholeIn(value, least, MOST[name])) throw new HttpError(400, `${LABELS[name]}: a whole number from ${least} to ${MOST[name]}`)
          changes.push([`${kind}.${name}`, value])
        }
      }
      if (given.help !== undefined) {
        if (typeof given.help !== 'boolean') throw new HttpError(400, 'help is true or false')
        changes.push(['help', given.help ? 'on' : 'off'])
      }
      if (!changes.length) throw new HttpError(400, 'nothing to change')
      const now = await server.describe()
      const after = { defaults: { ...now.defaults }, maximums: { ...now.maximums } }
      for (const [key, value] of changes) {
        const [kind, name] = key.split('.')
        if (name) after[kind][name] = value
      }
      for (const [name, standard] of Object.entries(after.defaults)) {
        if (standard && after.maximums[name] && standard > after.maximums[name]) throw new HttpError(400, `${LABELS[name]}: the standard cannot be above the maximum`)
      }
      await server.set(changes)
      return server.describe()
    }
  }
}

/**
 * pool: the first team's storage, which also holds the list of teams. open(name): the storage of another team, brought
 * to the current schema. Everything else is what teamServer takes; single sign-on and the webhook are the first team's.
 */
export function teamsServer({ pool, open, publicUrl, oidc, oidcFetch, webhookUrl, webhookSecret, teamName, attempts = failedSignIns(), onError = (e) => console.error(e), ...options }) {
  const teams = new Map()
  const rows = async () => (await pool.query('select slug, name, closed from server_teams order by slug')).rows
  const row = async (slug) => (await pool.query('select slug, name, closed from server_teams where slug = $1', [slug])).rows[0]

  async function settings() {
    // Asking the team for help stays off until the owner turns it on.
    const set = { defaults: {}, maximums: {}, help: false }
    for (const { key, value } of (await pool.query('select key, value from server_settings')).rows) {
      if (key === 'help') set.help = value === 'on'
      const [kind, name] = key.split('.')
      if (set[kind] && name) set[kind][name] = Number(value)
    }
    return set
  }

  const shared = { ...options, attempts, onError, serverSettings: settings }

  /**
   * A further team's copy of the host's hooks. The host is told which team it is asked about, and what it says about who
   * someone is counts there only for a member of that team: the role is the team's, and nobody is its owner.
   */
  function hooks(slug, storage) {
    const { signIn, browserUser, reposOf, readOnly, onAnswer } = options
    const at = { team: slug }
    const member = async (theirs) => {
      if (!theirs?.id) return null
      const { rows } = await storage.query('select id, name, role from members where id = $1 and revoked_at is null', [theirs.id])
      return rows[0] ? { ...rows[0], owner: false } : null
    }
    return {
      ...(signIn && { signIn: async (token) => member(await signIn(token, at)) }),
      ...(browserUser && { browserUser: (request) => browserUser({ ...request, ...at }) }),
      ...(reposOf && { reposOf: (who) => reposOf(who, at) }),
      ...(readOnly && { readOnly: (who) => readOnly(who, at) }),
      ...(onAnswer && { onAnswer: (answered) => onAnswer({ ...answered, ...at }) })
    }
  }

  /** One team server per team, made the first time it is asked for. */
  function instance(slug, name, fresh = false) {
    let made = teams.get(slug)
    if (!made) {
      made = Promise.resolve(open(slug, { fresh })).then((storage) => teamServer({ ...shared, ...hooks(slug, storage), pool: storage, teamName: name, furtherTeam: true }))
      made.catch(() => teams.delete(slug))
      teams.set(slug, made)
    }
    return made
  }

  const serverAdmin = {
    async describe() {
      return { teams: (await rows()).map((t) => ({ slug: t.slug, name: t.name, closed: !!t.closed, path: `t/${t.slug}` })), ...(await settings()), most: MOST }
    },
    async create(slug, name) {
      // Closed until its storage is checked: a request arriving meanwhile must not open it without that check.
      const added = await pool.query('insert into server_teams (slug, name, closed) values ($1, $2, true) on conflict (slug) do nothing', [slug, name])
      if (!added.rowCount) return false
      try {
        await instance(slug, name, true)
        await pool.query('update server_teams set closed = false where slug = $1', [slug])
      } catch (e) {
        await pool.query('delete from server_teams where slug = $1', [slug])
        // Postgres: the schema is there without the team, say after restoring an older backup.
        if (e.code === '42P06') return false
        throw e
      }
      return true
    },
    async overview() {
      const out = [{ slug: '', name: teamName, tickets: (await first.board()).tickets }]
      for (const t of await rows()) if (!t.closed) out.push({ slug: t.slug, name: t.name, tickets: (await (await instance(t.slug, t.name)).board()).tickets })
      return out
    },
    async enter(slug, adminHash) {
      const team = NAME.test(slug) ? await row(slug) : null
      return team && !team.closed ? (await instance(slug, team.name)).openWeb(adminHash) : null
    },
    async close(slug, closed) {
      return !!(await pool.query('update server_teams set closed = $2 where slug = $1', [slug, closed])).rowCount
    },
    async set(changes) {
      for (const [key, value] of changes) {
        if (value === null) await pool.query('delete from server_settings where key = $1', [key])
        else await pool.query('insert into server_settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, String(value)])
      }
    }
  }

  /** Closed teams too: a sign-in there would work again once the team is opened. */
  async function ownerRemoved() {
    // Every one is tried: one team's storage that does not answer leaves nothing open in the others.
    const failed = []
    for (const t of await rows()) {
      try {
        await (await instance(t.slug, t.name)).endOwner()
      } catch (e) {
        failed.push(t.name)
        onError(new Error(`ending the owner's sign-ins in ${t.slug}: ${e.message}`))
      }
    }
    if (failed.length) throw new HttpError(503, `the passkey opens nothing any more, but sign-ins it made in ${failed.join(', ')} could not be ended: try again`)
  }

  const first = teamServer({ ...shared, pool, publicUrl, oidc, oidcFetch, webhookUrl, webhookSecret, teamName, serverAdmin, ownerRemoved })

  const badHost = { status: 400, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify({ error: 'bad request: the Host header is not an address' }) }
  const noTeam = { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify({ error: 'no such team' }) }

  const down = { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify({ error: 'the database does not answer; try again' }) }

  return {
    first,

    async handle(req, { address, base } = {}) {
      // /t/<name>/..., and /.well-known/<what>/t/<name>, where an assistant's sign-in looks for a server under a path.
      const wellKnown = /^\/\.well-known\/([a-z-]+)\/t\/([^/?]+)(\/mcp)?(\?.*)?$/.exec(req.url)
      const under = wellKnown ?? /^\/t\/([^/?]+)([/?].*)?$/.exec(req.url)
      if (!under) return first.handle(req, { address, base })
      const slug = wellKnown ? wellKnown[2] : under[1]
      const url = wellKnown ? `/.well-known/${wellKnown[1]}${wellKnown[3] ?? ''}${wellKnown[4] ?? ''}` : (under[2] ?? '').replace(/^(?!\/)/, '/')
      let team
      let server
      try {
        team = NAME.test(slug) ? await row(slug) : null
        if (!team || team.closed) return noTeam
        server = await instance(slug, team.name)
      } catch (e) {
        // The list of teams, or this team's own storage, cannot be read: say so instead of dropping the connection.
        onError(e)
        return down
      }
      if (!publicUrl && !base && !URL.canParse(`http://${req.headers.host}`)) return badHost
      const origin = noSlash(publicUrl || base || `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`)
      const inner = { method: req.method, url, headers: req.headers, [Symbol.asyncIterator]: () => req[Symbol.asyncIterator]() }
      return server.handle(inner, { address, base: `${origin}/t/${slug}` })
    },

    /** The same clean-up as one team's, for every team, closed ones too: their history ages the same. */
    async cleanUp() {
      await first.cleanUp()
      for (const t of await rows()) {
        try {
          await (await instance(t.slug, t.name)).cleanUp()
        } catch (e) {
          onError(new Error(`clean-up of ${t.slug}: ${e.message}`))
        }
      }
    }
  }
}

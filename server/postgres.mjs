// The team server's storage on Postgres. core.mjs says what a storage is; d1.mjs is the other one.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'

/** What each DATABASE_SSL means to the driver. */
const SSL = { '': undefined, require: { rejectUnauthorized: false }, verify: { rejectUnauthorized: true } }

/** DATABASE_SSL, checked: a word this server does not know must not quietly mean an unencrypted connection. */
export function sslOf(value, ca) {
  const mode = String(value ?? '').trim()
  if (!Object.hasOwn(SSL, mode)) throw new Error(`DATABASE_SSL is "require" (encrypted), "verify" (encrypted, and the certificate checked) or empty (not encrypted), not "${mode}"`)
  return mode === 'verify' && ca ? { ...SSL.verify, ca } : SSL[mode]
}

// The database's own account of what is in this schema, as one hash. An older server, or a restored backup, changes it.
const SHAPE = `select md5(coalesce(string_agg(line, E'\\n' order by line), '')) as shape from (
  select concat_ws(' ', 'column', table_name, column_name, data_type, is_nullable, column_default) as line from information_schema.columns where table_schema = current_schema()
  union all select concat_ws(' ', 'constraint', c.conrelid::regclass, c.conname, pg_get_constraintdef(c.oid)) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = current_schema()
  union all select concat_ws(' ', 'index', indexname, indexdef) from pg_indexes where schemaname = current_schema()
  union all select concat_ws(' ', 'function', p.proname, p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = current_schema()
  union all select concat_ws(' ', 'trigger', pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = current_schema() and not t.tgisinternal
) x`
/** A deadlock with a server that is at work, or (one from before 0.18, which takes no lock) two making the same table at once. */
const AGAIN = new Set(['40P01', '23505', '42P07', '42710'])

/**
 * Brings the database to the current schema, one server at a time. The schema takes locks that running servers wait for, so
 * it is left alone when it is there already: the file is the one applied last, and nothing has changed the tables since.
 */
export async function applySchema(pool, { schema, fresh = false, sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'), wait = 200 } = {}) {
  const file = createHash('sha256').update(sql).digest('hex')
  for (let turn = 1; ; turn++) {
    const db = await pool.connect()
    try {
      await db.query('begin')
      await db.query(`select pg_advisory_xact_lock(hashtext('agentdeck:schema'))`)
      if (schema) {
        // A new team must not find tables already there, say from a backup: it would take over their members and sign-ins.
        await db.query(`create schema ${fresh ? '' : 'if not exists '}${schema}`)
        // A DATABASE_URL with its own `options`, or a pooler that drops them, would send every team to the first one's tables.
        const { rows } = await db.query('select current_schema() as name')
        if (rows[0].name !== schema) throw new Error(`this database connection ignores the search_path a team needs (got ${rows[0].name}): remove "options" from DATABASE_URL, or connect without the pooler`)
      }
      const shape = async () => (await db.query(SHAPE)).rows[0].shape
      const there = (await db.query(`select to_regclass('team_settings') is not null as there`)).rows[0].there
      const applied = there && (await db.query(`select value from team_settings where key = 'schema_applied'`)).rows[0]?.value
      if (!applied || applied !== `${file} ${await shape()}`) {
        await db.query(sql)
        await db.query(`insert into team_settings (key, value) values ('schema_applied', $1) on conflict (key) do update set value = excluded.value`, [`${file} ${await shape()}`])
      }
      await db.query('commit')
      return
    } catch (e) {
      await db.query('rollback').catch(() => {})
      if (!AGAIN.has(e.code) || turn >= 10) throw e
    } finally {
      db.release()
    }
    await new Promise((r) => setTimeout(r, wait * turn))
  }
}

/**
 * Connects, and brings the database to the current schema (safe to repeat).
 *
 * schema: keep everything in this schema instead (a further team on the same server, teams.mjs). fresh: it must be new.
 * ssl: unset = plain (Docker network, Cloud SQL socket); 'require' = encrypted (AWS RDS inside the VPC);
 * 'verify' = encrypted and the server certificate checked against the system CAs, or against `ca` (PEM) when given.
 */
export async function postgres({ url, max = 10, ssl = '', ca = '', schema, fresh = false }) {
  // A team's own schema and nothing else: without `public` in the path, its queries cannot reach another team's tables.
  const options = schema ? `-c search_path=${schema}` : undefined
  const pool = new pg.Pool({ connectionString: url, max, options, ssl: sslOf(ssl, ca) })
  // A lost connection (the database restarting, a network drop) is logged, and the pool opens a new one: without these
  // listeners Node treats it as an unhandled error and stops the server.
  const lost = (e) => console.error('database connection lost:', e.message)
  pool.on('error', lost)
  pool.on('connect', (client) => client.on('error', lost))
  try {
    await applySchema(pool, { schema, fresh })
  } catch (e) {
    await pool.end()
    throw e
  }

  return {
    query: (text, params) => pool.query(text, params),

    /** Closes the connections, once what is running on them is done. */
    end: () => pool.end(),

    /** Several statements in one transaction. With a lock, the next batch that asks for the same one waits for this one. */
    async batch(statements, { lock } = {}) {
      const db = await pool.connect()
      try {
        await db.query('begin')
        if (lock) await db.query('select pg_advisory_xact_lock(hashtext($1))', [lock])
        const results = []
        for (const [text, params] of statements) results.push(await db.query(text, params))
        await db.query('commit')
        return results
      } catch (e) {
        await db.query('rollback').catch(() => {})
        throw e
      } finally {
        db.release()
      }
    }
  }
}

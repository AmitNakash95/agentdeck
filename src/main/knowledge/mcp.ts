import { AGENT_TYPES, oneLine } from './note'
import type { Context, Vault } from './vault'

/**
 * A minimal MCP server (JSON-RPC, one message per line on stdin/stdout) with the vault's three tools. Agents start it
 * themselves, one process per session; it reads and writes the vault folder directly, so AgentDeck need not be running.
 * Validation, de-duplication and linking all happen in Vault.save, whatever the agent sent.
 */

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
export const SERVER_NAME = 'agentdeck-knowledge'

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })

export const TOOLS = [
  {
    name: 'knowledge_search',
    title: 'Search the knowledge vault',
    description:
      "Search the team's handbook of fixes, gotchas, decisions and ideas by words or meaning. Do this before debugging something odd, choosing between approaches, or setting up a project: the answer may already be written down. Returns titles and when each applies; read one with knowledge_get.",
    inputSchema: obj(
      {
        query: { type: 'string', maxLength: 500, description: 'An error message, a symptom, or a topic, in plain words.' },
        project: { type: 'string', description: 'Prefer notes about this project (host/owner/name). Defaults to the current project.' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 8 }
      },
      ['query']
    ),
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'knowledge_get',
    title: 'Read a note',
    description: 'The full text of one note, by the name knowledge_search returned.',
    inputSchema: obj({ name: { type: 'string', description: 'The note name, e.g. "Start the test database before pytest".' } }, ['name']),
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'knowledge_save',
    title: 'Write a note',
    description:
      'Write down something that cost real time to discover and will matter again: a fix, a trap, a decision and why, an idea worth keeping. ONE fact per note. Search first: if it exists the tool says so and does not add a copy. Never put secrets, tokens or personal data in a note; say where they live instead. ' +
      'Write it for the next engineer, like a runbook: start the body with **When:** (the symptom or situation), then **Do:** (what to do), **Why:** (the cause), **Check:** (how to see it worked). A fix: symptom, cause, fix, check. A gotcha: the trap, why, how to avoid it. A decision: what was chosen, what was rejected, why.',
    inputSchema: obj(
      {
        title: { type: 'string', maxLength: 140, description: 'The symptom or the rule in one line, as someone would search for it.' },
        body: { type: 'string', maxLength: 6000, description: 'Markdown. **When:** … **Do:** … **Why:** … **Check:** …' },
        type: { type: 'string', enum: [...AGENT_TYPES], default: 'lesson' },
        tags: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Topics, lowercase: postgres, ci, auth.' },
        related: { type: 'array', items: { type: 'string' }, description: 'Names of notes this builds on (related notes are also found automatically).' },
        supersedes: { type: 'string', description: 'The name of a note this one replaces.' },
        project: { type: 'string', description: 'Only to write about another project, or "general" for none. Defaults to the current project.' }
      },
      ['title', 'body']
    ),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
]

/** The team's lessons for this project already in the vault when the agent's server started. */
export interface Arrivals {
  known: Set<string>
  /** The day it started (YYYY-MM-DD): an older lesson copied in late is history, not news. */
  day: string
}

const teamLessons = (vault: Vault, project: string) => vault.notes().filter((n) => n.project === project && n.source.startsWith('agentdeck-lesson:'))

export const arrivalsFrom = (vault: Vault, project: string, now = new Date()): Arrivals => ({ known: new Set(teamLessons(vault, project).map((n) => n.id)), day: now.toISOString().slice(0, 10) })

/** A line for a search reply about lessons the team added since the session started, or ''. */
function arrived(vault: Vault, project: string, a?: Arrivals): string {
  if (!a) return ''
  const fresh = teamLessons(vault, project).filter((n) => !a.known.has(n.id) && n.created >= a.day)
  if (!fresh.length) return ''
  const names = fresh.slice(0, 5).map((n) => `"${oneLine(n.title)}"`).join(', ')
  return `\n\n${fresh.length === 1 ? '1 lesson was' : `${fresh.length} lessons were`} added by your team since this session started: ${names}. Read with knowledge_get.`
}

interface Rpc {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) })

/** The tool's answer for one call (never throws: a failure is a result the agent can read). */
export async function callTool(vault: Vault, ctx: Context, name: string, a: Record<string, unknown>, arrivals?: Arrivals): Promise<ReturnType<typeof text>> {
  try {
    if (name === 'knowledge_search') {
      const hits = await vault.search(String(a.query ?? ''), { project: a.project === undefined ? ctx.project : oneLine(a.project), limit: Number(a.limit) || 8 })
      const news = arrived(vault, ctx.project, arrivals)
      if (!hits.length) return text(`No notes match. If you work this out, save it with knowledge_save.${news}`)
      return text(hits.map((h, i) => `${i + 1}. [${h.type}] ${h.name}${h.project ? ` (${h.project})` : ''}${h.tags.length ? ` #${h.tags.join(' #')}` : ''}\n   ${h.summary}`).join('\n') + news)
    }
    if (name === 'knowledge_get') {
      const n = vault.find(String(a.name ?? ''))
      return n ? text(vault.text(n)) : text(`No note named "${oneLine(a.name)}". Use knowledge_search to find the name.`, true)
    }
    if (name === 'knowledge_save') {
      const r = await vault.save(
        { title: String(a.title ?? ''), body: String(a.body ?? ''), type: a.type === undefined ? undefined : String(a.type), tags: a.tags, related: a.related, supersedes: a.supersedes, project: a.project === undefined ? undefined : String(a.project) },
        ctx
      )
      return text(r.message, r.status === 'rejected')
    }
    return text(`Unknown tool ${name}`, true)
  } catch (e) {
    return text(`Could not complete: ${(e as Error).message}`, true)
  }
}

/** One JSON-RPC message in, the reply out (null for notifications). */
export async function handle(vault: Vault, ctx: Context, msg: Rpc, arrivals?: Arrivals): Promise<unknown | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result })
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } })
  if (msg.id === undefined || msg.id === null) return null
  switch (msg.method) {
    case 'initialize': {
      const want = String((msg.params as { protocolVersion?: string } | undefined)?.protocolVersion ?? '')
      return reply({
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: '1' },
        instructions: 'The knowledge vault: search it before debugging or deciding, and save what cost you time to discover (one fact per note, no secrets).'
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOLS })
    case 'tools/call': {
      const p = (msg.params ?? {}) as { name?: string; arguments?: Record<string, unknown> }
      if (!TOOLS.some((t) => t.name === p.name)) return fail(-32602, `Unknown tool: ${String(p.name)}`)
      return reply(await callTool(vault, ctx, p.name!, p.arguments ?? {}, arrivals))
    }
    default:
      return fail(-32601, `Method not found: ${String(msg.method)}`)
  }
}

/** Runs the server on stdio until stdin closes. */
export function serve(vault: Vault, ctx: Context, input: NodeJS.ReadableStream = process.stdin, write: (s: string) => void = (s) => void process.stdout.write(s)): Promise<void> {
  return new Promise((done) => {
    let buf = ''
    let chain = Promise.resolve()
    let arrivals: Arrivals | undefined
    try {
      arrivals = arrivalsFrom(vault, ctx.project)
    } catch {
      /* an unreadable vault: the tools still report their own errors */
    }
    input.setEncoding?.('utf8')
    input.on('data', (chunk: string | Buffer) => {
      buf += chunk.toString()
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (!line) continue
        chain = chain.then(async () => {
          let msg: Rpc
          try {
            msg = JSON.parse(line) as Rpc
          } catch {
            write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`)
            return
          }
          const out = await handle(vault, ctx, msg, arrivals).catch((e: Error) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: e.message } }))
          if (out) write(`${JSON.stringify(out)}\n`)
        })
      }
    })
    input.on('end', () => void chain.then(() => done()))
  })
}

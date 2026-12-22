import type { AgentId } from '../../shared/types'
import { approvedOnly, SUGGESTION_LIMITS } from '../../shared/review'
import type { Team } from './index'

/**
 * A minimal MCP server (JSON-RPC, one message per line on stdin/stdout) with two tools: save a lesson for the team
 * (a suggestion, until a person approves it in Overview → Review) and read what is already approved for a project.
 * Agents start it themselves, one process per session, backed by this session's own Team (Personal, self-hosted or
 * cloud, whichever the project uses) — the same dedup, rate limiting and approval `Team.suggestLesson` already does.
 */

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
export const SERVER_NAME = 'agentdeck-lessons'

/** Who a tool call is from: the project, the agent, and the session (used as the lesson's `session` when no `task` is given). */
export interface Context {
  repo: string
  agent: AgentId
  session: string
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })

export const TOOLS = [
  {
    name: 'team_lessons',
    title: 'Lessons for a project',
    description: "The team's approved lessons for a project: gotchas, setup steps, conventions. Read them before starting work.",
    inputSchema: obj({ repo: { type: 'string', description: 'The project: its git remote URL or host/owner/name, e.g. github.com/acme/shop.' } }, ['repo']),
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'save_lesson',
    title: 'Save a lesson',
    description:
      'Suggest one short, durable lesson about a project for the team. For things that cost time to discover, not progress notes. A person reviews it first (Overview → Review): it reaches future sessions only once approved, so do not rely on it in this session. At most ' +
      `${SUGGESTION_LIMITS.perSession} per session and ${SUGGESTION_LIMITS.perDay} a day.`,
    inputSchema: obj(
      {
        repo: { type: 'string', description: 'The project: its git remote URL or host/owner/name, e.g. github.com/acme/shop.' },
        text: { type: 'string', maxLength: 4000, description: 'The lesson, one or two sentences.' },
        task: { type: 'string', maxLength: 500, description: 'What you were working on, for context.' }
      },
      ['repo', 'text']
    ),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
]

interface Rpc {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) })

/** The tool's answer for one call (never throws: a failure is a result the agent can read). */
export async function callTool(team: Team, ctx: Context, name: string, a: Record<string, unknown>): Promise<ReturnType<typeof text>> {
  try {
    if (name === 'team_lessons') {
      const repo = String(a.repo ?? '').trim()
      if (!repo) return text('"repo" is required.', true)
      const lessons = approvedOnly(await team.learnings(repo))
      if (!lessons.length) return text(`No lessons saved for ${repo} yet. If you work something out, save it with save_lesson.`)
      return text(
        `Lessons for ${repo} (${lessons.length}):\n\n` +
          lessons.map((l) => `- ${l.createdAt.slice(0, 10)} ${l.author}${l.session ? ` (${l.session})` : ''}: ${l.text}`).join('\n')
      )
    }
    if (name === 'save_lesson') {
      const repo = String(a.repo ?? '').trim()
      const body = String(a.text ?? '').trim()
      if (!repo) return text('"repo" is required.', true)
      if (!body) return text('"text" is required.', true)
      const task = a.task === undefined ? '' : String(a.task).trim()
      const r = await team.suggestLesson({ repo, text: body.slice(0, 4000), agent: ctx.agent, session: task || ctx.session })
      if ('skipped' in r) {
        if (r.skipped === 'rejected') return text('Not saved: a person already rejected this lesson. Do not suggest it again.')
        if (r.skipped === 'duplicate') return text('Not saved: this lesson is already saved or waiting for review.')
        return text(`Not saved: you reached the limit of suggestions (${SUGGESTION_LIMITS.perSession} per session, ${SUGGESTION_LIMITS.perDay} a day). Keep working; suggest it later if it still matters.`)
      }
      return text(`Saved as a suggestion. A person reviews it first (Overview → Review); sessions on ${repo} read it once approved.`)
    }
    return text(`Unknown tool ${name}`, true)
  } catch (e) {
    return text(`Could not complete: ${(e as Error).message}`, true)
  }
}

/** One JSON-RPC message in, the reply out (null for notifications). */
export async function handle(team: Team, ctx: Context, msg: Rpc): Promise<unknown | null> {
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
        instructions:
          "Save anything that cost you time to discover with save_lesson; a person reviews it first (Overview → Review) and it reaches future sessions once approved. team_lessons reads what's already approved for a project."
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOLS })
    case 'tools/call': {
      const p = (msg.params ?? {}) as { name?: string; arguments?: Record<string, unknown> }
      if (!TOOLS.some((t) => t.name === p.name)) return fail(-32602, `Unknown tool: ${String(p.name)}`)
      return reply(await callTool(team, ctx, p.name!, p.arguments ?? {}))
    }
    default:
      return fail(-32601, `Method not found: ${String(msg.method)}`)
  }
}

/** Runs the server on stdio until stdin closes. */
export function serve(team: Team, ctx: Context, input: NodeJS.ReadableStream = process.stdin, write: (s: string) => void = (s) => void process.stdout.write(s)): Promise<void> {
  return new Promise((done) => {
    let buf = ''
    let chain = Promise.resolve()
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
          const out = await handle(team, ctx, msg).catch((e: Error) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: e.message } }))
          if (out) write(`${JSON.stringify(out)}\n`)
        })
      }
    })
    input.on('end', () => void chain.then(() => done()))
  })
}

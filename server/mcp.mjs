// MCP endpoint (Streamable HTTP, JSON responses) so agents anywhere can use the team's memory: a cloud Claude Code
// session, a CI job, Codex on another machine. Same tokens as the app: an invite's member token or the admin token.
//
//   claude mcp add --transport http agentdeck https://<server>/mcp --header "Authorization: Bearer <token>"
//
// Tools: team_lessons, save_lesson, who_is_working, announce_work, finish_work.

import { createHash } from 'node:crypto'

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const PRESENCE_TTL_MS = 60_000

/** Same repo keys as the app: host/owner/name, lowercase, from any git remote URL. */
export function normalizeRepo(input) {
  let u = String(input ?? '').trim().replace(/\.git\/?$/, '')
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(u)
  if (scp) u = `${scp[1]}/${scp[2]}`
  else u = u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/:\d+(?=\/)/, '')
  return u.replace(/\/+$/, '').toLowerCase()
}

const repoArg = {
  type: 'string',
  description: 'The repository: its git remote URL (`git remote get-url origin`) or host/owner/name, e.g. github.com/acme/shop.'
}

const TOOLS = [
  {
    name: 'team_lessons',
    title: 'Team lessons for a repo',
    description:
      "Lessons the team's agents and people saved for this repository: gotchas, setup steps, conventions. Read them before starting work.",
    inputSchema: { type: 'object', properties: { repo: repoArg }, required: ['repo'] },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'save_lesson',
    title: 'Save a lesson for the team',
    description:
      'Save one short, durable lesson about this repository for every future session of the team (yours and others). Use for things that cost time to discover, not for progress notes.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: repoArg,
        text: { type: 'string', maxLength: 4000, description: 'The lesson, one or two sentences.' },
        task: { type: 'string', description: 'What you were working on, for context.' }
      },
      required: ['repo', 'text']
    }
  },
  {
    name: 'who_is_working',
    title: 'Who is working on this repo',
    description: 'Sessions running right now on this repository, by people and agents in the team. Check before starting, to avoid duplicate work.',
    inputSchema: { type: 'object', properties: { repo: repoArg }, required: ['repo'] },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'announce_work',
    title: 'Tell the team what you are working on',
    description:
      'Show your task in teammates\' AgentDeck sidebars for this repository. It stays listed for ttl_minutes (default 30); call again to extend, and finish_work when done.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: repoArg,
        title: { type: 'string', description: 'The task, e.g. "Fix checkout rounding bug".' },
        branch: { type: 'string' },
        status: { type: 'string', enum: ['running', 'waiting'], default: 'running' },
        ttl_minutes: { type: 'integer', minimum: 1, maximum: 240, default: 30 }
      },
      required: ['repo', 'title']
    }
  },
  {
    name: 'finish_work',
    title: 'Finish announced work',
    description: 'Remove a task you announced with announce_work.',
    inputSchema: { type: 'object', properties: { repo: repoArg, title: { type: 'string' } }, required: ['repo', 'title'] },
    annotations: { idempotentHint: true }
  }
]

class ToolError extends Error {}

const text = (s) => ({ content: [{ type: 'text', text: s }] })
const need = (v, name, max = 500) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new ToolError(`"${name}" must be a non-empty string up to ${max} characters`)
  return v.trim()
}

/** Handles one HTTP request to /mcp. Returns [status, body | undefined]. */
export function mcp({ pool, teamName, version }) {
  // One stable presence id per person, repo and task, so announcing again updates instead of duplicating.
  const presenceId = (who, repo, title) => 'mcp-' + createHash('sha256').update(`${who.name}\n${repo}\n${title}`).digest('hex').slice(0, 24)

  const tools = {
    async team_lessons({ repo }) {
      const key = normalizeRepo(need(repo, 'repo'))
      const { rows } = await pool.query('select * from learnings where repo = $1 order by created_at limit 2000', [key])
      if (!rows.length) return text(`No lessons saved for ${key} yet.`)
      return text(
        `Lessons for ${key} (${rows.length}):\n\n` +
          rows.map((r) => `- ${r.created_at.toISOString().slice(0, 10)} ${r.author} (${r.session}): ${r.text}`).join('\n')
      )
    },
    async save_lesson({ repo, text: lesson, task }, who, client) {
      const key = normalizeRepo(need(repo, 'repo'))
      await pool.query(
        `insert into learnings (id, repo, text, author, session, agent, created_at) values (gen_random_uuid(), $1, $2, $3, $4, 'mcp', now())`,
        [key, need(lesson, 'text', 4000), who.name, `${task ? need(task, 'task') : 'remote agent'} via ${client}`]
      )
      return text(`Saved. Every new session on ${key} in ${teamName} will see it.`)
    },
    async who_is_working({ repo }) {
      const key = normalizeRepo(need(repo, 'repo'))
      const since = new Date(Date.now() - PRESENCE_TTL_MS)
      const { rows } = await pool.query(
        'select * from presence where repo = $1 and updated_at >= $2 order by updated_at desc limit 200',
        [key, since]
      )
      if (!rows.length) return text(`Nobody in ${teamName} is working on ${key} right now.`)
      return text(rows.map((r) => `- ${r.title} — ${r.user_name} on ${r.machine} (${r.status}, branch ${r.branch || 'n/a'})`).join('\n'))
    },
    async announce_work({ repo, title, branch, status = 'running', ttl_minutes = 30 }, who, client) {
      const key = normalizeRepo(need(repo, 'repo'))
      const t = need(title, 'title')
      if (!['running', 'waiting'].includes(status)) throw new ToolError('"status" must be running or waiting')
      const ttl = Math.min(240, Math.max(1, Number(ttl_minutes) || 30))
      // Listed while updated_at is within the app's 60 s window, so a remote task is stamped ahead by its TTL.
      await pool.query(
        `insert into presence (id, repo, user_name, machine, title, branch, agent, status, updated_at)
         values ($1, $2, $3, $4, $5, $6, 'mcp', $7, now() + make_interval(mins => $8) - interval '60 seconds')
         on conflict (id) do update set status = $7, branch = $6, updated_at = excluded.updated_at`,
        [presenceId(who, key, t), key, who.name, `remote · ${client}`, t, branch ? need(branch, 'branch') : '', status, ttl]
      )
      return text(`Announced "${t}" on ${key} for ${ttl} minutes.`)
    },
    async finish_work({ repo, title }, who) {
      const key = normalizeRepo(need(repo, 'repo'))
      await pool.query('delete from presence where id = $1', [presenceId(who, key, need(title, 'title'))])
      return text('Done. Removed from the team view.')
    }
  }

  async function handle(msg, who, state) {
    const { id, method, params = {} } = msg ?? {}
    const reply = (result) => ({ jsonrpc: '2.0', id, result })
    const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
    if (msg?.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request')
    if (id === undefined) return undefined // notification (e.g. notifications/initialized): nothing to send
    switch (method) {
      case 'initialize': {
        state.client = String(params.clientInfo?.name ?? 'MCP client').slice(0, 80)
        const asked = params.protocolVersion
        return reply({
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'agentdeck', title: `AgentDeck · ${teamName}`, version },
          instructions:
            `Team memory for ${teamName}. At the start of work on a repository, call team_lessons and who_is_working. ` +
            'When you learn something that would save a teammate time, call save_lesson. Announce longer tasks with announce_work.'
        })
      }
      case 'ping':
        return reply({})
      case 'tools/list':
        return reply({ tools: TOOLS })
      case 'tools/call': {
        const tool = tools[params.name]
        if (!tool) return fail(-32602, `Unknown tool: ${params.name}`)
        try {
          return reply(await tool(params.arguments ?? {}, who, state.client ?? 'MCP client'))
        } catch (e) {
          if (e instanceof ToolError) return reply({ ...text(e.message), isError: true })
          throw e
        }
      }
      default:
        return fail(-32601, `Method not found: ${method}`)
    }
  }

  return async function handleRequest(body, who, headers) {
    const state = { client: headers['user-agent']?.split(' ')[0] }
    const batch = Array.isArray(body)
    const out = (await Promise.all((batch ? body : [body]).map((m) => handle(m, who, state)))).filter(Boolean)
    if (!out.length) return [202, undefined]
    return [200, batch ? out : out[0]]
  }
}

#!/usr/bin/env node
// Tells your team server what an agent running outside AgentDeck is doing: a hook script for Claude Code and Codex.
// Set AGENTDECK_URL and AGENTDECK_TOKEN and register it as a hook (docs/events.md). It sends the repository, branch,
// agent, state and ticket id (only for sessions you named a ticket for, with AGENTDECK_ONLY_PICKED=1), never your prompts, the agent's replies or your code. It never blocks the agent: whatever
// goes wrong, it exits quietly.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const STATES = { SessionStart: 'waiting', UserPromptSubmit: 'running', PostToolUse: 'running', PermissionRequest: 'waiting', Stop: 'waiting' }
/** Minutes a session stays listed after its last event: longer while it waits, when no events come. */
const TTL = { running: 60, waiting: 240 }
/** An unchanged state is sent again only after this long: tool events are frequent. */
const REPEAT_MS = 5 * 60_000

export function repoKey(remote) {
  let u = String(remote ?? '').trim().replace(/\.git\/?$/, '')
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(u)
  if (scp) u = `${scp[1]}/${scp[2]}`
  else u = u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/:\d+(?=\/)/, '')
  return u.replace(/\/+$/, '').toLowerCase()
}

/** AGENTDECK_TICKET, else a Linear id that starts a part of the branch name (dana/eng-12-fix-login). */
export function ticketOf(branch, env) {
  if (env.AGENTDECK_TICKET) return env.AGENTDECK_TICKET
  return /(?:^|\/)([a-z]{2,10}-\d+)(?=-|$)/i.exec(branch)?.[1].toUpperCase()
}

const git = (cwd, ...args) => {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim()
  } catch {
    return ''
  }
}

/** Handles one hook event. Returns a line for the agent's context, or nothing. */
export async function report(input, env, { agent = 'claude', request = fetch, gitOf = git, dir = tmpdir() } = {}) {
  // Sessions AgentDeck started report themselves.
  if (env.AGENTDECK_SESSION || !env.AGENTDECK_URL || !env.AGENTDECK_TOKEN || !input?.session_id) return
  // AGENTDECK_ONLY_PICKED: say nothing about a session unless its person named its ticket.
  if (env.AGENTDECK_ONLY_PICKED && !env.AGENTDECK_TICKET) return
  const event = input.hook_event_name
  // The id says how the ticket was chosen, so a reader of the feed can leave out guesses from a branch name.
  const prefix = env.AGENTDECK_TICKET ? 'picked' : 'hook'
  const id = `${prefix}-${String(input.session_id).replace(/[^\w-]/g, '')}`.slice(0, 64)
  const file = join(dir, `agentdeck-${id}.json`)
  const api = (path, method, body) =>
    request(`${env.AGENTDECK_URL.replace(/\/+$/, '')}${path}`, {
      method,
      headers: { authorization: `Bearer ${env.AGENTDECK_TOKEN}`, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(2000)
    })

  if (event === 'SessionEnd') {
    rmSync(file, { force: true })
    await api('/v1/presence', 'DELETE', [id])
    return
  }
  const status = STATES[event]
  const cwd = input.cwd
  const repo = status && cwd && repoKey(gitOf(cwd, 'remote', 'get-url', 'origin'))
  if (!repo) return
  const branch = gitOf(cwd, 'branch', '--show-current')
  const ticket = ticketOf(branch, env)
  const seen = `${status} ${branch}`
  try {
    const last = JSON.parse(readFileSync(file, 'utf8'))
    if (last.seen === seen && Date.now() - last.at < REPEAT_MS) return
  } catch {
    /* first event of this session */
  }
  const row = {
    id,
    repo,
    user: env.AGENTDECK_USER || userInfo().username,
    machine: hostname(),
    title: `${agent === 'codex' ? 'Codex' : 'Claude Code'} session`,
    branch: branch || 'HEAD',
    agent,
    status,
    ttlMinutes: TTL[status],
    ...(ticket && { tickets: [ticket] })
  }
  const res = await api('/v1/presence', 'PUT', [row])
  if (!res.ok) return
  writeFileSync(file, JSON.stringify({ seen, at: Date.now() }), { mode: 0o600 })
  if (event !== 'SessionStart' || !ticket) return
  const claims = await api('/v1/claims', 'GET')
  const holder = claims.ok && (await claims.json()).find((c) => c.ticket === ticket && !c.mine)
  if (holder) return `AgentDeck: ${String(holder.user).replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 80)} already has ${ticket}. Tell your user before doing the work.`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const line = await report(JSON.parse(readFileSync(0, 'utf8')), process.env, { agent: process.argv[2] === 'codex' ? 'codex' : 'claude' })
    if (line) console.log(line)
  } catch {
    /* never in the agent's way */
  }
}

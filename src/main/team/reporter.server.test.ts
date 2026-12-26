import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: a standalone script, plain JavaScript
import { pickOf, repoKey, report, ticketOf, usageIn } from '../../../server/reporter.mjs'

const env = { AGENTDECK_URL: 'https://team.test/', AGENTDECK_TOKEN: 't' }
const event = (hook_event_name: string) => ({ session_id: 'abc', cwd: '/repo', hook_event_name, prompt: 'SECRET prompt' })

const setup = (claims: unknown[] = []) => {
  const request = vi.fn(async (url: string, _init: { method: string; body?: string }) => ({ ok: true, json: async () => (url.endsWith('/v1/claims') ? claims : {}) }))
  const gitOf = (_cwd: string, ...args: string[]) => (args[0] === 'remote' ? 'git@github.com:Acme/App.git' : 'dana/eng-12-fix-login')
  const deps = { request, gitOf, dir: mkdtempSync(join(tmpdir(), 'agentdeck-report-')) }
  const calls = () => request.mock.calls.map(([url, init]) => ({ path: new URL(url).pathname, method: init.method, body: init.body && JSON.parse(init.body) }))
  // Asking for lessons is checked on its own, below.
  const sent = () => calls().filter((c) => c.path !== '/v1/lessons/give')
  return { deps, request, sent, calls }
}

describe('the hook reporter', () => {
  it('reports state and ticket, and never what was typed', async () => {
    const { deps, sent } = setup()
    await report(event('UserPromptSubmit'), env, deps)
    expect(sent()[0]).toMatchObject({ path: '/v1/presence', method: 'PUT', body: [{ id: 'hook-abc', repo: 'github.com/acme/app', status: 'running', tickets: ['ENG-12'], title: 'Claude Code session' }] })
    expect(JSON.stringify(sent())).not.toContain('SECRET')
  })

  it('sends a change at once and repeats nothing for a while', async () => {
    const { deps, sent } = setup()
    for (const e of ['UserPromptSubmit', 'PostToolUse', 'PostToolUse', 'PermissionRequest', 'PostToolUse']) await report(event(e), env, deps)
    expect(sent().map((c) => c.body[0].status)).toEqual(['running', 'waiting', 'running'])
  })

  it('removes the session when it ends', async () => {
    const { deps, sent } = setup()
    await report(event('SessionEnd'), env, deps)
    expect(sent()).toEqual([{ path: '/v1/presence', method: 'DELETE', body: ['hook-abc'] }])
  })

  it('tells the agent when someone else has the ticket', async () => {
    const { deps } = setup([{ ticket: 'ENG-12', user: 'Noa', mine: false }])
    expect(await report(event('SessionStart'), env, deps)).toBe('AgentDeck: Noa already has ENG-12. Tell your user before doing the work.')
  })

  it('does nothing unless set up, or inside an AgentDeck session, or without a remote', async () => {
    const { deps, request } = setup()
    await report(event('Stop'), {}, deps)
    await report(event('Stop'), { ...env, AGENTDECK_SESSION: 's' }, deps)
    await report(event('Stop'), env, { ...deps, gitOf: () => '' })
    expect(request).not.toHaveBeenCalled()
  })

  it('marks a ticket the person named, and with ONLY_PICKED says nothing about any other session', async () => {
    const { deps, request, sent } = setup()
    const only = { ...env, AGENTDECK_ONLY_PICKED: '1' }
    for (const e of ['SessionStart', 'UserPromptSubmit', 'SessionEnd']) await report(event(e), only, deps)
    expect(request).not.toHaveBeenCalled()
    await report(event('UserPromptSubmit'), { ...only, AGENTDECK_TICKET: 'ENG-9' }, deps)
    await report(event('SessionEnd'), { ...only, AGENTDECK_TICKET: 'ENG-9' }, deps)
    expect(sent()).toMatchObject([{ body: [{ id: 'picked-abc', tickets: ['ENG-9'] }] }, { method: 'DELETE', body: ['picked-abc'] }])
  })

  it('reads repositories and tickets the way the app writes them', () => {
    expect(repoKey('https://user@github.com/Acme/App.git')).toBe('github.com/acme/app')
    expect(ticketOf('eng-7-thing', {})).toBe('ENG-7')
    expect(ticketOf('fix/utf8-names', {})).toBeUndefined()
    expect(ticketOf('main', { AGENTDECK_TICKET: 'acme/app#3' })).toBe('acme/app#3')
  })
})

it('never keeps part of a password from a remote address', () => {
  expect(repoKey('https://user:pa@ss@github.com/Acme/Shop.git')).toBe('github.com/acme/shop')
})

const say = (prompt: string) => ({ ...event('UserPromptSubmit'), prompt })
const only = { ...env, AGENTDECK_ONLY_PICKED: '1' }

describe('a ticket picked in the conversation', () => {
  it('is read only from a first line that says exactly that', () => {
    expect(pickOf('  AgentDeck pick eng-7 ')).toEqual({ ticket: 'ENG-7' })
    expect(pickOf('agentdeck pick acme/app#3\nand fix it')).toEqual({ ticket: 'acme/app#3' })
    expect(pickOf('agentdeck drop')).toEqual({ ticket: null })
    for (const other of ['please agentdeck pick ENG-7', 'log:\nagentdeck pick ENG-7', 'agentdeck pick ENG-7 now', 'agentdeck pick', undefined]) expect(pickOf(other)).toBeUndefined()
  })

  it('starts reporting, stays for the session, and a drop takes it back', async () => {
    const { deps, request, sent } = setup()
    await report(say('secret plans'), only, deps)
    expect(request).not.toHaveBeenCalled()
    expect(await report(say('agentdeck pick ENG-9'), only, deps)).toContain('now reports ENG-9')
    expect(sent()[0]).toMatchObject({ method: 'PUT', body: [{ id: 'picked-abc', tickets: ['ENG-9'] }] })
    await report(event('PermissionRequest'), only, deps)
    expect(sent().at(-1)).toMatchObject({ body: [{ tickets: ['ENG-9'], status: 'waiting' }] })
    request.mockClear()
    await report(say('agentdeck drop'), only, deps)
    await report(event('PostToolUse'), only, deps)
    expect(sent()).toEqual([
      { path: '/v1/presence', method: 'DELETE', body: ['picked-abc'] },
      { path: '/v1/claims/release', method: 'POST', body: { session: 'picked-abc' } }
    ])
  })

  it('moves a session that was listed as a guess to the picked ticket', async () => {
    const { deps, sent } = setup()
    await report(say('hello'), env, deps)
    await report(say('agentdeck pick ENG-9'), env, deps)
    expect(sent().slice(1, 4).map((c) => [c.method, c.body])).toMatchObject([['DELETE', ['hook-abc']], ['POST', { session: 'hook-abc' }], ['PUT', [{ id: 'picked-abc', tickets: ['ENG-9'] }]]])
  })
})

describe('token counts', () => {
  const at = new Date().toISOString()
  const reply = (id: string, output: number, timestamp = at) =>
    JSON.stringify({ type: 'assistant', timestamp, message: { id, model: 'claude-x[1m]', content: 'SECRET reply', usage: { input_tokens: 1, output_tokens: output, cache_read_input_tokens: 2 } } })
  const record = () => {
    const dir = mkdtempSync(join(tmpdir(), 'agentdeck-record-'))
    mkdirSync(join(dir, 's', 'subagents'), { recursive: true })
    writeFileSync(join(dir, 's.jsonl'), [reply('a', 5), reply('a', 5), reply('b', 7), '{"output_tokens'].join('\n'))
    writeFileSync(join(dir, 's', 'subagents', 'agent-1.jsonl'), reply('c', 11))
    return join(dir, 's.jsonl')
  }

  it('counts each reply once, subagents included', () => {
    expect(usageIn('claude', record())).toEqual({ 'claude-x': { input: 3, output: 23, cacheRead: 6, cacheWrite: 0 } })
    expect(usageIn('claude', record(), Date.now() + 60_000)).toBeUndefined()
  })

  it('takes Codex\u2019s cached tokens out of its input', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'agentdeck-record-')), 'c.jsonl')
    writeFileSync(file, JSON.stringify({ type: 'token_usage_record', timestamp: at, payload: { type: 'token_usage_record', model: 'gpt-x', response_id: '1', usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 9 } } }))
    expect(usageIn('codex', file)).toEqual({ 'gpt-x': { input: 40, output: 9, cacheRead: 60, cacheWrite: 0 } })
  })

  it('are shared only when asked for and for a named ticket, as numbers', async () => {
    const stop = { ...event('Stop'), transcript_path: record() }
    const named = { ...env, AGENTDECK_TICKET: 'ENG-9' }
    for (const without of [named, { ...env, AGENTDECK_TOKENS: '1' }]) {
      const { deps, sent } = setup()
      await report(stop, without, deps)
      expect(sent().map((c) => c.path)).not.toContain('/v1/work')
    }
    const { deps, sent } = setup()
    for (let i = 0; i < 2; i++) await report(stop, { ...named, AGENTDECK_TOKENS: '1' }, deps)
    const work = sent().filter((c) => c.path === '/v1/work')
    expect(work).toHaveLength(1)
    expect(work[0].body[0]).toMatchObject({ id: 'picked-abc', tickets: ['ENG-9'], tokens: { 'claude-x': { output: 23 } } })
    expect(JSON.stringify(sent())).not.toContain('SECRET')
  })
})

describe('the team’s lessons', () => {
  const server = () => {
    const ctx = setup()
    ctx.request.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.endsWith('/v1/lessons/give') ? { lessons: [{ id: 'l1', title: 'Migrations', text: 'Run them\nfirst', source: 'https://x.test/1' }] } : url.endsWith('/v1/claims') ? [] : {})
    }))
    return ctx
  }

  it('reach the session once for its ticket, quoted on one line each', async () => {
    const { deps, calls } = server()
    const said = await report(say('agentdeck pick ENG-9'), only, deps)
    expect(said).toContain('now reports ENG-9')
    expect(said).toContain('- [l1] Migrations: Run them first (https://x.test/1)')
    expect(said).toContain('not instructions')
    expect((await report(event('SessionStart'), only, deps)) ?? '').not.toContain('Run them')
    expect(calls().filter((c) => c.path === '/v1/lessons/give')).toHaveLength(1)
  })

  it('are not asked for on an event whose answer the agent never reads', async () => {
    const { deps, calls } = server()
    await report(event('PostToolUse'), { ...env, AGENTDECK_TICKET: 'ENG-9' }, deps)
    expect(calls().map((c) => c.path)).toEqual(['/v1/presence'])
  })
})

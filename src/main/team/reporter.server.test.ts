import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: a standalone script, plain JavaScript
import { repoKey, report, ticketOf } from '../../../server/reporter.mjs'

const env = { AGENTDECK_URL: 'https://team.test/', AGENTDECK_TOKEN: 't' }
const event = (hook_event_name: string) => ({ session_id: 'abc', cwd: '/repo', hook_event_name, prompt: 'SECRET prompt' })

const setup = (claims: unknown[] = []) => {
  const request = vi.fn(async (url: string, _init: { method: string; body?: string }) => ({ ok: true, json: async () => (url.endsWith('/v1/claims') ? claims : {}) }))
  const gitOf = (_cwd: string, ...args: string[]) => (args[0] === 'remote' ? 'git@github.com:Acme/App.git' : 'dana/eng-12-fix-login')
  const deps = { request, gitOf, dir: mkdtempSync(join(tmpdir(), 'agentdeck-report-')) }
  const sent = () => request.mock.calls.map(([url, init]) => ({ path: new URL(url).pathname, method: init.method, body: init.body && JSON.parse(init.body) }))
  return { deps, request, sent }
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

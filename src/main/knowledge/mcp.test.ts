import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { arrivalsFrom, callTool, handle, serve, TOOLS } from './mcp'
import { Vault, type Context } from './vault'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'mcp-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const ctx: Context = { project: 'github.com/acme/shop', author: 'Amit', agent: 'claude', session: 's', origin: 'agent' }
const call = async (v: Vault, name: string, args: Record<string, unknown>) => {
  const r = (await handle(v, ctx, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: r.result.content[0].text, error: !!r.result.isError }
}

describe('MCP server', () => {
  it('speaks the protocol: initialize, list, ping, errors, silence for notifications', async () => {
    const v = new Vault(dir)
    const init = (await handle(v, ctx, { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })) as { result: { protocolVersion: string; capabilities: unknown } }
    expect(init.result.protocolVersion).toBe('2024-11-05')
    expect(init.result.capabilities).toEqual({ tools: {} })
    expect(((await handle(v, ctx, { id: 2, method: 'initialize', params: { protocolVersion: '1999' } })) as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-06-18')
    expect(((await handle(v, ctx, { id: 3, method: 'tools/list' })) as { result: { tools: unknown[] } }).result.tools).toBe(TOOLS)
    expect(await handle(v, ctx, { id: 4, method: 'ping' })).toMatchObject({ result: {} })
    expect(await handle(v, ctx, { method: 'notifications/initialized' })).toBeNull()
    expect(await handle(v, ctx, { id: 5, method: 'nope' })).toMatchObject({ error: { code: -32601 } })
    expect(await handle(v, ctx, { id: 6, method: 'tools/call', params: { name: 'rm' } })).toMatchObject({ error: { code: -32602 } })
  })

  it('saves, finds and reads a note; a repeat is not a copy; a secret is refused', async () => {
    const v = new Vault(dir)
    const saved = await call(v, 'knowledge_save', { title: 'Retry the flaky login test', body: '**When:** login test fails once in ten runs.\n**Do:** it needs a seeded user, run `make seed` first.', type: 'fix', tags: ['testing'] })
    expect(saved).toMatchObject({ error: false })
    expect(saved.text).toContain('Saved as [[Retry the flaky login test]]')
    expect((await call(v, 'knowledge_save', { title: 'Retry the flaky login test', body: 'x' })).text).toContain('seen again')
    const found = await call(v, 'knowledge_search', { query: 'login test flaky' })
    expect(found.text).toContain('1. [fix] Retry the flaky login test (github.com/acme/shop) #testing')
    expect((await call(v, 'knowledge_get', { name: 'retry the flaky login test' })).text).toContain('make seed')
    expect(await call(v, 'knowledge_get', { name: 'nothing' })).toMatchObject({ error: true })
    expect((await call(v, 'knowledge_search', { query: 'zzzqqq' })).text).toContain('No notes match')
    expect(await call(v, 'knowledge_save', { title: 'Leak', body: 'ghp_' + 'a'.repeat(36) })).toMatchObject({ error: true })
  })

  it('reports a vault that is gone instead of crashing', async () => {
    const r = await call(new Vault(join(dir, 'gone')), 'knowledge_save', { title: 'T', body: 'Some body text.' })
    expect(r).toMatchObject({ error: true })
    expect((await call(new Vault(join(dir, 'gone')), 'knowledge_search', { query: 'x' })).error).toBe(false)
  })

  it('serves lines on a stream, in order, and survives garbage', async () => {
    const input = new PassThrough()
    const out: string[] = []
    const done = serve(new Vault(dir), ctx, input, (s) => out.push(s))
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\nnot json\n\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n')
    input.end()
    await done
    const msgs = out.map((l) => JSON.parse(l))
    expect(msgs).toHaveLength(3)
    expect(msgs[0].id).toBe(1)
    expect(msgs[1].error.code).toBe(-32700)
    expect(msgs[2].id).toBe(2)
  })
})

describe('lessons that arrive mid-session', () => {
  const lesson = (v: Vault, id: string, title: string, created: string) =>
    v.save({ title, body: `${title}. Do it.` }, { ...ctx, origin: 'import', source: `agentdeck-lesson:${id}`, created })

  it('are named under the search results; older history and your own notes are not', async () => {
    const v = new Vault(dir)
    await lesson(v, 'a', 'Seed the database first', '2026-01-01')
    const arrivals = arrivalsFrom(v, ctx.project, new Date('2026-12-22T08:00:00Z'))
    const search = async () => (await callTool(v, ctx, 'knowledge_search', { query: 'database' }, arrivals)).content[0].text
    expect(await search()).not.toContain('since this session started')
    await lesson(v, 'b', 'Old one copied in late', '2026-02-02')
    await callTool(v, ctx, 'knowledge_save', { title: 'My own gotcha', body: 'mine' }, arrivals)
    expect(await search()).not.toContain('since this session started')
    await lesson(v, 'c', 'Restart the queue after migrating', '2026-12-22')
    expect(await search()).toContain('1 lesson was added by your team since this session started: "Restart the queue after migrating"')
    await lesson(v, 'd', 'Pin the node version', '2026-12-23')
    expect((await callTool(v, ctx, 'knowledge_search', { query: 'zzzqqq' }, arrivals)).content[0].text).toContain('2 lessons were added')
  })
})

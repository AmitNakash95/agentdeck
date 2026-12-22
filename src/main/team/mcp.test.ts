import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { approvedOnly } from '../../shared/review'
import { callTool, handle, serve, TOOLS, type Context } from './mcp'
import { Team } from './index'

let home: string
beforeEach(() => (home = mkdtempSync(join(tmpdir(), 'lessons-mcp-'))))
afterEach(() => rmSync(home, { recursive: true, force: true }))

const REPO = 'github.com/acme/shop'
const ctx: Context = { repo: REPO, agent: 'claude', session: 'fix checkout' }
const call = async (team: Team, name: string, args: Record<string, unknown>) => {
  const r = (await handle(team, ctx, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: r.result.content[0].text, error: !!r.result.isError }
}

describe('MCP server', () => {
  it('speaks the protocol: initialize, list, ping, errors, silence for notifications', async () => {
    const team = new Team(home)
    const init = (await handle(team, ctx, { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })) as { result: { protocolVersion: string; capabilities: unknown } }
    expect(init.result.protocolVersion).toBe('2024-11-05')
    expect(init.result.capabilities).toEqual({ tools: {} })
    expect(((await handle(team, ctx, { id: 2, method: 'initialize', params: { protocolVersion: '1999' } })) as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-06-18')
    expect(((await handle(team, ctx, { id: 3, method: 'tools/list' })) as { result: { tools: unknown[] } }).result.tools).toBe(TOOLS)
    expect(await handle(team, ctx, { id: 4, method: 'ping' })).toMatchObject({ result: {} })
    expect(await handle(team, ctx, { method: 'notifications/initialized' })).toBeNull()
    expect(await handle(team, ctx, { id: 5, method: 'nope' })).toMatchObject({ error: { code: -32601 } })
    expect(await handle(team, ctx, { id: 6, method: 'tools/call', params: { name: 'rm' } })).toMatchObject({ error: { code: -32602 } })
  })

  it('serves lines on a stream, in order, and survives garbage', async () => {
    const input = new PassThrough()
    const out: string[] = []
    const done = serve(new Team(home), ctx, input, (s) => out.push(s))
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

describe('save_lesson', () => {
  it('creates a suggestion that approvedOnly excludes, and team_lessons does not show it yet', async () => {
    const team = new Team(home)
    const saved = await call(team, 'save_lesson', { repo: REPO, text: 'Run `make db` before the tests.', task: 'fixing checkout' })
    expect(saved).toMatchObject({ error: false })
    expect(saved.text).toContain('Saved as a suggestion')
    expect(saved.text).toContain('Overview → Review')
    const all = await team.learnings(REPO)
    expect(all).toHaveLength(1)
    expect(all[0].status).toBe('suggested')
    expect(approvedOnly(all)).toEqual([])
    expect((await call(team, 'team_lessons', { repo: REPO })).text).toContain('No lessons saved')
  })

  it('a duplicate suggestion is not saved twice', async () => {
    const team = new Team(home)
    await call(team, 'save_lesson', { repo: REPO, text: 'Seed the database first.' })
    const again = await call(team, 'save_lesson', { repo: REPO, text: 'Seed the database first.' })
    expect(again.text).toContain('already saved or waiting for review')
    expect(await team.learnings(REPO)).toHaveLength(1)
  })

  it('a rejected lesson is not accepted again', async () => {
    const team = new Team(home)
    await call(team, 'save_lesson', { repo: REPO, text: 'Restart the queue after deploy.' })
    const [lesson] = await team.learnings(REPO)
    await team.decide(REPO, lesson.id, 'reject')
    const again = await call(team, 'save_lesson', { repo: REPO, text: 'Restart the queue after deploy.' })
    expect(again.text).toContain('already rejected this lesson')
    expect(await team.learnings(REPO)).toHaveLength(1)
  })

  it('stops at the per-session limit without writing a second entry', async () => {
    const team = new Team(home)
    for (let i = 0; i < 5; i++) {
      const r = await call(team, 'save_lesson', { repo: REPO, text: `Distinct lesson number ${i}.` })
      expect(r.error).toBe(false)
    }
    const sixth = await call(team, 'save_lesson', { repo: REPO, text: 'One lesson too many.' })
    expect(sixth.text).toContain('reached the limit of suggestions')
    expect(await team.learnings(REPO)).toHaveLength(5)
  })

  it('team_lessons only ever returns approved lessons', async () => {
    const team = new Team(home)
    await call(team, 'save_lesson', { repo: REPO, text: 'Clear the cache after deploy.' })
    const [lesson] = await team.learnings(REPO)
    expect((await call(team, 'team_lessons', { repo: REPO })).text).toContain('No lessons saved')
    await team.decide(REPO, lesson.id, 'approve')
    const after = await call(team, 'team_lessons', { repo: REPO })
    expect(after.text).toContain('Clear the cache after deploy.')
    expect(after.error).toBe(false)
  })

  it('missing or malformed arguments come back as isError, never a thrown exception', async () => {
    const team = new Team(home)
    expect(await call(team, 'save_lesson', { text: 'no repo' })).toMatchObject({ error: true })
    expect(await call(team, 'save_lesson', { repo: REPO })).toMatchObject({ error: true })
    expect(await call(team, 'save_lesson', { repo: '', text: '' })).toMatchObject({ error: true })
    expect(await call(team, 'team_lessons', {})).toMatchObject({ error: true })
    expect(await callTool(team, ctx, 'unknown_tool', {})).toMatchObject({ isError: true })
  })

  it('caps the saved text at 4000 characters', async () => {
    const team = new Team(home)
    await call(team, 'save_lesson', { repo: REPO, text: 'x'.repeat(5000) })
    const [lesson] = await team.learnings(REPO)
    expect(lesson.text).toHaveLength(4000)
  })

  it('an unexpected error becomes a text reply, not a thrown exception', async () => {
    const broken = { learnings: () => { throw new Error('boom') } } as unknown as Team
    expect(await callTool(broken, ctx, 'team_lessons', { repo: REPO })).toMatchObject({ isError: true })
  })
})

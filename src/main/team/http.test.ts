import { afterAll, describe, expect, it } from 'vitest'
import { LessonsHttp } from './http'
import type { Team } from './index'

const http = new LessonsHttp()
afterAll(() => http.close())
const ctx = { repo: 'github.com/acme/shop', agent: 'claude' as const, session: 's1' }
const call = (url: string, headers: Record<string, string>, body: unknown) => fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })

describe('LessonsHttp', () => {
  it('serves the tools to the holder of the session token only', async () => {
    const saved: unknown[] = []
    const team = { suggestLesson: async (l: unknown) => (saved.push(l), {}) } as unknown as Team
    const { url, headers } = await http.register(team, ctx)
    const save = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_lesson', arguments: { text: 'x' } } }
    expect((await call(url, {}, save)).status).toBe(401)
    expect(saved).toHaveLength(0)
    expect(JSON.stringify(await (await call(url, headers, save)).json())).toContain('Saved as a suggestion')
    expect(saved).toEqual([{ repo: ctx.repo, text: 'x', agent: 'claude', session: 's1' }])
    expect((await call(url, headers, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    await http.register(team, ctx)
    expect((await call(url, headers, save)).status).toBe(401)
  })
})

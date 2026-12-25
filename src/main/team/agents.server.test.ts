import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: the team server's own plain JavaScript
import { agentOwner, agentRoutes } from '../../../server/agents.mjs'
import { SelfHostedBackend } from './selfhosted'

class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

/** Just enough of the agent_defs table for the three queries. */
function fakePool() {
  const rows = new Map<string, string>()
  return {
    rows,
    query: async (sql: string, [owner, id, def]: string[]) => {
      const mine = [...rows].filter(([k]) => k.startsWith(`${owner} `))
      if (sql.startsWith('select def')) return { rows: mine.map(([, v]) => ({ def: JSON.parse(v) })) }
      if (sql.startsWith('select count')) return { rows: [{ n: mine.filter(([k]) => k !== `${owner} ${id}`).length }] }
      if (sql.startsWith('insert')) rows.set(`${owner} ${id}`, def)
      else rows.delete(`${owner} ${id}`)
      return { rows: [] }
    }
  }
}

const who = { dana: { id: 'dana' }, noa: { id: 'noa' }, admin: {} }
const setup = () => {
  const pool = fakePool()
  let sent: unknown
  const routes = agentRoutes({ pool, body: async () => sent, HttpError })
  const call = (route: string, as: object, body?: unknown, token = 'x') => ((sent = body), routes[route]({ headers: { authorization: `Bearer ${token}` } }, null, as))
  return { pool, call }
}
const agent = { id: 'a1', title: 'QA', checklist: ['one'] }

describe('private agents on the team server', () => {
  it('are seen, changed and removed by their owner only', async () => {
    const { call } = setup()
    await call('PUT /v1/agents', who.dana, agent)
    expect(await call('GET /v1/agents', who.dana)).toEqual([agent])
    expect(await call('GET /v1/agents', who.noa)).toEqual([])
    expect(await call('GET /v1/agents', who.admin)).toEqual([])
    await call('PUT /v1/agents', who.noa, { ...agent, title: 'Theirs' })
    await call('POST /v1/agents/remove', who.noa, { id: 'a1' })
    expect(await call('GET /v1/agents', who.dana)).toEqual([agent])
  })

  it('keeps two admin tokens apart', async () => {
    const { call } = setup()
    await call('PUT /v1/agents', who.admin, agent, 'first-token')
    expect(await call('GET /v1/agents', who.admin, undefined, 'first-token')).toEqual([agent])
    expect(await call('GET /v1/agents', who.admin, undefined, 'second-token')).toEqual([])
    expect(agentOwner(who.dana, 'Bearer t')).toBe('dana')
    expect(agentOwner(who.admin, undefined)).toMatch(/^admin:[0-9a-f]{64}$/)
  })

  it('refuses what is not an agent, too large, or one too many', async () => {
    const { call, pool } = setup()
    for (const bad of [{}, { ...agent, id: '../x' }, { ...agent, title: 1 }, { ...agent, checklist: 'x' }, { ...agent, extra: 'a'.repeat(50_000) }])
      await expect(call('PUT /v1/agents', who.dana, bad)).rejects.toMatchObject({ status: 400 })
    for (let i = 0; i < 200; i++) pool.rows.set(`dana k${i}`, '{}')
    await expect(call('PUT /v1/agents', who.dana, agent)).rejects.toMatchObject({ status: 429 })
  })

  it('are reached by the app’s client', async () => {
    const seen: string[] = []
    const server = createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`)
      res.writeHead(200, { 'content-type': 'application/json' }).end('[]')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const team = new SelfHostedBackend(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'tok')
    await team.listAgents()
    await team.saveAgent({ id: 'a1' } as never)
    await team.removeAgent('a1')
    server.close()
    expect(seen).toEqual(['GET /v1/agents', 'PUT /v1/agents', 'POST /v1/agents/remove'])
  })
})

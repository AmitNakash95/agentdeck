import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Session, WorkReport } from '../../shared/types'
import { Team } from './index'
import { Teams } from './registry'

type Rules = {
  groups: (rows: { member: string; tickets: string[] }[], keys: (r: unknown) => [string, number][]) => { name: string; tickets: number; tokens: number }[]
  column: (t: { pr: { state: string } | null; sessions: { status: string }[]; held: boolean }) => string
}
const rules = async (): Promise<Rules> => (await import('../../../server/board.mjs' as string)) as Rules

describe('what the board may show', () => {
  const rows = (people: number, tickets: number) => Array.from({ length: tickets }, (_, i) => ({ member: `m${i % people}`, tickets: [`ENG-${i}`] }))
  const one = () => [['repo', 10]] as [string, number][]

  it('gives a total only for enough tickets from enough people', async () => {
    const { groups } = await rules()
    expect(groups(rows(2, 9), one)).toEqual([])
    expect(groups(rows(3, 4), one)).toEqual([])
    expect(groups(rows(3, 5), one)).toEqual([{ name: 'repo', tickets: 5, tokens: 50 }])
  })

  it('puts each ticket where it stands', async () => {
    const { column } = await rules()
    const at = (pr: string | null, statuses: string[] = [], held = false) => column({ pr: pr ? { state: pr } : null, sessions: statuses.map((status) => ({ status })), held })
    expect([at('merged', ['running']), at('open'), at(null, ['waiting', 'running']), at(null, ['waiting']), at('draft'), at(null, [], true), at('closed')]).toEqual([
      'merged',
      'review',
      'working',
      'waiting',
      'working',
      'working',
      'idle'
    ])
  })
})

describe('what the app tells the board', () => {
  let server: Server
  let url = ''
  let features = ['board']
  const sent: WorkReport[][] = []
  const calls: string[] = []
  /** Routes the stand-in server answers with a fault. */
  const broken = new Set<string>()

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const route = `${req.method} ${new URL(req.url ?? '/', 'http://x').pathname}`
        calls.push(route)
        if (broken.has(route)) return void (res.writeHead(500, { 'content-type': 'application/json' }), res.end('{"error":"down"}'))
        const reply = (data: unknown) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(data)))
        if (route === 'PUT /v1/work') sent.push(JSON.parse(Buffer.concat(chunks).toString()))
        if (route === 'GET /v1/whoami') return reply({ ok: true, role: 'member', name: 'Dana', team: 'Acme', features })
        if (route === 'POST /v1/board/link') return reply({ code: 'adl_once' })
        if (route === 'GET /v1/repos') return reply({ rules: [] })
        reply(route.startsWith('GET') ? [] : { ok: true })
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => void server.close())

  const join_ = async () => {
    const teams = new Teams(mkdtempSync(join(tmpdir(), 'ad-board-')))
    const team = await teams.add({ backend: 'selfhosted', url, token: 't', team: 'Acme', user: 'Dana' })
    return { teams, team }
  }
  const session = (teamId: string, over: Partial<Session> = {}): Session =>
    ({
      id: 's1',
      teamId,
      title: 'secret title',
      branch: 'secret-branch',
      agent: 'claude',
      repo: '/x',
      repoKey: 'github.com/acme/app',
      status: 'exited',
      ticket: { identifier: 'ENG-1', title: 'secret ticket', url: 'u' },
      branchState: { pr: { number: 3, state: 'open', checks: 'pass', title: 'secret pr' } },
      ...over
    }) as unknown as Session

  it('reports ticket sessions, ended ones too, only when something changed, with no free text', async () => {
    const { teams, team } = await join_()
    sent.length = 0
    const s = session(team.id)
    await teams.publish([s, session(team.id, { id: 'hidden', hidden: true }), session(team.id, { id: 'no-ticket', ticket: undefined })])
    await teams.publish([s])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toEqual([{ id: 's1', repo: 'github.com/acme/app', user: 'Dana', agent: 'claude', tickets: ['ENG-1'], pr: { number: 3, state: 'open', checks: 'pass' }, tokens: null }])
    expect(JSON.stringify(sent)).not.toContain('secret')
    teams.tokensFor = () => ({ m: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } })
    await teams.publish([s])
    expect(sent[1][0].tokens).toEqual({ m: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } })
    await team.stopSharingTokens()
    expect(calls).toContain('DELETE /v1/work/tokens')
    expect(await team.boardUrl()).toBe(`${url}/board#code=adl_once`)
  })

  it('carries on when the server fails, and tries again the next time', async () => {
    const { teams, team } = await join_()
    sent.length = 0
    const s = session(team.id)
    for (const route of ['GET /v1/whoami', 'PUT /v1/work']) {
      broken.add(route)
      await expect(teams.publish([s])).resolves.toBeUndefined()
      broken.delete(route)
    }
    expect(sent).toEqual([])
    await teams.publish([s])
    expect(sent).toHaveLength(1)
    broken.add('DELETE /v1/work/tokens')
    await expect(team.stopSharingTokens()).resolves.toBeUndefined()
    broken.clear()
    // A team on its own shares no counts until the app says how to read them.
    expect(new Team(mkdtempSync(join(tmpdir(), 'ad-board-'))).tokensFor(s)).toBeNull()
  })

  it('tells an older server nothing and says what it needs', async () => {
    features = []
    const { teams, team } = await join_()
    sent.length = 0
    await teams.publish([session(team.id)])
    expect(sent).toEqual([])
    await expect(team.boardUrl()).rejects.toThrow('up to date')
    features = ['board']
  })
})

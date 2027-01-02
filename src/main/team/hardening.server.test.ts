import { join } from './test/join'
// @vitest-environment node
// What the team server does at its edges: lessons sent twice at once, a second reviewer, long answers, and a database or
// a process that stops.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the server is plain JavaScript
import { lighter, listen } from '../../../server/http.mjs'
// @ts-expect-error: the server is plain JavaScript
import { teamsServer } from '../../../server/teams.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const REPO = 'github.com/acme/shop'

function team() {
  const store = d1(openD1())
  const server = teamServer({ pool: store, adminTokens: [OWNER] })
  const call = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const init = { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, init), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json() }
  }
  const tool = async (name: string, args: object) => (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).body.result
  const stored = async () => (await store.query('select id, text, status from learnings')).rows
  return { store, server, call, tool, stored }
}
const lesson = (text: string, more: object = {}) => ({ id: randomUUID(), repo: REPO, text, author: 'Dana', session: 's', agent: 'claude', createdAt: new Date().toISOString(), status: 'suggested', ...more })

describe('the same suggestion sent twice at once', () => {
  it('is stored once, from the app and from an assistant', async () => {
    const t = team()
    const sent = await Promise.all([1, 2, 3, 4].map(() => t.call('POST', '/v1/learnings', lesson('Run the seed first'))))
    expect(sent.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect(sent.filter((r) => r.body.skipped === 'duplicate')).toHaveLength(3)
    const said = await Promise.all([1, 2, 3, 4].map(() => t.tool('save_lesson', { repo: REPO, text: 'Use the staging key' })))
    expect(said.filter((r) => r.content[0].text.includes('already saved'))).toHaveLength(3)
    expect((await t.stored()).map((r: { text: string }) => r.text).sort()).toEqual(['Run the seed first', 'Use the staging key'])
  })

  it('still stores different ones sent at once, and one id sent twice once', async () => {
    const t = team()
    await Promise.all(['Alpha uses port 1', 'Beta uses port 2', 'Gamma uses port 3'].map((x) => t.call('POST', '/v1/learnings', lesson(x))))
    const again = lesson('Delta uses port 4')
    const twice = await Promise.all([t.call('POST', '/v1/learnings', again), t.call('POST', '/v1/learnings', again)])
    expect(twice.map((r) => r.status)).toEqual([200, 200])
    expect(await t.stored()).toHaveLength(4)
  })
})

describe('two reviewers', () => {
  it('refuses a decision made on what the lesson no longer is, and takes one that does not say', async () => {
    const t = team()
    const l = lesson('Run the seed first')
    await t.call('POST', '/v1/learnings', l)
    const decide = (action: string, more: object = {}) => t.call('POST', '/v1/learnings/decide', { id: l.id, action, ...more })
    const both = await Promise.all([decide('approve', { seenStatus: 'suggested' }), decide('reject', { seenStatus: 'suggested' })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error).toContain('already decided')
    const now = (await t.stored())[0].status === null ? 'approved' : 'rejected'
    expect((await decide('reject', { seenStatus: now })).status).toBe(200)
    // An older page or app says nothing about what it saw.
    expect((await decide('approve')).status).toBe(200)
    expect((await decide('approve', { seenStatus: 'done' })).status).toBe(400)
  })
})

describe('team_lessons', () => {
  const add = (t: ReturnType<typeof team>, n: number, text: (i: number) => string) =>
    t.store.batch(Array.from({ length: n }, (_, i) => [
      'insert into learnings (id, repo, text, author, session, agent, created_at) values ($1, $2, $3, $4, $5, $6, $7)',
      [randomUUID(), REPO, text(i), 'Dana', 's', 'claude', new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString()]
    ]))

  it('answers the newest ones, within a budget, and says how many it left out', async () => {
    const t = team()
    await add(t, 2100, (i) => `lesson number ${i} ${'x'.repeat(600)}`)
    const { content, structuredContent } = await t.tool('team_lessons', { repo: REPO })
    const { lessons, left_out } = structuredContent
    expect(lessons[0].text).toContain('lesson number 2099 ')
    expect(lessons[1].text).toContain('lesson number 2098 ')
    expect(lessons.length + left_out).toBe(2100)
    expect(content[0].text).toContain(`${left_out} older left out`)
    expect(JSON.stringify({ content, structuredContent }).length).toBeLessThan(120_000)
  })

  it('leaves nothing out of a short list', async () => {
    const t = team()
    await add(t, 2, (i) => `lesson number ${i}`)
    const { content, structuredContent } = await t.tool('team_lessons', { repo: REPO })
    expect(structuredContent.left_out).toBeUndefined()
    expect(content[0].text).toContain('(2), notes your team saved')
  })
})

describe('refusals', () => {
  it('does not read an unknown session status as running', async () => {
    const t = team()
    expect((await t.tool('start_session', { repo: REPO, title: 'x', status: 'done' })).isError).toBe(true)
    const { session_id } = (await t.tool('start_session', { repo: REPO, title: 'x', status: 'waiting' })).structuredContent
    const bad = await t.tool('update_session', { session_id, status: 'blocked' })
    expect(bad.isError).toBe(true)
    expect(bad.content[0].text).toContain('running or waiting')
    expect((await t.tool('update_session', { session_id })).structuredContent.status).toBe('waiting')
  })

  it('does not answer ok for a plan that was not removed', async () => {
    const t = team()
    const { id } = (await t.call('POST', '/v1/queues', { name: 'Plan', repo: REPO, members: [], tasks: [] })).body
    const other = (await t.call('POST', '/v1/members', { name: 'Noa' })).body
    const noa = await join(t.server, other.token)
    expect((await t.call('POST', '/v1/queues/remove', { id }, noa)).status).toBe(404)
    // Already gone is what was asked for, as installed apps expect.
    expect((await t.call('POST', '/v1/queues/remove', { id })).status).toBe(200)
    expect((await t.call('POST', '/v1/queues/remove', { id })).status).toBe(200)
  })

  it('says how many tickets there are past the 500 it sends', async () => {
    const t = team()
    for (const from of [0, 300]) {
      await t.store.query('insert into session_work (session, repo, member, user_name, agent, tickets) values ($1, $2, $3, $4, $5, $6)', [
        `s${from}`, REPO, 'admin', 'Dana', 'claude', JSON.stringify(Array.from({ length: 300 }, (_, i) => `ENG-${from + i + 1}`))
      ])
    }
    const { body } = await t.call('GET', '/v1/board')
    expect([body.tickets.length, body.ticketsTotal]).toEqual([500, 600])
  })
})

describe('a database that does not answer', () => {
  afterEach(() => void vi.useRealTimers())
  const health = async (pool: object) => {
    const server = teamServer({ pool, adminTokens: [OWNER] })
    return (await server.fetch(new Request('https://team.test/ready'), { address: '192.0.2.1' })) as Response
  }

  it('turns /ready into 503, refused or silent', async () => {
    expect((await health(team().store)).status).toBe(200)
    expect((await health({ query: async () => Promise.reject(new Error('down')) })).status).toBe(503)
    vi.useFakeTimers()
    const silent = health({ query: () => new Promise(() => {}) })
    await vi.advanceTimersByTimeAsync(2000)
    expect((await silent).status).toBe(503)
  })

  it('answers 503 under a further team’s address', async () => {
    const down = async () => Promise.reject(new Error('down'))
    const onError = vi.fn()
    const server = teamsServer({ pool: { query: down, batch: down }, open: down, adminTokens: [OWNER], onError })
    const out = await server.handle({ method: 'GET', url: '/t/other/v1/board', headers: { host: 'team.test' } }, { address: '192.0.2.1' })
    expect(out.status).toBe(503)
    expect(JSON.parse(out.body).error).toContain('database')
    expect(onError).toHaveBeenCalled()
  })
})

describe('what is sent again and again', () => {
  const board = JSON.stringify({ tickets: 'x'.repeat(5000) })
  const ask = (headers: object = {}, url = '/v1/board') => lighter({ method: 'GET', url, headers }, { status: 200, headers: { 'content-type': 'application/json' }, body: board })

  it('is compressed for who can read that, and the board is not sent twice', async () => {
    const zipped = await ask({ 'accept-encoding': 'br, gzip' })
    expect(zipped.headers['content-encoding']).toBe('gzip')
    expect(gunzipSync(zipped.body).toString()).toBe(board)
    expect((await ask()).body).toBe(board)
    expect((await ask({ 'accept-encoding': 'gzip;q=0' })).body).toBe(board)
    const again = await ask({ 'if-none-match': zipped.headers.etag })
    expect([again.status, again.body]).toEqual([304, undefined])
    expect((await ask({ 'if-none-match': 'W/"old"' })).status).toBe(200)
    expect((await ask({}, '/v1/learnings?all=1')).headers.etag).toBeUndefined()
    const posted = await lighter({ method: 'POST', url: '/v1/board', headers: { 'accept-encoding': 'gzip' } }, { status: 200, headers: {}, body: board })
    expect(posted.body).toBe(board)
  })

  it('goes out that way from the Node server', async () => {
    const server = listen({ handle: async () => ({ status: 200, headers: {}, body: board }) }, 0)
    await new Promise((done) => server.once('listening', done))
    const headers = await new Promise<Record<string, unknown>>((done) => {
      request({ port: (server.address() as AddressInfo).port, path: '/v1/board', headers: { 'accept-encoding': 'gzip' } }, (res) => (res.resume(), res.on('end', () => done(res.headers)))).end()
    })
    server.close()
    expect(headers['content-encoding']).toBe('gzip')
    expect(headers.etag).toBeTruthy()
  })
})

// The server's own packages are not installed where these tests run, so the process gets a `pg` whose database takes the
// connection and never answers: the server is still starting.
const moduleUrl = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`
const silentPg = moduleUrl(`export default { Pool: class {
  on() {}
  connect() { process.stdout.write('asked'); setInterval(() => {}, 1000); return new Promise(() => {}) }
} }`)
const useSilentPg = moduleUrl(`import { register } from 'node:module'
register(${JSON.stringify(
  moduleUrl(`export const resolve = (name, context, next) => (name === 'pg' ? { url: ${JSON.stringify(silentPg)}, shortCircuit: true } : next(name, context))`)
)})`)

// A signal is not delivered this way on Windows.
it.runIf(process.platform !== 'win32')('the server stops on SIGTERM, which nothing else would do for process 1', async () => {
  const child = spawn(process.execPath, ['--import', useSilentPg, resolve('server/index.mjs')], {
    env: { PATH: process.env.PATH, TEAM_TOKEN: OWNER, DATABASE_URL: 'postgres://a:b@127.0.0.1:1/x' }
  })
  let errors = ''
  child.stderr.on('data', (d) => (errors += d))
  const ended = new Promise((done) => child.on('exit', (code, signal) => done({ code, signal })))
  // A server that cannot start ends here with its reason, not in a time limit.
  await Promise.race([new Promise((done) => child.stdout.once('data', done)), ended.then(() => Promise.reject(new Error(errors)))])
  child.kill('SIGTERM')
  expect(await ended).toEqual({ code: 0, signal: null })
})

describe('one shared plan saved from two devices', () => {
  const task = (id: string) => ({ id, title: id, prompt: id, agent: 'claude', assignee: '' })
  const plan = (tasks: string[], more: object = {}) => ({ name: 'Plan', repo: REPO, members: [], started: true, tasks: tasks.map(task), ...more })
  const setup = async () => {
    const t = team()
    const { id } = (await t.call('POST', '/v1/queues', plan(['a']))).body
    const get = async () => (await t.call('GET', '/v1/queues')).body.queues[0]
    const save = (tasks: string[], more: object = {}) => t.call('POST', '/v1/queues', plan(tasks, { id, ...more }))
    return { ...t, id, get, save }
  }

  it('refuses the second save made from the same version, and keeps the first whole', async () => {
    const t = await setup()
    const { version } = await t.get()
    const both = await Promise.all([t.save(['a', 'laptop'], { version }), t.save(['a', 'desktop'], { version })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error).toContain('open it again')
    const now = await t.get()
    expect(now.tasks).toHaveLength(2)
    expect(now.version).not.toBe(version)
    expect(now.rev).toBeUndefined()
    expect((await t.save(['a', 'laptop', 'desktop'], { version: now.version })).status).toBe(200)
  })

  it('frees no claim when it refuses, and marks the saves of an older app too', async () => {
    const t = await setup()
    const { version } = await t.get()
    await t.call('POST', '/v1/queues/claim', { id: t.id, task: 'a' })
    // An older app says nothing about what it saw.
    expect((await t.save(['a', 'b'])).status).toBe(200)
    expect((await t.save([], { version })).status).toBe(409)
    const now = await t.get()
    expect(Object.keys(now.claims)).toEqual(['a'])
    expect(now.tasks).toHaveLength(2)
  })

  it('takes the version of a plan saved before there were versions', async () => {
    const t = await setup()
    await t.store.query('update team_queues set doc = $2 where id = $1', [t.id, { ...plan(['a']), share: false }])
    const { version } = await t.get()
    expect((await t.save(['a', 'b'], { version })).status).toBe(200)
    expect((await t.save(['a'], { version })).status).toBe(409)
  })
})

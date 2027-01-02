// A team server that accepts connections and never answers must not hold up the app, and one that answers again must
// have its lock in force before anything starts.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Team } from './index'

const REPO = 'github.com/acme/shop'
const lesson = (text: string) => ({ id: text, repo: REPO, text, author: 'Dana', session: 's', agent: 'claude', createdAt: '2027-01-01T00:00:00.000Z' })

/** 'up' answers, 'hung' never answers /v1 (the request runs out of time), 'dead' answers nothing at all. */
let server: 'up' | 'hung' | 'dead'
let rules: string[]
let lessons: ReturnType<typeof lesson>[]
/** Ends the requests left hanging, as their time limit would. */
let waiting: (() => void)[]
const runOut = () => waiting.splice(0).forEach((end) => end())
const late = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' })

beforeEach(() => {
  server = 'up'
  rules = []
  lessons = [lesson('Run the seed first')]
  waiting = []
  vi.stubGlobal('fetch', (url: string) => {
    const path = new URL(url).pathname
    if (path === '/health') return server === 'dead' ? Promise.reject(late()) : Promise.resolve(new Response('ok'))
    if (server !== 'up') return new Promise((_, fail) => waiting.push(() => fail(late())))
    const body = path === '/v1/repos' ? { rules } : lessons
    // A recovered server need not be as quick with its database as with /health.
    return new Promise((done) => setTimeout(() => done(new Response(JSON.stringify(body))), 20))
  })
})
afterEach(() => vi.unstubAllGlobals())

function team() {
  const dir = mkdtempSync(join(tmpdir(), 'adk-silent-'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ backend: 'selfhosted', url: 'https://team.test', token: 't', user: 'Dana', team: 'Acme' }))
  return new Team(dir)
}

/** A team that heard from its server once, and then had a request run out of time. */
async function gone(how: 'hung' | 'dead') {
  const t = team()
  await t.refreshRules(0)
  await t.learnings(REPO)
  server = how
  const asked = t.refreshRules(0)
  await vi.waitFor(() => expect(waiting).toHaveLength(1))
  runOut()
  await asked
  expect(t.backend.silent).toBe(true)
  return t
}

it('gives the last copies at once for a server that stopped answering', async () => {
  const t = await gone('dead')
  // Neither of these waits: the requests are still open when they return.
  await t.refreshRules()
  expect(t.lockReason(REPO)).toBeNull()
  expect((await t.learnings(REPO)).map((l) => l.text)).toEqual(['Run the seed first'])
  expect((await t.learnings(REPO)).map((l) => l.text)).toEqual(['Run the seed first'])
  // One for the list, and one for the lessons however often they were asked for.
  expect(waiting).toHaveLength(2)
  runOut()
})

it('enforces what was locked meanwhile before it goes on, once the server answers again', async () => {
  const t = await gone('hung')
  server = 'up'
  rules = ['github.com/acme/other']
  await t.refreshRules(10_000)
  expect(t.lockReason(REPO)).toMatch(/accepts only/)
  expect(t.backend.silent).toBe(false)
})

it('waits for the whole list of a server that answers /health, however slow the list is', async () => {
  const t = await gone('hung')
  let done = false
  const asked = t.refreshRules(10_000).then(() => (done = true))
  await new Promise((r) => setTimeout(r, 30))
  expect(done).toBe(false)
  runOut()
  await asked
})

it('says when a server that was gone sends its lessons after all', async () => {
  const t = await gone('dead')
  server = 'up'
  lessons = [lesson('Use the staging key')]
  const later = vi.fn()
  expect((await t.learnings(REPO, later)).map((l) => l.text)).toEqual(['Run the seed first'])
  await vi.waitFor(() => expect(later).toHaveBeenCalled())
  expect((await t.learnings(REPO)).map((l) => l.text)).toEqual(['Use the staging key'])
})

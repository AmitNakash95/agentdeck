import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Learning, Presence } from '../../shared/types'
import { http } from './backend'
import { CloudBackend } from './cloud'
import { LocalBackend } from './local'
import { PERSONAL, Teams } from './registry'
import { SelfHostedBackend } from './selfhosted'

const dir = () => mkdtempSync(join(tmpdir(), 'adk-backends-'))
const lesson = (n: number | string, patch: Partial<Learning> = {}): Learning => ({
  id: typeof n === 'number' ? `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` : n,
  repo: 'github.com/acme/app',
  text: `lesson ${n}`,
  author: 'dana',
  session: 's',
  agent: 'claude',
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, typeof n === 'number' ? n : 0)).toISOString(),
  ...patch
})
const presence = (id: string, patch: Partial<Presence> = {}): Presence => ({ id, repo: 'github.com/acme/app', user: 'dana', machine: 'm', title: 't', branch: 'b', agent: 'claude', status: 'running', updatedAt: '2026-01-01T00:00:00.000Z', ...patch })

/** A fetch that answers from a function and remembers what it was asked. */
function fakeFetch(answer: (url: URL, init: RequestInit) => unknown | { status: number; body?: unknown; raw?: string }) {
  const seen: { url: URL; init: RequestInit }[] = []
  const fn = vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    seen.push({ url, init })
    const a = answer(url, init) as { status?: number; body?: unknown; raw?: string } | undefined
    if (a && typeof a === 'object' && 'status' in a) return new Response(a.raw ?? (a.body === undefined ? '' : JSON.stringify(a.body)), { status: a.status })
    return new Response(a === undefined ? '' : JSON.stringify(a), { status: 200 })
  })
  vi.stubGlobal('fetch', fn)
  return seen
}
afterEach(() => vi.unstubAllGlobals())

describe('http()', () => {
  it('turns a network failure into a message that names the host', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('connect ECONNREFUSED')))
    await expect(http('http://team.example.com:8787/v1/whoami')).rejects.toThrow('Cannot reach team.example.com:8787: connect ECONNREFUSED')
  })

  it('says the token was rejected for 401, and for a bare 403', async () => {
    fakeFetch(() => ({ status: 401, body: { error: 'invalid token' } }))
    await expect(http('http://x/y')).rejects.toThrow(/answered 401: the token was rejected/)
    fakeFetch(() => ({ status: 403, raw: '' }))
    await expect(http('http://x/y')).rejects.toThrow(/answered 403: the token was rejected/)
  })

  it('shows the explanation a server gives for a refusal', async () => {
    fakeFetch(() => ({ status: 403, body: { error: 'only the team admin can manage members' } }))
    await expect(http('http://x/y')).rejects.toThrow(/403: only the team admin can manage members/)
  })

  it('shortens a huge or non-JSON error body', async () => {
    fakeFetch(() => ({ status: 502, raw: '<html>' + 'bad gateway '.repeat(500) }))
    const e = await http('http://x/y').then(() => null, (x: Error) => x)
    expect(e!.message.length).toBeLessThan(400)
    expect(e!.message).toMatch(/502/)
  })

  it('returns nothing for an empty answer and fails on a broken one', async () => {
    fakeFetch(() => ({ status: 200, raw: '' }))
    expect(await http('http://x/y')).toBeUndefined()
    fakeFetch(() => ({ status: 200, raw: '{broken' }))
    await expect(http('http://x/y')).rejects.toThrow()
  })

  it('gives up after the timeout instead of hanging', async () => {
    vi.stubGlobal('fetch', (_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(new Error('aborted')))))
    await expect(http('http://x/y', { timeoutMs: 20 })).rejects.toThrow(/Cannot reach x/)
  })
})

describe('LocalBackend', () => {
  it('stores lessons per repository and lists them back, in the order they were added', async () => {
    const b = new LocalBackend(dir())
    await b.addLearning(lesson(1))
    await b.addLearning(lesson(2))
    await b.addLearning(lesson(3, { repo: 'github.com/acme/other' }))
    expect((await b.listLearnings('github.com/acme/app')).map((l) => l.text)).toEqual(['lesson 1', 'lesson 2'])
    expect(await b.listLearnings('all')).toHaveLength(3)
    expect(await b.listLearnings('github.com/nobody/here')).toEqual([])
  })

  it('ignores a second copy of a lesson, and overwrites it only when asked to', async () => {
    const b = new LocalBackend(dir())
    await b.addLearning(lesson(1))
    await b.addLearning(lesson(1, { text: 'changed' }))
    expect((await b.listLearnings('github.com/acme/app'))[0].text).toBe('lesson 1')
    await b.addLearning(lesson(1, { text: 'changed' }), true)
    const rows = await b.listLearnings('github.com/acme/app')
    expect(rows).toHaveLength(1)
    expect(rows[0].text).toBe('changed')
  })

  it('keeps a hostile repository name inside its folder', async () => {
    const home = dir()
    const b = new LocalBackend(home)
    await b.addLearning(lesson(1, { repo: '../../../etc/passwd' }))
    await b.addLearning(lesson(2, { repo: 'a/b\\c:d*e?"<>|' }))
    const files = readdirSync(join(home, 'team', 'learnings'))
    expect(files).toHaveLength(2)
    expect(files.every((f) => /^[a-zA-Z0-9-]+\.jsonl$/.test(f))).toBe(true)
    expect(existsSync(join(home, '..', 'etc'))).toBe(false)
  })

  it('skips a damaged line and keeps the rest, rather than crash', async () => {
    const home = dir()
    const b = new LocalBackend(home)
    await b.addLearning(lesson(1))
    writeFileSync(join(home, 'team', 'learnings', 'github-com-acme-app.jsonl'), '{"id": 1}\nnot json\n')
    await expect(b.listLearnings('github.com/acme/app')).resolves.toEqual([{ id: 1 }])
  })

  it('has no presence to share, and nothing to check', async () => {
    const b = new LocalBackend(dir())
    await expect(b.check()).resolves.toBeUndefined()
    await b.upsertPresence([presence('a')])
    expect(await b.listPresence()).toEqual([])
  })

  it('handles many lessons', async () => {
    const b = new LocalBackend(dir())
    for (let i = 0; i < 300; i++) await b.addLearning(lesson(i))
    expect(await b.listLearnings('github.com/acme/app')).toHaveLength(300)
  })
})

describe('CloudBackend (Supabase / PostgREST)', () => {
  const key = 'service-key'

  it('sends the key as apikey and bearer, and tolerates a trailing slash in the URL', async () => {
    const seen = fakeFetch(() => [])
    await new CloudBackend('https://proj.supabase.co//', key).check()
    expect(seen[0].url.href).toBe('https://proj.supabase.co/rest/v1/learnings?select=id&limit=1')
    expect(seen[0].init.headers).toMatchObject({ apikey: key, authorization: `Bearer ${key}` })
  })

  it('reads every page of a project with more than 1000 lessons', async () => {
    const all = Array.from({ length: 2500 }, (_, i) => ({ id: `id-${String(i).padStart(5, '0')}`, repo: 'r', text: 't', author: 'a', session: 's', agent: 'claude', created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() }))
    const seen = fakeFetch((url) => {
      const after = url.searchParams.get('id')?.replace('gt.', '') ?? ''
      return all.filter((r) => r.id > after).slice(0, 1000)
    })
    const out = await new CloudBackend('https://p.supabase.co', key).listLearnings('all')
    expect(out).toHaveLength(2500)
    expect(out[0].createdAt < out[2499].createdAt).toBe(true)
    expect(seen).toHaveLength(4) // 1000 + 1000 + 500 + the empty page that ends it
  })

  it('filters a repository in the query, safely encoded', async () => {
    const seen = fakeFetch(() => [])
    await new CloudBackend('https://p.supabase.co', key).listLearnings('github.com/a/b&c=d')
    expect(seen[0].url.searchParams.get('repo')).toBe('eq.github.com/a/b&c=d')
    expect(seen[0].url.searchParams.has('c')).toBe(false)
  })

  it('maps lessons and sessions to and from the table columns', async () => {
    const seen = fakeFetch(() => undefined)
    const b = new CloudBackend('https://p.supabase.co', key)
    await b.addLearning(lesson(1))
    expect(JSON.parse(seen[0].init.body as string)).toMatchObject({ id: lesson(1).id, created_at: lesson(1).createdAt })
    expect(seen[0].init.headers).toMatchObject({ prefer: 'resolution=ignore-duplicates' })
    await b.addLearning(lesson(1), true)
    // Replacing changes only the columns the project key may change.
    expect(seen[2].init.method).toBe('PATCH')
    expect(JSON.parse(seen[2].init.body as string)).toEqual({ text: lesson(1).text, status: null })
    await b.upsertPresence([presence('a', { user: 'Dana' })])
    expect(JSON.parse(seen[3].init.body as string)[0]).toMatchObject({ user_name: 'Dana', updated_at: '2026-01-01T00:00:00.000Z' })
  })

  it('does not call the server to publish or withdraw nothing', async () => {
    const seen = fakeFetch(() => undefined)
    const b = new CloudBackend('https://p.supabase.co', key)
    await b.upsertPresence([])
    await b.removePresence([])
    expect(await b.listPresence([], '2026-01-01T00:00:00Z')).toEqual([])
    expect(seen).toHaveLength(0)
  })

  it('reads presence back under the app’s field names, for some repositories or all', async () => {
    const seen = fakeFetch(() => [{ id: 'a', repo: 'r', user_name: 'Dana', machine: 'm', title: 't', branch: 'b', agent: 'claude', status: 'running', updated_at: '2026-01-01T00:00:00.000Z' }])
    const b = new CloudBackend('https://p.supabase.co', key)
    expect((await b.listPresence(['r"x'], '2026-01-01T00:00:00Z'))[0]).toMatchObject({ user: 'Dana', updatedAt: '2026-01-01T00:00:00.000Z' })
    expect(seen[0].url.searchParams.get('repo')).toBe('in.("rx")') // a quote cannot break out of the filter
    await b.listPresence('all', '2026-01-01T00:00:00Z')
    expect(seen[1].url.searchParams.has('repo')).toBe(false)
  })

  it('withdraws sessions by id', async () => {
    const seen = fakeFetch(() => undefined)
    await new CloudBackend('https://p.supabase.co', key).removePresence(['a', 'b c'])
    expect(seen[0].init.method).toBe('DELETE')
    expect(seen[0].url.searchParams.get('id')).toBe('in.(a,b c)')
  })
})

describe('SelfHostedBackend', () => {
  const server = 'https://team.example.com'

  it('calls the team server with the member’s token, ignoring slashes at the end of the URL', async () => {
    const seen = fakeFetch(() => ({ ok: true, role: 'member', owner: false, name: 'Dana', team: 'Acme' }))
    const b = new SelfHostedBackend(`${server}///`, 'adm_secret')
    expect((await b.whoami()).team).toBe('Acme')
    expect(seen[0].url.href).toBe(`${server}/v1/whoami`)
    expect(seen[0].init.headers).toMatchObject({ authorization: 'Bearer adm_secret' })
  })

  it('asks the creator to change a role with the member id and the new role', async () => {
    const seen = fakeFetch(() => ({ ok: true }))
    await new SelfHostedBackend(server, 't').setMemberRole('id-1', 'admin')
    expect(seen[0].url.pathname).toBe('/v1/members/role')
    expect(seen[0].init.method).toBe('POST')
    expect(JSON.parse(seen[0].init.body as string)).toEqual({ id: 'id-1', role: 'admin' })
  })

  it('reads a whole team page by page, and stops if a server repeats a page', async () => {
    const all = Array.from({ length: 5 }, (_, i) => lesson(i + 1))
    const seen = fakeFetch((url) => {
      const after = url.searchParams.get('after') ?? ''
      return all.filter((l) => l.id > after).slice(0, 2)
    })
    expect(await new SelfHostedBackend(server, 't').listLearnings('all')).toHaveLength(5)
    expect(seen).toHaveLength(4)
    const stuck = fakeFetch(() => all.slice(0, 2)) // an old server that ignores `after`
    expect(await new SelfHostedBackend(server, 't').listLearnings('all')).toHaveLength(2)
    expect(stuck.length).toBeLessThan(4)
  })

  it('encodes a repository name in the query', async () => {
    const seen = fakeFetch(() => [])
    await new SelfHostedBackend(server, 't').listLearnings('github.com/a/b?x=1&y=2')
    expect(seen[0].url.searchParams.get('repo')).toBe('github.com/a/b?x=1&y=2')
    expect(seen[0].url.searchParams.has('y')).toBe(false)
  })

  it('does not send empty presence updates, and asks for all sessions with all=1', async () => {
    const seen = fakeFetch(() => [])
    const b = new SelfHostedBackend(server, 't')
    await b.upsertPresence([])
    await b.removePresence([])
    expect(seen).toHaveLength(0)
    await b.listPresence('all', 'S')
    await b.listPresence(['r1', 'r2'], 'S')
    expect(seen[0].url.searchParams.get('all')).toBe('1')
    expect(seen[1].url.searchParams.getAll('repo')).toEqual(['r1', 'r2'])
  })

  it('opens its way to the server (an SSH tunnel) on every call and closes it when asked', async () => {
    const seen = fakeFetch(() => ({ ok: true }))
    const open = vi.fn(async () => 'http://127.0.0.1:50000/')
    const close = vi.fn()
    const b = new SelfHostedBackend(open, 't', 'selfhosted', close)
    await b.check()
    await b.check()
    expect(open).toHaveBeenCalledTimes(2)
    expect(seen[0].url.origin).toBe('http://127.0.0.1:50000')
    b.close()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('manages skills, tools, context and repository rules through their routes', async () => {
    const seen = fakeFetch((url) => (url.pathname.startsWith('/v1/repos') ? { rules: ['github.com/acme/*'] } : { ok: true }))
    const b = new SelfHostedBackend(server, 't')
    await b.decideSkill('s', true)
    await b.removeSkill('s')
    await b.decideTool('t', false)
    await b.removeTool('t')
    await b.decideContext('c', true)
    await b.removeContext('c')
    expect(await b.listRepoRules()).toEqual(['github.com/acme/*'])
    expect(await b.addRepoRule('github.com/acme/*')).toEqual(['github.com/acme/*'])
    expect(await b.removeRepoRule('github.com/acme/*')).toEqual(['github.com/acme/*'])
    expect(seen.map((s) => s.url.pathname)).toEqual(['/v1/skills/decide', '/v1/skills/remove', '/v1/tools/decide', '/v1/tools/remove', '/v1/context/decide', '/v1/context/remove', '/v1/repos', '/v1/repos', '/v1/repos/remove'])
  })
})

describe('Teams (several teams on one computer)', () => {
  const okServer = () =>
    fakeFetch((url) => {
      if (url.pathname === '/v1/whoami') return { ok: true, role: 'member', owner: false, name: 'Dana', team: 'Acme' }
      if (url.pathname === '/v1/repos') return { rules: [] }
      return []
    })
  const cfg = (url: string, user = 'Dana') => ({ backend: 'selfhosted' as const, user, url, token: 'x'.repeat(24), team: 'Acme' })

  it('joining the same server twice updates the team instead of adding another', async () => {
    okServer()
    const t = new Teams(dir())
    const a = await t.add(cfg('https://team.example.com'))
    const b = await t.add({ ...cfg('https://team.example.com'), token: 'y'.repeat(24) })
    expect(b).toBe(a)
    expect(t.all()).toHaveLength(2)
    expect(a.config.token).toBe('y'.repeat(24))
  })

  it('keeps two different servers as two teams, in order of name, after Personal', async () => {
    okServer()
    const t = new Teams(dir())
    await t.add({ ...cfg('https://b.example.com'), team: 'Zed' })
    await t.add({ ...cfg('https://a.example.com'), team: 'Acme' })
    expect(t.all()[0].id).toBe(PERSONAL)
    expect(t.view().teams).toHaveLength(3)
  })

  it('remembers teams, your name and each repository’s team across a restart', async () => {
    okServer()
    const home = dir()
    const t = new Teams(home)
    const team = await t.add(cfg('https://team.example.com', 'Dana D.'))
    t.assign('github.com/acme/app', team.id)
    const again = new Teams(home)
    expect(again.has(team.id)).toBe(true)
    expect(again.user).toBe('Dana D.')
    expect(again.teamFor('github.com/acme/app')).toBe(team.id)
    expect(again.teamFor('github.com/never/seen')).toBe(PERSONAL)
  })

  it('leaving forgets the team and sends its repositories back to Personal', async () => {
    okServer()
    const home = dir()
    const t = new Teams(home)
    const team = await t.add(cfg('https://team.example.com'))
    t.assign('github.com/acme/app', team.id)
    t.leave(team.id)
    expect(t.has(team.id)).toBe(false)
    expect(t.teamFor('github.com/acme/app')).toBe(PERSONAL)
    expect(existsSync(join(home, 'teams', team.id))).toBe(false)
    expect(new Teams(home).all()).toHaveLength(1)
    t.leave('no-such-team') // harmless
  })

  it('moves a single-team install (the old config.json) into its own team folder', async () => {
    okServer()
    const home = dir()
    writeFileSync(join(home, 'config.json'), JSON.stringify(cfg('https://team.example.com', 'Old Dana')))
    const t = new Teams(home)
    expect(t.all()).toHaveLength(2)
    expect(t.user).toBe('Old Dana')
    expect(existsSync(join(home, 'config.json'))).toBe(false)
    const id = t.all()[1].id
    expect(t.teamFor('github.com/any/thing', true)).toBe(id) // old sessions stay with that team
    expect(t.teamFor('github.com/any/thing')).toBe(PERSONAL)
  })

  it('survives a damaged teams.json and a damaged old config', () => {
    const home = dir()
    writeFileSync(join(home, 'teams.json'), '{nope')
    writeFileSync(join(home, 'config.json'), '{nope')
    expect(new Teams(home).all()).toHaveLength(1)
  })

  it('joins from an invite code and names the team after the server', async () => {
    okServer()
    const t = new Teams(dir())
    const { encodeInvite } = await import('./invite')
    const team = await t.join(encodeInvite({ url: 'https://team.example.com', token: 'x'.repeat(24), kind: 'selfhosted', team: 'Acme' }), ' Dana ')
    expect(team.config.user).toBe('Dana')
    expect(readFileSync(join(team.dir, 'config.json'), 'utf8')).toContain('team.example.com')
    await expect(t.join('adk1_oops', 'x')).rejects.toThrow(/damaged/)
  })
})

describe('tickets on team storage', () => {
  it('reads and releases claims on a team server', async () => {
    const seen = fakeFetch((u) => (u.pathname === '/v1/claims' ? [{ ticket: 'ENG-1', user: 'Noa', mine: false }] : { released: 1 }))
    const b = new SelfHostedBackend('http://team.test', 'x'.repeat(20))
    expect(await b.listClaims()).toEqual([{ ticket: 'ENG-1', user: 'Noa', mine: false }])
    await b.releaseClaims({ session: 's1' })
    expect(seen.map((c) => c.url.pathname)).toEqual(['/v1/claims', '/v1/claims/release'])
    expect(JSON.parse(String(seen[1].init.body))).toEqual({ session: 's1' })
  })

  it('shares everything else with a Supabase project whose schema predates tickets, and reports other failures', async () => {
    const seen = fakeFetch((_u, init) => (String(init.body).includes('tickets') ? { status: 400, body: { message: "Could not find the 'tickets' column" } } : undefined))
    const b = new CloudBackend('https://x.supabase.co', 'k'.repeat(20))
    await b.upsertPresence([presence('a', { tickets: ['ENG-1'] })])
    expect(JSON.parse(String(seen[1].init.body))[0]).not.toHaveProperty('tickets')
    fakeFetch(() => ({ status: 500, raw: 'boom' }))
    await expect(b.upsertPresence([presence('a')])).rejects.toThrow(/500/)
  })

  it('reads and releases claims on Supabase', async () => {
    const seen = fakeFetch((_u, init) => (init.method === 'DELETE' ? undefined : [{ ticket: 'ENG-1', user_name: 'Noa' }]))
    const b = new CloudBackend('https://x.supabase.co', 'k'.repeat(20))
    expect(await b.listClaims()).toEqual([{ ticket: 'ENG-1', user: 'Noa' }])
    await b.releaseClaims({ ticket: 'acme/app#1' })
    await b.releaseClaims({ session: 's1' })
    await b.releaseClaims({})
    expect(seen.slice(1).map((c) => c.url.search)).toEqual(['?ticket=eq.acme%2Fapp%231', '?session=eq.s1'])
  })

  it('lists and restores replaced versions on a team server', async () => {
    const seen = fakeFetch((u) => (u.pathname === '/v1/versions' ? [] : { ok: true }))
    const b = new SelfHostedBackend('http://team.test', 'x'.repeat(20))
    expect(await b.listVersions()).toEqual([])
    await b.restoreVersion('tool', 'v1')
    expect(JSON.parse(String(seen[1].init.body))).toEqual({ kind: 'tool', id: 'v1' })
  })

  it('asks a team server for an agent token', async () => {
    const seen = fakeFetch(() => ({ token: 'agent_abc' }))
    expect(await new SelfHostedBackend('http://team.test', 'x'.repeat(20)).agentToken('Amit')).toEqual({ token: 'agent_abc' })
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ name: 'Amit' })
  })

  it('has no ticket holders for Personal, and releasing there does nothing', async () => {
    const teams = new Teams(dir())
    expect(await teams.ticketHolders()).toEqual([])
    await expect(teams.get(PERSONAL).releaseClaims('s')).resolves.toBeUndefined()
  })
})

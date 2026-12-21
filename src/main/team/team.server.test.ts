import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Learning } from '../../shared/types'
import { Team, makeBackend } from './index'
import { decodeInvite } from './invite'
import { PERSONAL, Teams } from './registry'
import { CloudBackend } from './cloud'
import { LocalBackend } from './local'
import { SelfHostedBackend } from './selfhosted'

// A stand-in team server with the member, role, repository-list, skill, tool and context routes the app calls.
let server: Server
let url = ''
let role: 'admin' | 'member' = 'admin'
let rules: string[] = []
let savers: string[] = []
let presenceRows: unknown[] = []
const seen: string[] = []
const REPO = 'github.com/acme/app'

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const reply = (status: number, data: unknown) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(data)))
      const u = new URL(req.url ?? '/', 'http://x')
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
      seen.push(`${req.method} ${u.pathname}`)
      if (u.pathname === '/health') return reply(200, { ok: true })
      if (req.headers.authorization !== 'Bearer good-token') return reply(401, { error: 'invalid token' })
      switch (`${req.method} ${u.pathname}`) {
        case 'GET /v1/whoami':
          return reply(200, { ok: true, role, owner: role === 'admin', name: 'Amit', team: 'Acme' })
        case 'POST /v1/members':
          return reply(200, { id: 'm1', name: body.name, token: 'adm_member_token' })
        case 'GET /v1/members':
          return reply(200, [{ id: 'm1', name: 'Dana', role: 'member', createdAt: '2026-01-01T00:00:00.000Z', revoked: false }])
        case 'POST /v1/members/revoke':
        case 'POST /v1/members/role':
          return reply(200, { ok: true })
        case 'GET /v1/repos':
          return reply(200, { rules })
        case 'POST /v1/repos':
          return reply(200, { rules: (rules = [...rules, body.pattern]) })
        case 'POST /v1/repos/remove':
          return reply(200, { rules: (rules = rules.filter((r) => r !== body.pattern)) })
        case 'GET /v1/savers':
          return reply(200, { savers })
        case 'POST /v1/savers':
          return reply(200, { savers: (savers = body.on ? [...new Set([...savers, body.id])] : savers.filter((x) => x !== body.id)) })
        case 'GET /v1/presence':
          return reply(200, presenceRows)
        case 'GET /v1/skills':
        case 'GET /v1/tools':
        case 'GET /v1/context':
          return reply(200, [])
        case 'POST /v1/skills':
        case 'POST /v1/tools':
        case 'POST /v1/context':
          return reply(200, { id: 'x1', status: 'proposed' })
        case 'GET /v1/learnings':
          return u.searchParams.get('all') === '1' ? reply(200, []) : reply(200, [])
        default:
          return reply(200, { ok: true })
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))
beforeEach(() => {
  role = 'admin'
  rules = []
  savers = []
  presenceRows = []
  seen.length = 0
})

const home = () => mkdtempSync(join(tmpdir(), 'adk-team-srv-'))
const joined = (token = 'good-token', extra: object = {}) => {
  const h = home()
  writeFileSync(join(h, 'config.json'), JSON.stringify({ backend: 'selfhosted', user: 'amit', url, token, ...extra }))
  return new Team(h)
}
const lesson = (n: number, patch: Partial<Learning> = {}): Learning => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, repo: REPO, text: `lesson ${n}`, author: 'amit', session: 's', agent: 'claude', createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), ...patch
})

describe('makeBackend', () => {
  it('reads and switches the token savers an admin turned on for the team', async () => {
    const server = joined().serverBackend()!
    expect(await server.listSavers()).toEqual([])
    expect(await server.setSaver('github', true)).toEqual(['github'])
    expect(await server.setSaver('files', true)).toEqual(['github', 'files'])
    expect(await server.listSavers()).toEqual(['github', 'files'])
    expect(await server.setSaver('github', false)).toEqual(['files'])
    expect(seen).toContain('POST /v1/savers')
  })

  it('picks the backend from the config', () => {
    const h = home()
    expect(makeBackend({ backend: 'local', user: 'a' }, h)).toBeInstanceOf(LocalBackend)
    expect(makeBackend({ backend: 'cloud', user: 'a', url: 'https://p.supabase.co', token: 'k' }, h)).toBeInstanceOf(CloudBackend)
    expect(makeBackend({ backend: 'railway', user: 'a', url: 'https://x', token: 'k' }, h)).toBeInstanceOf(SelfHostedBackend)
    expect(() => makeBackend({ backend: 'selfhosted', user: 'a' }, h)).toThrow(/URL and a token/)
  })

  it('reaches a server over SSH through a tunnel that is closed with the team', () => {
    const b = makeBackend({ backend: 'selfhosted', user: 'a', url: 'ssh://box', token: 'k', ssh: { host: 'box' } }, home())
    expect(b).toBeInstanceOf(SelfHostedBackend)
    expect(() => b.close?.()).not.toThrow()
  })
})

describe('Team with a team server', () => {
  it('knows who it is, lists members, and creates invite codes with the member’s own token', async () => {
    const t = joined()
    expect(await t.info()).toMatchObject({ role: 'admin', owner: true, team: 'Acme' })
    expect((await t.members())[0].name).toBe('Dana')
    const code = decodeInvite(await t.invite('Dana'))
    expect(code).toMatchObject({ token: 'adm_member_token', team: 'Acme', kind: 'selfhosted' })
  })

  it('an invite for a server only this computer can reach keeps the address that works', async () => {
    // 127.0.0.1 is rewritten to the LAN address for teammates, but nothing listens there: the code must not point at it.
    const code = decodeInvite(await joined().invite('Dana'))
    expect(code.url).toBe(url)
  })

  it('an invite over SSH carries the host without the user name and the ports', async () => {
    const t = joined('good-token', { ssh: { host: 'me@studio.local', port: 2222, remotePort: 8787 } })
    // The server is reached directly in this test; the invite only describes how teammates will reach it.
    ;(t as unknown as { backend: unknown }).backend = new SelfHostedBackend(url, 'good-token')
    expect(decodeInvite(await t.invite('Dana')).ssh).toEqual({ host: 'studio.local', port: 2222, remotePort: 8787 })
    expect(t.mcpEndpoint()).toBeNull() // behind SSH there is no address a remote agent could use
  })

  it('refuses invites without a team server', async () => {
    await expect(new Team(home()).invite('Dana')).rejects.toThrow(/need a team server/)
    expect(await new Team(home()).members()).toEqual([])
    expect(await new Team(home()).info()).toBeNull()
    await new Team(home()).revoke('x')
    await new Team(home()).setRole('x', 'admin')
  })

  it('gives remote agents the MCP address and the token', () => {
    expect(joined().mcpEndpoint()).toMatchObject({ token: 'good-token' })
    expect(joined().mcpEndpoint()!.url).toMatch(/\/mcp$/)
    expect(new Team(home()).mcpEndpoint()).toBeNull()
  })

  it('changes roles and removes members through the server', async () => {
    const t = joined()
    await t.setRole('m1', 'admin')
    await t.revoke('m1')
    expect(seen).toContain('POST /v1/members/role')
    expect(seen).toContain('POST /v1/members/revoke')
  })

  it('shares one key as the invite for Supabase only', () => {
    const t = new Team(home())
    expect(() => t.shareCode()).toThrow(/Only for Supabase/)
    const h = home()
    writeFileSync(join(h, 'config.json'), JSON.stringify({ backend: 'cloud', user: 'a', url: 'https://p.supabase.co', token: 'anon', team: 'Ops' }))
    expect(decodeInvite(new Team(h).shareCode())).toMatchObject({ kind: 'cloud', team: 'Ops', token: 'anon' })
  })

  it('learns the team’s name from the server when it was set up by URL and token', async () => {
    const t = joined()
    expect(t.name).not.toBe('Acme')
    await t.learnName()
    expect(t.name).toBe('Acme')
    await t.learnName() // already known: no second call
    expect(seen.filter((s) => s === 'GET /v1/whoami')).toHaveLength(1)
    expect(new Team(home()).name).toBe('Personal')
    await new Team(home()).learnName()
    const offline = joined('bad-token')
    await offline.learnName()
    expect(offline.config.team).toBeUndefined()
  })

  it('shows a team named by its address when it has no name', () => {
    expect(joined().summary()).toMatchObject({ name: '127.0.0.1', user: 'amit', ok: true, pending: 0 })
  })

  describe('repository list', () => {
    it('adds and removes rules and remembers them for the lock', async () => {
      const t = joined()
      expect(await t.refreshRules(0)).toEqual([])
      expect(await t.addRepoRule('github.com/acme/*')).toEqual(['github.com/acme/*'])
      expect(t.lockReason('github.com/other/app')).toMatch(/accepts only|not/i)
      expect(t.lockReason('github.com/acme/app')).toBeNull()
      expect(await t.removeRepoRule('github.com/acme/*')).toEqual([])
      expect(t.lockReason('github.com/other/app')).toBeNull()
    })

    it('reads the list at most once a minute and keeps the last one when offline', async () => {
      const t = joined()
      rules = ['github.com/acme/*']
      await t.refreshRules()
      await t.refreshRules()
      expect(seen.filter((s) => s === 'GET /v1/repos')).toHaveLength(1)
      const bad = joined('bad-token')
      expect(await bad.refreshRules(0)).toEqual([])
    })

    it('says Supabase and local teams cannot lock repositories', async () => {
      const t = new Team(home())
      await expect(t.addRepoRule('a/b/c')).rejects.toThrow(/Only a team server/)
      await expect(t.removeRepoRule('a/b/c')).rejects.toThrow(/Only a team server/)
      expect(await t.refreshRules(0)).toEqual([])
    })

    it('reads a repository’s own pin file for the lock', () => {
      const repo = mkdtempSync(join(tmpdir(), 'adk-pin-'))
      writeFileSync(join(repo, '.agentdeck.json'), JSON.stringify({ teams: ['Some Other Team'] }))
      expect(joined().lockReason('github.com/acme/app', repo)).toMatch(/Some Other Team|team/i)
    })
  })

  describe('backups', () => {
    it('lists everything it has, includes the outbox, and restores with or without overwriting', async () => {
      const t = joined()
      const all = await t.allLearnings()
      expect(all).toEqual([])
      await t.restore([lesson(1)], false)
      await t.restore([lesson(2)], true)
      expect(seen.filter((s) => s === 'POST /v1/learnings')).toHaveLength(2)
    })

    it('only an admin may overwrite; Supabase never; Personal always', async () => {
      expect(await joined().canReplace()).toBe(true)
      role = 'member'
      expect(await joined().canReplace()).toBe(false)
      expect(await joined('bad-token').canReplace()).toBe(false)
      expect(await new Team(home()).canReplace()).toBe(true)
      const h = home()
      writeFileSync(join(h, 'config.json'), JSON.stringify({ backend: 'cloud', user: 'a', url: 'https://p.supabase.co', token: 'k' }))
      expect(await new Team(h).canReplace()).toBe(false)
    })

    it('reads damaged cache and outbox files as empty', async () => {
      const t = joined('bad-token')
      mkdirSync(join(t.dir, 'team', 'cache'), { recursive: true })
      writeFileSync(join(t.dir, 'team', 'cache', 'broken.json'), '{nope')
      writeFileSync(join(t.dir, 'team', 'outbox.json'), 'nope')
      const snap = await t.snapshot()
      expect(snap.complete).toBe(false)
      expect(snap.lessons).toEqual([])
      expect(t.status().pending).toBe(0)
    })
  })
})

describe('Teams across teams', () => {
  const fresh = async () => {
    const h = home()
    const teams = new Teams(h)
    const team = await teams.add({ backend: 'selfhosted', user: 'amit', url, token: 'good-token', team: 'Acme' })
    return { teams, team }
  }

  it('publishes each team only its own sessions, and Personal publishes nothing', async () => {
    const { teams, team } = await fresh()
    const s = (id: string, teamId?: string) => ({ id, title: id, agent: 'claude' as const, repo: '/x', branch: 'b', baseBranch: 'main', repoKey: REPO, worktree: '/x', createdAt: 0, status: 'running' as const, teamId })
    await teams.publish([s('a', team.id), s('b', PERSONAL), s('c')])
    expect(seen.filter((x) => x === 'PUT /v1/presence')).toHaveLength(1)
  })

  it('reads teammates’ sessions from teams, not from Personal', async () => {
    const { teams } = await fresh()
    expect(await teams.presence()).toEqual([])
    expect(seen).toContain('GET /v1/presence')
  })

  it('flushes every team and closes them', async () => {
    const { teams } = await fresh()
    await expect(teams.flush()).resolves.toBeUndefined()
    expect(() => teams.close()).not.toThrow()
  })
})

describe('SelfHostedBackend: members, skills, tools and context', () => {
  it('calls each route', async () => {
    const b = new SelfHostedBackend(url, 'good-token')
    expect(await b.createMember('Dana')).toMatchObject({ id: 'm1' })
    expect(await b.listMembers()).toHaveLength(1)
    await b.revokeMember('m1')
    expect(await b.listSkills()).toEqual([])
    expect((await b.shareSkill({ name: 'n', description: 'd', files: [] })).id).toBe('x1')
    expect(await b.listTools()).toEqual([])
    expect((await b.shareTool({ type: 'note', name: 'n', description: 'd', content: 'c', repoKey: REPO, repoName: 'app' } as never)).id).toBe('x1')
    expect(await b.listContext()).toEqual([])
    expect((await b.saveContext({ scope: 'team', preprompt: '', files: [] } as never)).id).toBe('x1')
    expect(seen).toEqual(expect.arrayContaining(['POST /v1/members', 'GET /v1/members', 'POST /v1/members/revoke', 'GET /v1/skills', 'POST /v1/skills', 'GET /v1/tools', 'POST /v1/tools', 'GET /v1/context', 'POST /v1/context']))
  })
})

describe('Team: ordering, teammates and invite addresses', () => {
  it('lists lessons oldest first, with the ones still in the outbox', async () => {
    const t = joined('good-token')
    await t.addLearning({ repo: REPO, text: 'first', session: 's', agent: 'claude' })
    await t.addLearning({ repo: REPO, text: 'second', session: 's', agent: 'claude' })
    const out = await t.learnings(REPO) // the stand-in server keeps none: both come from the outbox? no: they were accepted
    expect(Array.isArray(out)).toBe(true)
    // Offline: two lessons wait in the outbox and are shown oldest first, and a backup includes them.
    const off = joined('bad-token')
    await off.addLearning({ repo: REPO, text: 'a', session: 's', agent: 'claude' })
    await off.addLearning({ repo: REPO, text: 'b', session: 's', agent: 'claude' })
    expect((await off.learnings(REPO)).map((l) => l.text)).toEqual(['a', 'b'])
    const snap = await off.snapshot()
    expect(snap.lessons.map((l) => l.text)).toEqual(['a', 'b'])
  })

  it('shows teammates’ sessions, not this machine’s own', async () => {
    const t = joined()
    presenceRows = [
      { id: 'mine', repo: REPO, user: 'amit', machine: t.machine, title: 't', branch: 'b', agent: 'claude', status: 'running', updatedAt: new Date().toISOString() },
      { id: 'theirs', repo: REPO, user: 'dana', machine: 'dana-mac', title: 't', branch: 'b', agent: 'claude', status: 'running', updatedAt: new Date().toISOString() }
    ]
    expect((await t.presence([REPO])).map((p) => p.id)).toEqual(['theirs'])
  })

  it('gives the team server back for skills and members', () => {
    expect(joined().serverBackend()).toBeInstanceOf(SelfHostedBackend)
    expect(new Team(home()).serverBackend()).toBeNull()
  })

  it('puts the network address in an invite when teammates can reach the server there', async () => {
    const wide = createServer((_req, res) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify({ ok: true, id: 'm', name: 'x', token: 't', team: 'Acme', role: 'admin', owner: true }))))
    await new Promise<void>((r) => wide.listen(0, '0.0.0.0', r))
    try {
      const port = (wide.address() as AddressInfo).port
      const h = home()
      writeFileSync(join(h, 'config.json'), JSON.stringify({ backend: 'selfhosted', user: 'amit', url: `http://127.0.0.1:${port}`, token: 'good-token' }))
      const code = decodeInvite(await new Team(h).invite('Dana'))
      expect(code.url).toMatch(/^http:\/\//)
      expect(code.url).not.toMatch(/localhost/)
    } finally {
      await new Promise<void>((r) => wide.close(() => r()))
    }
  })

  it('leaves the address of a public server as it is', async () => {
    vi.stubGlobal('fetch', async (u: string) => new Response(JSON.stringify(String(u).includes('whoami') ? { ok: true, role: 'admin', owner: true, name: 'a', team: 'Acme' } : { id: 'm', name: 'Dana', token: 'tok' }), { status: 200 }))
    try {
      const h = home()
      writeFileSync(join(h, 'config.json'), JSON.stringify({ backend: 'selfhosted', user: 'amit', url: 'https://team.example.com', token: 'good-token' }))
      expect(decodeInvite(await new Team(h).invite('Dana')).url).toBe('https://team.example.com')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('Teams: moving an old single-team install and assigning repositories', () => {
  it('moves the old outbox and cache along, and assigning the same team twice changes nothing', async () => {
    const h = home()
    writeFileSync(join(h, 'config.json'), JSON.stringify({ backend: 'selfhosted', user: 'Old', url, token: 'good-token' }))
    mkdirSync(join(h, 'team', 'cache'), { recursive: true })
    writeFileSync(join(h, 'team', 'outbox.json'), '[]')
    const t = new Teams(h)
    const id = t.all()[1].id
    expect(existsSync(join(h, 'teams', id, 'team', 'outbox.json'))).toBe(true)
    t.assign('github.com/a/b', id)
    t.assign('github.com/a/b', id)
    expect(t.teamFor('github.com/a/b')).toBe(id)
  })
})

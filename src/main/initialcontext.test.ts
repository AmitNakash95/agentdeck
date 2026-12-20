import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ContextEntry } from '../shared/types'
import { InitialContext, type ContextServer } from './initialcontext'
import type { Team } from './team'

let root: string
let ctx: InitialContext
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agentdeck-initial-'))
  ctx = new InitialContext(join(root, 'initial'))
})

const SHOP = 'github.com/acme/shop'

describe('a team without a server', () => {
  it('keeps a set per scope on this computer, replacing the earlier one', () => {
    ctx.saveLocal('personal', 'team', { prompt: 'one' }, 'me')
    ctx.saveLocal('personal', 'team', { prompt: 'two' }, 'me')
    ctx.saveLocal('personal', 'GitHub.com/Acme/Shop', { prompt: 'shop' }, 'me')
    expect(ctx.entries('personal')).toHaveLength(2)
    expect(ctx.get('personal', 'team')?.prompt).toBe('two')
    expect(ctx.get('personal', SHOP)?.prompt).toBe('shop')
    expect(ctx.get('other', SHOP)).toBeUndefined()
  })

  it('checks what it saves', () => {
    expect(() => ctx.saveLocal('personal', 'team', { prompt: 'a'.repeat(20_001) }, 'me')).toThrow(/limit/)
    expect(() => ctx.saveLocal('personal', 'not a project', { prompt: 'x' }, 'me')).toThrow(/host\/owner\/name/)
    expect(ctx.entries('personal')).toEqual([])
  })

  it('removes a set by id and forgets a team', () => {
    const e = ctx.saveLocal('t1', 'team', { prompt: 'x' }, 'me')
    ctx.removeLocal('t1', e.id)
    expect(ctx.entries('t1')).toEqual([])
    ctx.saveLocal('t1', 'team', { prompt: 'x' }, 'me')
    ctx.forget('t1')
    expect(ctx.entries('t1')).toEqual([])
  })

  it('refuses a team id that is a path', () => {
    expect(() => ctx.saveLocal('../evil', 'team', { prompt: 'x' }, 'me')).toThrow(/team id/)
  })

  it('is empty, not broken, when its file is damaged', () => {
    writeFileSync(join(root, 'initial', 'personal.json'), '{not json')
    expect(ctx.entries('personal')).toEqual([])
  })

  it('keeps its file private', () => {
    ctx.saveLocal('personal', 'team', { prompt: 'x' }, 'me')
    if (process.platform !== 'win32') expect(statSync(join(root, 'initial', 'personal.json')).mode & 0o077).toBe(0)
  })
})

describe('what a session receives', () => {
  beforeEach(() => {
    ctx.saveLocal('t1', 'team', { prompt: 'Team rules.', files: [{ name: 'style.md', content: '# Style' }] }, 'me')
    ctx.saveLocal('t1', SHOP, { prompt: 'Shop rules.', files: [{ name: 'style.md', content: '# Shop style' }] }, 'me')
  })

  it('is the team’s set, then the project’s', () => {
    const p = ctx.preview('t1', 'Acme', SHOP)
    expect(p.layers.map((l) => l.label)).toEqual(['Team Acme', `Project ${SHOP}`])
    expect(p.text.indexOf('Team rules.')).toBeLessThan(p.text.indexOf('Shop rules.'))
  })

  it('is only the team’s on a project without a set, and only the team’s when previewing the team', () => {
    expect(ctx.preview('t1', 'Acme', 'github.com/acme/other').layers).toHaveLength(1)
    expect(ctx.preview('t1', 'Acme', 'team').layers.map((l) => l.label)).toEqual(['Team Acme'])
  })

  it('is nothing for a team with no sets', () => {
    expect(ctx.preview('t2', 'Other', SHOP)).toMatchObject({ text: '', layers: [] })
  })

  it('replaces the team’s set when the project says so', () => {
    ctx.saveLocal('t1', SHOP, { prompt: 'Alone.', mode: 'replace' }, 'me')
    expect(ctx.preview('t1', 'Acme', SHOP).layers.map((l) => l.label)).toEqual([`Project ${SHOP}`])
  })

  it('writes the document and copies the files into the session folder', () => {
    const dir = join(root, 'wt', '.agentdeck')
    mkdirSync(dir, { recursive: true })
    expect(ctx.deliver('t1', 'Acme', SHOP, dir)).toBe(true)
    expect(readFileSync(join(dir, 'INITIAL-CONTEXT.md'), 'utf8')).toContain('Team rules.')
    expect(readFileSync(join(dir, 'initial', 'team', 'style.md'), 'utf8')).toBe('# Style')
    expect(readFileSync(join(dir, 'initial', 'project', 'style.md'), 'utf8')).toBe('# Shop style')
  })

  it('never makes a file executable', () => {
    const dir = join(root, 'wt', '.agentdeck')
    mkdirSync(dir, { recursive: true })
    ctx.saveLocal('t1', 'team', { prompt: 'x', files: [{ name: 'run.sh', content: '#!/bin/sh\necho hi\n' }] }, 'me')
    ctx.deliver('t1', 'Acme', SHOP, dir)
    if (process.platform !== 'win32') expect(statSync(join(dir, 'initial', 'team', 'run.sh')).mode & 0o111).toBe(0)
  })

  it('leaves the repository’s own files and the other context files alone', () => {
    const dir = join(root, 'wt', '.agentdeck')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'LEARNINGS.md'), 'lessons')
    ctx.deliver('t1', 'Acme', SHOP, dir)
    expect(readFileSync(join(dir, 'LEARNINGS.md'), 'utf8')).toBe('lessons')
    expect(readdirSync(dir).sort()).toEqual(['INITIAL-CONTEXT.md', 'LEARNINGS.md', 'initial'])
  })

  it('picks up changes on the next start and drops files that are gone', () => {
    const dir = join(root, 'wt', '.agentdeck')
    mkdirSync(dir, { recursive: true })
    ctx.deliver('t1', 'Acme', SHOP, dir)
    ctx.saveLocal('t1', SHOP, { prompt: 'New shop rules.' }, 'me')
    ctx.deliver('t1', 'Acme', SHOP, dir)
    expect(readFileSync(join(dir, 'INITIAL-CONTEXT.md'), 'utf8')).toContain('New shop rules.')
    expect(existsSync(join(dir, 'initial', 'project'))).toBe(false)
  })

  it('removes what an earlier start left when there is no context any more', () => {
    const dir = join(root, 'wt', '.agentdeck')
    mkdirSync(dir, { recursive: true })
    ctx.deliver('t1', 'Acme', SHOP, dir)
    expect(ctx.deliver('t2', 'Other', SHOP, dir)).toBe(false)
    expect(existsSync(join(dir, 'INITIAL-CONTEXT.md'))).toBe(false)
    expect(existsSync(join(dir, 'initial'))).toBe(false)
  })

  it('does not follow a link planted at the files folder', () => {
    const dir = join(root, 'wt', '.agentdeck')
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(dir, { recursive: true })
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'keep.txt'), 'keep')
    symlinkSync(elsewhere, join(dir, 'initial'), 'dir')
    ctx.deliver('t1', 'Acme', SHOP, dir)
    expect(readFileSync(join(elsewhere, 'keep.txt'), 'utf8')).toBe('keep')
    expect(readdirSync(elsewhere)).toEqual(['keep.txt'])
  })
})

// A team server, as far as initial context goes.
function fakeTeam(over: { rows?: ContextEntry[]; role?: 'admin' | 'member'; fail?: string; backend?: 'local' | 'selfhosted'; server?: boolean } = {}) {
  const calls: string[] = []
  const rows = over.rows ?? []
  const server: ContextServer = {
    listContext: async () => {
      calls.push('list')
      if (over.fail) throw new Error(over.fail)
      return rows
    },
    saveContext: async (s) => (calls.push(`save ${s.scope} ${s.prompt}`), { id: 'new', status: over.role === 'admin' ? 'approved' : 'proposed' }),
    decideContext: async (id, approve) => void calls.push(`decide ${id} ${approve}`),
    removeContext: async (id) => void calls.push(`remove ${id}`)
  }
  const team = {
    id: 'srv',
    name: 'Acme',
    config: { backend: over.backend ?? 'selfhosted', user: 'ann' },
    serverBackend: () => (over.server === false ? null : server),
    info: async () => ({ role: over.role ?? 'member' })
  } as unknown as Team
  return { team, calls }
}
const row = (scope: string, status: ContextEntry['status'], prompt = 'p', id = scope + status): ContextEntry => ({ scope, id, status, prompt, mode: 'extend', files: [], author: 'bob', updatedAt: '2026-01-01T00:00:00Z' })

describe('a team server', () => {
  it('keeps a copy of the approved sets, not the proposals, for when it cannot be reached', async () => {
    const { team } = fakeTeam({ rows: [row('team', 'approved', 'Shared'), row(SHOP, 'proposed', 'Maybe')] })
    await ctx.sync(team)
    expect(ctx.get('srv', 'team')?.prompt).toBe('Shared')
    expect(ctx.get('srv', SHOP)).toBeUndefined()
    const offline = fakeTeam({ fail: 'Cannot reach' })
    await ctx.sync(offline.team)
    expect(ctx.get('srv', 'team')?.prompt).toBe('Shared')
  })

  it('asks the server at most once per interval when starting sessions', async () => {
    const { team, calls } = fakeTeam({ rows: [row('team', 'approved')] })
    await ctx.sync(team, 30_000)
    await ctx.sync(team, 30_000)
    expect(calls.filter((c) => c === 'list')).toHaveLength(1)
  })

  it('does nothing for a team without a server', async () => {
    const { team, calls } = fakeTeam({ server: false })
    await ctx.sync(team)
    expect(calls).toEqual([])
  })

  it('sends a save to the server, not to disk', async () => {
    const { team, calls } = fakeTeam({ role: 'member' })
    await ctx.save(team, 'GitHub.com/Acme/Shop', { prompt: 'Use tabs' }, 'ann')
    expect(calls).toContain(`save ${SHOP} Use tabs`)
    expect(ctx.entries('srv')).toEqual([])
  })

  it('refuses a set over the limits before it reaches the server', async () => {
    const { team, calls } = fakeTeam()
    await expect(ctx.save(team, 'team', { prompt: 'a'.repeat(20_001) }, 'ann')).rejects.toThrow(/limit/)
    expect(calls).toEqual([])
  })

  it('shows the admin every proposal and tells who may approve', async () => {
    const { team } = fakeTeam({ role: 'admin', rows: [row('team', 'approved'), row(SHOP, 'proposed')] })
    const [v] = await ctx.view([team], () => ['github.com/acme/api'])
    expect(v).toMatchObject({ teamId: 'srv', shared: true, admin: true, personal: false })
    expect(v.entries).toHaveLength(2)
    expect(v.repos).toEqual(['github.com/acme/api', SHOP])
  })

  it('shows a member the same, without the right to approve', async () => {
    const { team } = fakeTeam({ role: 'member', rows: [row('team', 'approved')] })
    expect((await ctx.view([team], () => []))[0].admin).toBe(false)
  })

  it('says so when the server is older than this feature, and keeps the last copy', async () => {
    ctx.cacheApproved('srv', [row('team', 'approved', 'Last known')])
    const { team } = fakeTeam({ fail: 'x answered 404: not found' })
    const [v] = await ctx.view([team], () => [])
    expect(v.error).toMatch(/older than initial context/)
    expect(v.entries[0].prompt).toBe('Last known')
    expect(v.admin).toBe(false)
  })

  it('passes decisions and removals on, and refreshes its copy', async () => {
    const { team, calls } = fakeTeam({ role: 'admin' })
    await ctx.decide(team, 'abc', true)
    await ctx.remove(team, 'def')
    expect(calls).toEqual(['decide abc true', 'list', 'remove def', 'list'])
  })

  it('cannot approve without a server', async () => {
    await expect(ctx.decide(fakeTeam({ server: false }).team, 'x', true)).rejects.toThrow(/team server/)
  })
})

describe('the Personal team', () => {
  it('is yours to change, and kept here', async () => {
    const { team } = fakeTeam({ backend: 'local', server: false })
    await ctx.save({ ...team, id: 'personal' } as Team, 'team', { prompt: 'Mine' }, 'ann')
    const [v] = await ctx.view([{ ...team, id: 'personal' } as Team], () => [])
    expect(v).toMatchObject({ personal: true, shared: false, admin: true })
    expect(v.entries[0].prompt).toBe('Mine')
  })
})

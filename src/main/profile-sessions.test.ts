import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Session } from '../shared/types'
import { Orchestrator, type Host } from './orchestrator'
import { ProfileHub } from './profiles'
import { SessionManager } from './sessions'

const temp = () => mkdtempSync(join(tmpdir(), 'profile-sessions-'))
const session = (patch: Partial<Session> = {}) =>
  ({ id: 's1', title: 't', agent: 'claude', repo: '/r', repoKey: 'h/o/r', branch: 'agent/x', baseBranch: 'main', worktree: temp(), status: 'waiting', attention: 'done', teamId: 'personal', ...patch }) as Session

// What a start does with the session's profile, on a bare manager.
async function manager(input: object, addAgent = vi.fn(async (_s: Session, id: string) => `agent-${id}`)) {
  const dir = temp()
  const hub = new ProfileHub(join(dir, 'p.json'), join(dir, 'runs'), () => null)
  const p = await hub.save(input)
  const s = session({ profile: { id: p.id, name: 'old name' } })
  const said: string[] = []
  const m = Object.create(SessionManager.prototype) as any
  Object.assign(m, { profiles: { hub, addAgent }, notes: new Map(), emit: (_: string, __: string, text: string) => said.push(text), changed: () => {} })
  return { dir, hub, p, s, said, apply: () => m.applyProfile(s) as Promise<{ flags: string } | undefined | null> }
}

describe('a session’s profile, on every start', () => {
  it('is read afresh: name, check command and agents', async () => {
    const t = await manager({ title: 'Backend', check: 'npm test', agents: ['a1'] })
    expect((await t.apply())!.flags).toContain('--append-system-prompt-file')
    expect(t.s.profile).toEqual({ id: t.p.id, name: 'Backend' })
    expect(t.s.profileCheck).toBe('npm test')
    expect(readFileSync(join(t.dir, 'runs', 's1', 'instructions.md'), 'utf8')).toContain('agent-a1')
    await t.hub.save({ ...t.p, check: '' })
    await t.apply()
    expect(t.s.profileCheck).toBeUndefined()
  })

  it('says so when an agent of it cannot be added, and still starts', async () => {
    const t = await manager({ title: 'B', agents: ['gone'] }, vi.fn(async () => Promise.reject(new Error('That agent no longer exists.'))))
    expect(await t.apply()).toBeTruthy()
    expect(t.said.join()).toContain('was not added: That agent no longer exists.')
  })

  it('starts without a deleted profile and says so', async () => {
    const t = await manager({ title: 'B', check: 'x' })
    await t.hub.remove(t.p.id)
    t.s.profileCheck = 'x'
    expect(await t.apply()).toBeUndefined()
    expect(t.said.join()).toContain('was deleted')
    expect(t.s.profileCheck).toBeUndefined()
    expect(t.s.profile?.problem).toContain('was deleted')
  })

  it('does not start the agent when the profile cannot be set up', async () => {
    const t = await manager({ title: 'B', deny: ['Read(./.env)'] })
    vi.spyOn(t.hub, 'launch').mockImplementation(() => {
      throw new Error('disk full')
    })
    expect(await t.apply()).toBeNull()
    expect(t.s.status).toBe('exited')
    expect(t.said.join()).toContain('was not started: disk full')
  })

  it('is nothing for other agents', async () => {
    const t = await manager({ title: 'B' })
    t.s.agent = 'codex'
    expect(await t.apply()).toBeUndefined()
  })
})

describe('profiles and parallel work', () => {
  const setup = (sessions: Session[], repoCheck = {}) => {
    const home = temp()
    const create = vi.fn(async (_input: object) => session({ id: 'q1', status: 'running' }))
    const runCheck = vi.fn(async (_command: string) => ({ ok: true, output: '' }))
    const host: Host = { list: () => sessions, isLive: () => true, canTell: () => true, tell: async () => {}, create, changed: () => {}, teamDir: () => home }
    const o = new Orchestrator(host, () => ({ ...DEFAULT_SETTINGS, repoCheck }), { queue: join(home, 'q.json'), history: join(home, 'h.json') }, { changedFiles: async () => ['a.ts'], fingerprint: async () => 'v1', runCheck })
    return { o, create, runCheck }
  }

  it('checks work with the profile’s command instead of the repository’s', async () => {
    const t = setup([session({ profileCheck: 'from-profile' })], { '/r': 'from-repo' })
    await t.o.checks()
    expect(t.runCheck.mock.calls[0][0]).toBe('from-profile')
  })

  it('starts a queued task with its profile', async () => {
    const t = setup([])
    t.o.add([{ repo: '/r', agent: 'claude', title: 'a', prompt: 'a', profile: 'p1' }])
    await t.o.advance()
    expect(t.create.mock.calls[0][0]).toMatchObject({ profile: 'p1' })
  })
})

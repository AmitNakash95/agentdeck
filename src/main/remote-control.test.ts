import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../shared/types'
import { SessionManager } from './sessions'

// The switch itself, on a bare manager: what is typed or restarted, and when.
function manager(patch: Partial<Session> = {}, live = true) {
  const s = { id: 's1', title: 'Fix checkout', agent: 'claude', status: 'waiting', attention: 'done', ...patch } as Session
  const m = Object.create(SessionManager.prototype) as any
  const write = vi.fn()
  const restart = vi.fn(() => Promise.resolve())
  Object.assign(m, { sessions: [s], live: new Map(live ? [['s1', {}]] : []), news: { hasDraft: () => false }, changed: () => {}, write, restart })
  return { m: m as SessionManager, s, write, restart }
}

describe('Remote Control switch', () => {
  it('types /remote-control when the agent is idle', async () => {
    const { m, s, write, restart } = manager()
    await m.setRemoteControl('s1', true)
    expect(write.mock.calls).toEqual([['s1', '/remote-control Fix checkout'], ['s1', '\r']])
    expect(restart).not.toHaveBeenCalled()
    expect(s.remoteControl).toBe(true)
    expect(s.remotePending).toBeUndefined()
  })

  it('restarts to turn it off', async () => {
    const { m, s, write, restart } = manager({ remoteControl: true })
    await m.setRemoteControl('s1', false)
    expect(restart).toHaveBeenCalledWith('s1')
    expect(write).not.toHaveBeenCalled()
    expect(s.remoteControl).toBeUndefined()
  })

  it('waits while the agent works or asks, and a second click takes it back', async () => {
    for (const busy of [{ status: 'running' }, { status: 'waiting', attention: 'input' }] as Partial<Session>[]) {
      const { m, s, write, restart } = manager(busy)
      await m.setRemoteControl('s1', true)
      expect(s.remotePending).toBe(true)
      await m.setRemoteControl('s1', false)
      expect(s.remotePending).toBeUndefined()
      expect(s.remoteControl).toBeUndefined()
      expect(write).not.toHaveBeenCalled()
      expect(restart).not.toHaveBeenCalled()
    }
  })

  it('only remembers it for a stopped agent, and refuses other agents', async () => {
    const { m, s, write } = manager({ status: 'exited' }, false)
    await m.setRemoteControl('s1', true)
    expect(s.remoteControl).toBe(true)
    expect(s.remotePending).toBeUndefined()
    expect(write).not.toHaveBeenCalled()
    await expect(manager({ agent: 'codex' }).m.setRemoteControl('s1', true)).rejects.toThrow('Claude Code')
  })
})

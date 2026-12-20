import { describe, expect, it } from 'vitest'
import type { SessionStatus } from '../shared/types'
import { WRAP_UP, awaitingChoice, stopAgent, type AgentIo, type HandoffPhase } from './handoff'

const times = { finish: 400, wrapUp: 400, exit: 300, settle: 30, poll: 5 }

/** A pretend agent: it answers what it is told, exits on /exit (unless stubborn), and records what it was sent. */
function fakeAgent(opts: { working?: boolean; stubborn?: boolean; dialog?: boolean; silent?: boolean } = {}) {
  let status: SessionStatus = opts.working ? 'running' : 'waiting'
  let live = true
  let screen = opts.dialog ? 'Bash(rm -rf build)\n Do you want to proceed?\n ❯ 1. Yes\n   2. No' : '> '
  const sent: string[] = []
  let typed = ''
  if (opts.working) setTimeout(() => (status = 'waiting'), 50)
  const io: AgentIo = {
    status: () => status,
    live: () => live,
    screen: () => screen,
    write: (d) => {
      sent.push(d)
      if (d === '\x1b') screen += '\n(cancelled)\n> '
      else if (d === '\r') {
        if (typed === '/exit' && !opts.stubborn) setTimeout(() => (live = false), 20)
        else if (typed === WRAP_UP && !opts.silent) {
          status = 'running'
          setTimeout(() => {
            screen += '\nDone: totals fixed. In progress: coupon tests. Next: run npm test.\n'.repeat(3)
            status = 'waiting'
          }, 30)
        }
        typed = ''
      } else typed += d
    },
    kill: async () => {
      sent.push('KILL')
      live = false
    }
  }
  return { io, sent }
}

describe('safe handoff', () => {
  it('lets the agent finish, asks it to wrap up, waits for the answer, then has it exit by itself', async () => {
    const { io, sent } = fakeAgent({ working: true })
    const phases: HandoffPhase[] = []
    expect(await stopAgent('claude', io, { times, onPhase: (p) => phases.push(p) })).toBe('exited')
    expect(phases).toEqual(['finishing', 'wrapping-up', 'exiting'])
    expect(sent).toEqual([WRAP_UP, '\r', '/exit', '\r'])
  })

  it('dismisses a permission prompt instead of answering it', async () => {
    const { io, sent } = fakeAgent({ dialog: true })
    await stopAgent('claude', io, { times })
    expect(sent[0]).toBe('\x1b')
    expect(sent).toContain(WRAP_UP)
  })

  it('stops an agent that will not exit, after the wait', async () => {
    const { io, sent } = fakeAgent({ stubborn: true })
    const phases: HandoffPhase[] = []
    expect(await stopAgent('codex', io, { times, onPhase: (p) => phases.push(p) })).toBe('killed')
    expect(sent).toContain('/quit')
    expect(sent.at(-1)).toBe('KILL')
    expect(phases.at(-1)).toBe('stopping')
  })

  it('moves on when the agent does not answer the wrap-up', async () => {
    const { io, sent } = fakeAgent({ silent: true })
    expect(await stopAgent('claude', io, { times })).toBe('exited')
    expect(sent).toContain('/exit')
  })

  it('stops it right away when asked to, and does nothing to a stopped agent', async () => {
    const { io, sent } = fakeAgent({ working: true })
    expect(await stopAgent('claude', io, { force: true, times })).toBe('killed')
    expect(sent).toEqual(['KILL'])
    expect(await stopAgent('claude', io, { times })).toBe('not-running')
  })

  it('recognizes choice prompts', () => {
    expect(awaitingChoice('\x1b[1mDo you want to make this edit?\x1b[0m\n❯ 1. Yes')).toBe(true)
    expect(awaitingChoice('Overwrite? [y/N] (y/N)')).toBe(true)
    expect(awaitingChoice('> ready for your next message')).toBe(false)
  })
})

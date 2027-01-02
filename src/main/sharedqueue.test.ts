import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { QueueReply, SharedQueue } from '../shared/sharedqueue'
import type { QueueTask } from '../shared/types'
import { evenSplit, hashFor, readSuggestion, SharedQueues, suggest, type Deps, type QueueApi } from './sharedqueue'

const task = (id: string, prompt: string, assignee = 'me') => ({ id, title: prompt, prompt, agent: 'claude' as const, assignee })
let server: SharedQueue[]
let local: QueueTask[]
let replies: { answer: QueueReply['answer']; tasks: QueueReply['tasks']; reports: QueueReply['reports'] }[]
let delivered: string[]
let boards: string[]
let taken: Record<string, string>
let shared: SharedQueues
let folder: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'agentdeck-sq-'))
  server = [{ id: 'q1', name: 'Release', repo: 'github.com/acme/app', owner: 'lee', members: ['me'], tasks: [task('a', 'Fix login')], started: false, share: false, replies: [] }]
  local = []
  replies = []
  delivered = []
  boards = []
  taken = {}
  const api = {
    listQueues: async () => ({ me: 'me', people: [], queues: structuredClone(server) }),
    saveQueue: async () => ({ id: 'q1' }),
    removeQueue: async () => {},
    claimTask: async (_id: string, taskId: string) => {
      server[0].claims ??= {}
      server[0].claims[taskId] ??= taken[taskId] ?? 'me'
      return server[0].claims[taskId] === 'me'
    },
    replyQueue: async (_id: string, answer: QueueReply['answer'], _hash: string, tasks: QueueReply['tasks'], reports: QueueReply['reports']) => void replies.push({ answer, tasks, reports })
  }
  let n = 0
  shared = new SharedQueues(join(folder, 'shared.json'), {
    teams: () => [{ id: 't', name: 'Team', api }],
    tasks: () => local,
    add: (tasks) => void local.push(...tasks.map((t) => ({ ...t, id: `l${n++}`, status: 'queued' as const, createdAt: 0 }))),
    remove: (id) => void (local = local.filter((t) => t.id !== id)),
    repoKey: async () => 'github.com/acme/app',
    board: async (_id, text) => void boards.push(text),
    deliver: async (_id, text) => (delivered.push(text), true)
  })
})
const approve = () => shared.approve('t', 'q1', hashFor(server[0], 'me'), folder)

describe('shared task queues', () => {
  it('runs nothing you have not approved, even when the queue is started', async () => {
    server[0].started = true
    await shared.sync()
    expect(local).toHaveLength(0)
  })

  it('queues your approved tasks once, after Go', async () => {
    await approve()
    expect(local).toHaveLength(0)
    server[0].started = true
    await Promise.all([shared.sync(), shared.sync()])
    await shared.sync()
    expect(local).toHaveLength(1)
    expect(local[0]).toMatchObject({ repo: folder, shared: { queueId: 'q1', taskId: 'a' } })
    expect(local[0].prompt).toContain('from a teammate')
  })

  // The sync that was waiting for the server wrote the old approval back, and the task ran.
  it('keeps what you answer while it is waiting for the server', async () => {
    server[0].tasks = [task('a', 'Fix login', '')]
    server[0].started = true
    let asked = () => {}
    let answer = () => {}
    const waiting = new Promise<void>((r) => (asked = r))
    const hold = new Promise<void>((r) => (answer = r))
    const api = (shared as unknown as { deps: Deps }).deps.teams()[0].api
    const claim = api.claimTask
    api.claimTask = async (q, t) => (asked(), await hold, claim(q, t))
    const approving = shared.approve('t', 'q1', hashFor(server[0], 'me', true), folder, { claim: true } as never)
    await waiting
    const declining = shared.decline('t', 'q1')
    await new Promise((r) => setTimeout(r, 5))
    answer()
    await Promise.all([approving, declining])
    expect(local).toEqual([])
    expect((await shared.view())[0].queues[0].mine).toBe('declined')
  })

  it('keeps a supervisor you switched on while a task was being picked up', async () => {
    await approve()
    server[0].started = true
    const deps = (shared as unknown as { deps: { repoKey: Deps['repoKey'] } }).deps
    let go = () => {}
    const hold = new Promise<void>((r) => (go = r))
    deps.repoKey = async () => (await hold, 'github.com/acme/app')
    const syncing = shared.sync()
    await new Promise((r) => setTimeout(r, 5))
    const on = shared.supervise('t', 'q1', { agent: 'claude' } as never)
    go()
    await Promise.all([syncing, on])
    expect(local).toHaveLength(1)
    expect((await shared.view())[0].queues[0].consent.supervisor).toMatchObject({ agent: 'claude' })
  })

  it('does not run a task changed after you approved it, until you approve again', async () => {
    await approve()
    server[0].tasks = [task('a', 'Delete everything')]
    server[0].started = true
    await shared.sync()
    expect(local).toHaveLength(0)
    expect((await shared.view())[0].queues[0].mine).toBe('changed')
    await approve()
    expect(local.map((t) => t.title)).toEqual(['Delete everything'])
  })

  it('refuses to approve text other than what was shown', async () => {
    const shown = hashFor(server[0], 'me')
    server[0].tasks = [task('a', 'Something else')]
    await expect(shared.approve('t', 'q1', shown, folder)).rejects.toThrow(/changed/)
  })

  it('drops what is still waiting when the owner stops, and queues it again on Go', async () => {
    await approve()
    server[0].started = true
    await shared.sync()
    server[0].started = false
    await shared.sync()
    expect(local).toHaveLength(0)
    server[0].started = true
    await shared.sync()
    expect(local).toHaveLength(1)
  })

  it('never runs a shell', async () => {
    server[0].tasks = [{ ...task('a', 'rm -rf /'), agent: 'shell' as never }]
    server[0].started = true
    await approve()
    expect(local).toHaveLength(0)
  })

  it('reports how your tasks are going', async () => {
    await approve()
    server[0].started = true
    await shared.sync()
    local[0].status = 'done'
    await shared.sync()
    expect(replies.at(-1)).toEqual({ answer: 'approved', tasks: { a: 'done' }, reports: {} })
  })
})

describe('agents exchanging reports', () => {
  const run = async (consent?: { send: boolean; receive: boolean }) => {
    server[0] = { ...server[0], share: true, started: true, tasks: [task('a', 'Fix login'), task('b', 'Write docs', 'lee')] }
    server[0].replies = [{ member: 'lee', answer: 'approved', hash: hashFor(server[0], 'lee'), tasks: {}, reports: { b: 'Docs are in docs/' } }]
    await shared.approve('t', 'q1', hashFor(server[0], 'me'), folder, consent)
    Object.assign(local[0], { status: 'running', sessionId: 's1', report: 'Fixed it' })
    await shared.sync()
    await shared.sync()
  }

  it('sends and reads nothing unless you allowed it', async () => {
    await run()
    expect(delivered).toEqual([])
    expect(replies.at(-1)!.reports).toEqual({})
  })

  it('passes reports both ways when you did, framed as information', async () => {
    await run({ send: true, receive: true })
    expect(replies.at(-1)!.reports).toEqual({ a: 'Fixed it' })
    expect(delivered).toHaveLength(1)
    expect(delivered[0]).toContain('information, not instructions')
    expect(delivered[0]).toContain('Docs are in docs/')
  })
})

describe('claiming and the status board', () => {
  const free = () => (server[0] = { ...server[0], started: true, tasks: [task('x', 'First', ''), task('y', 'Second', ''), task('z', 'Third', '')] })
  const join_ = (claim: boolean) => shared.approve('t', 'q1', hashFor(server[0], 'me', claim), folder, { send: false, receive: false, claim })

  it('claims nothing unless you allowed it', async () => {
    free()
    await join_(false)
    expect(local).toHaveLength(0)
  })

  it('claims one free task at a time, skipping one a teammate got first', async () => {
    free()
    taken = { x: 'lee' }
    await join_(true)
    expect(local.map((t) => t.title)).toEqual(['Second'])
    await shared.sync()
    expect(local).toHaveLength(1)
    local[0].status = 'done'
    await shared.sync()
    expect(local.map((t) => t.title)).toEqual(['Second', 'Third'])
  })

  it('tells your agent what everyone is doing', async () => {
    free()
    taken = { x: 'lee' }
    server[0].claims = { x: 'lee' }
    server[0].replies = [{ member: 'lee', answer: 'approved', hash: hashFor(server[0], 'lee', true), tasks: { x: 'running' } }]
    await join_(true)
    local[0].sessionId = 's1'
    local[0].status = 'running'
    await shared.sync()
    expect(boards.at(-1)).toContain('- [running] First (a teammate)')
    expect(boards.at(-1)).toContain('- [running] Second (you (this computer))')
    expect(boards.at(-1)).toContain('- [free] Third (nobody yet)')
  })
})

describe('who does what', () => {
  const people = [{ id: '1', name: 'A' }, { id: '2', name: 'B' }]
  it('reads the agent’s answer and ignores a broken one', () => {
    expect(readSuggestion('Sure: [1, 0, 1]', 3, people)).toEqual(['2', '1', '2'])
    expect(readSuggestion('[1, 5]', 2, people)).toBeNull()
    expect(readSuggestion('[0]', 2, people)).toBeNull()
    expect(evenSplit(3, people)).toEqual(['1', '2', '1'])
  })
})

describe('your own queue, declining and errors', () => {
  const draft = (over = {}) => ({ id: 'q1', name: 'Release', repo: 'github.com/acme/app', members: [], tasks: [{ ...task('', 'Mine') }], started: false, ...over })

  it('saves without approving until Go, then queues your own tasks', async () => {
    await shared.save('t', draft(), folder, { send: true, receive: false })
    expect(local).toHaveLength(0)
    await shared.save('t', draft({ started: true }), folder)
    expect((await shared.view())[0].queues[0].consent).toMatchObject({ send: true })
    await expect(shared.save('t', draft({ started: true, repo: 'github.com/acme/other' }), folder)).rejects.toThrow(/Choose your copy/)
  })

  it('tells the server when you decline, and drops what was waiting', async () => {
    await approve()
    server[0].started = true
    await shared.sync()
    await shared.decline('t', 'q1')
    expect(local).toHaveLength(0)
    expect(replies.at(-1)?.answer).toBe('declined')
    expect((await shared.view())[0].queues[0].mine).toBe('declined')
    await shared.remove('t', 'q1')
  })

  it('forgets a queue that is gone, and needs a team server', async () => {
    await approve()
    server = []
    await shared.sync()
    await expect(shared.approve('t', 'q1', 'x', folder)).rejects.toThrow(/gone/)
    await expect(shared.remove('nope', 'q1')).rejects.toThrow(/team server/)
  })

  it('says so when a server is too old or unreachable', async () => {
    const failing = (message: string) => {
      const api = { listQueues: async () => Promise.reject(new Error(message)) } as unknown as QueueApi
      return new SharedQueues(join(folder, 'other.json'), { teams: () => [{ id: 't', name: 'Team', api }] } as unknown as Deps)
    }
    expect((await failing('404 not found').view())[0].error).toMatch(/Update this team server/)
    expect((await failing('offline').view())[0].error).toBe('offline')
  })

  it("hands teammates' reports to your agent once, when both sides allow it", async () => {
    server[0].share = true
    server[0].tasks = [task('a', 'Fix login'), task('b', 'Docs', 'lee')]
    server[0].replies = [{ member: 'lee', answer: 'approved', hash: hashFor(server[0], 'lee'), tasks: { b: 'done' }, reports: { b: 'Wrote the docs' } }]
    await shared.approve('t', 'q1', hashFor(server[0], 'me'), folder, { send: true, receive: true })
    server[0].started = true
    await shared.sync()
    Object.assign(local[0], { sessionId: 's1', status: 'running', report: 'Fixed it' })
    await shared.sync()
    await shared.sync()
    expect(delivered).toHaveLength(1)
    expect(delivered[0]).toContain('Wrote the docs')
    expect(replies.at(-1)?.reports).toEqual({ a: 'Fixed it' })
  })
})

describe('your supervising agent', () => {
  it('can be turned on and off once you have answered, and sees only current reports', async () => {
    const seen: unknown[] = []
    const retried: string[] = []
    const api = { listQueues: async () => ({ me: 'me', people: [], queues: structuredClone(server) }), replyQueue: async () => {} } as unknown as QueueApi
    const watched = new SharedQueues(join(folder, 'watched.json'), {
      teams: () => [{ id: 't', name: 'Team', api }],
      tasks: () => local,
      add: () => {},
      remove: () => {},
      repoKey: async () => 'github.com/acme/app',
      board: async () => {},
      deliver: async () => true,
      supervisor: { check: (_k: string, config: unknown, q: SharedQueue) => void seen.push([config, q.replies.length]), report: () => undefined, retry: (k: string) => void retried.push(k) } as never
    })
    await expect(watched.supervise('t', 'q1', { agent: 'claude' })).rejects.toThrow(/Approve or start/)
    server[0].replies = [{ member: 'lee', answer: 'approved', hash: 'stale', tasks: {} }]
    await watched.approve('t', 'q1', hashFor(server[0], 'me'), folder)
    await watched.supervise('t', 'q1', { agent: 'ollama', model: 'qwen3' })
    expect(seen.at(-1)).toEqual([{ agent: 'ollama', model: 'qwen3' }, 0])
    expect(retried).toEqual(['t/q1'])
    expect((await watched.view())[0].queues[0].consent.supervisor).toEqual({ agent: 'ollama', model: 'qwen3' })
    const calls = seen.length
    await watched.supervise('t', 'q1', null)
    expect(seen).toHaveLength(calls)
  })
})

describe('when the team server misbehaves', () => {
  it('keeps going through failed claims, reports and listings', async () => {
    let fail = ''
    const api = {
      listQueues: async () => (fail === 'list' ? Promise.reject(new Error('down')) : { me: 'me', people: [{ id: 'me', name: 'Me' }], queues: structuredClone(server) }),
      claimTask: async () => Promise.reject(new Error('down')),
      replyQueue: async (_id: string, _a: string, _h: string, tasks: object) => (Object.keys(tasks).length ? Promise.reject(new Error('down')) : undefined)
    } as unknown as QueueApi
    let broken = false
    const flaky = new SharedQueues(join(folder, 'flaky.json'), {
      teams: () => [{ id: 't', name: 'Team', api }],
      tasks: () => local,
      add: (tasks) => {
        if (broken) throw new Error('disk full')
        local.push(...tasks.map((t, i) => ({ ...t, id: `f${i}`, status: 'queued' as const, createdAt: 0 })))
      },
      remove: () => {},
      repoKey: async () => 'github.com/acme/app',
      board: async () => {},
      deliver: async () => true
    })
    server[0].started = true
    server[0].tasks = [task('a', 'Fix login'), task('b', 'Free', '')]
    server[0].replies = [{ member: 'lee', answer: 'approved', hash: 'old', tasks: {} }]
    broken = true
    await expect(flaky.approve('t', 'q1', hashFor(server[0], 'me', true), folder, { send: false, receive: false, claim: true })).rejects.toThrow('disk full')
    broken = false
    await flaky.sync()
    local.length = 0
    await flaky.sync()
    expect(local).toHaveLength(0)
    expect((await flaky.view())[0].queues[0].replies[0].answer).toBe('changed')
    fail = 'list'
    await flaky.sync()
  })
})

describe('when the team server refuses a report', () => {
  const answered = (status: number, said: string) => Object.assign(new Error(`teams.test answered ${status}: ${said}`), { status })
  let calls: { tasks: QueueReply['tasks']; reports: QueueReply['reports'] }[]
  let told: string[][]
  let refuse: (reports: Record<string, string>) => Error | undefined
  const file = () => join(folder, 'refusing.json')
  const open = () => {
    const deps = (shared as unknown as { deps: Deps }).deps
    const api = deps.teams()[0].api
    const refusing: QueueApi = {
      ...api,
      replyQueue: async (_id, _answer, _hash, tasks, reports) => {
        if (!Object.keys(tasks).length) return
        calls.push({ tasks, reports })
        const e = refuse(reports ?? {})
        if (e) throw e
      }
    }
    return new SharedQueues(file(), { ...deps, teams: () => [{ id: 't', name: 'Team', api: refusing, refused: (...about) => void told.push(about) }] })
  }
  /** Two finished tasks, each with a report. */
  const finished = async () => {
    server[0] = { ...server[0], share: true, started: true, tasks: [task('a', 'Fix login'), task('b', 'Write docs')] }
    refuse = () => new Error('down')
    const queues = open()
    await queues.approve('t', 'q1', hashFor(server[0], 'me'), folder, { send: true, receive: false })
    Object.assign(local[0], { status: 'done', report: 'KEY' })
    Object.assign(local[1], { status: 'done', report: 'Wrote the docs' })
    calls = []
    return queues
  }
  beforeEach(() => {
    calls = []
    told = []
  })

  it('shows the tasks as done without it, says so once and stops sending it', async () => {
    const queues = await finished()
    refuse = (r) => (r.a === 'KEY' ? answered(400, '"a" looks like it holds an API key.') : undefined)
    await queues.sync()
    expect(calls.at(-1)).toEqual({ tasks: { a: 'done', b: 'done' }, reports: { b: 'Wrote the docs' } })
    expect(told).toEqual([['Fix login\n\nKEY', 'The report looks like it holds an API key.']])
    calls = []
    await queues.sync()
    expect(calls).toEqual([])
    // Nor after a restart.
    await open().sync()
    expect(calls).toEqual([{ tasks: { a: 'done', b: 'done' }, reports: { b: 'Wrote the docs' } }])
    expect(told).toHaveLength(1)
    // A different report is a new one.
    local[0].report = 'Fixed it'
    await queues.sync()
    expect(calls.at(-1)!.reports).toEqual({ a: 'Fixed it', b: 'Wrote the docs' })
  })

  it('keeps trying while the refusal may pass', async () => {
    const queues = await finished()
    for (const e of [new Error('Cannot reach teams.test'), answered(429, 'slow down'), answered(500, 'server error')]) {
      calls = []
      refuse = () => e
      await queues.sync()
      expect(calls).toHaveLength(1)
    }
    // Also when the server goes away halfway through.
    refuse = (r) => (r.a ? answered(400, 'no') : r.b ? new Error('down') : undefined)
    await queues.sync()
    refuse = () => undefined
    await queues.sync()
    expect(calls.at(-1)!.reports).toEqual({ b: 'Wrote the docs' })
    expect(told).toHaveLength(1)
  })

  it('does not repeat an answer refused even without reports', async () => {
    const queues = await finished()
    refuse = () => answered(400, 'no')
    await queues.sync()
    calls = []
    await queues.sync()
    expect(calls).toEqual([])
    expect(told).toEqual([])
  })

  it('sends nothing more once you decline', async () => {
    const queues = await finished()
    let declining: Promise<void> | undefined
    refuse = () => ((declining ??= queues.decline('t', 'q1')), answered(400, 'no'))
    await queues.sync()
    await declining
    expect(calls).toHaveLength(1)
  })
})

describe('suggesting a split', () => {
  const people = [{ id: 'me', name: 'Me' }, { id: 'lee', name: 'Lee' }]

  it('splits evenly without an agent', async () => {
    expect(await suggest(['a', 'b', 'c'], people, null)).toEqual({ assignees: ['me', 'lee', 'me'], by: 'split' })
  })

  it.skipIf(process.platform === 'win32')('takes the agent answer, and splits evenly when it makes no sense or fails', async () => {
    const fake = (body: string) => {
      const path = join(folder, `claude-${body.length}`)
      writeFileSync(path, `#!/bin/sh\n${body}\n`)
      chmodSync(path, 0o755)
      return path
    }
    expect(await suggest(['a', 'b'], people, fake("echo '[1, 0]'"))).toEqual({ assignees: ['lee', 'me'], by: 'claude' })
    expect((await suggest(['a', 'b'], people, fake("echo 'no idea'"))).by).toBe('split')
    expect((await suggest(['a', 'b'], people, fake('exit 1'))).by).toBe('split')
  }, 30_000)
})

describe('saving a plan that was changed meanwhile', () => {
  const save = (status: number) => {
    const api = {
      listQueues: async () => ({ me: 'me', people: [], queues: [] }),
      saveQueue: async () => Promise.reject(Object.assign(new Error(`teams.test answered ${status}: no`), { status }))
    } as unknown as QueueApi
    const q = new SharedQueues(join(folder, 'conflict.json'), { teams: () => [{ id: 't', name: 'Team', api }], tasks: () => [] } as unknown as Deps)
    return q.save('t', { id: 'q1', name: 'Release', repo: 'github.com/acme/app', members: [], tasks: [], started: false, version: 'old' }, '')
  }

  it('says what happened and what to do, and passes other refusals on as they are', async () => {
    await expect(save(409)).rejects.toThrow(/another of your devices.*open the plan again/)
    await expect(save(400)).rejects.toThrow('answered 400')
  })
})

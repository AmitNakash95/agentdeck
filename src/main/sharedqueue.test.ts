import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { QueueReply, SharedQueue } from '../shared/sharedqueue'
import type { QueueTask } from '../shared/types'
import { evenSplit, hashFor, readSuggestion, SharedQueues } from './sharedqueue'

const task = (id: string, prompt: string, assignee = 'me') => ({ id, title: prompt, prompt, agent: 'claude' as const, assignee })
let server: SharedQueue[]
let local: QueueTask[]
let replies: { answer: QueueReply['answer']; tasks: QueueReply['tasks']; reports: QueueReply['reports'] }[]
let delivered: string[]
let shared: SharedQueues
let folder: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'agentdeck-sq-'))
  server = [{ id: 'q1', name: 'Release', repo: 'github.com/acme/app', owner: 'lee', members: ['me'], tasks: [task('a', 'Fix login')], started: false, share: false, replies: [] }]
  local = []
  replies = []
  delivered = []
  const api = {
    listQueues: async () => ({ me: 'me', people: [], queues: structuredClone(server) }),
    saveQueue: async () => ({ id: 'q1' }),
    removeQueue: async () => {},
    replyQueue: async (_id: string, answer: QueueReply['answer'], _hash: string, tasks: QueueReply['tasks'], reports: QueueReply['reports']) => void replies.push({ answer, tasks, reports })
  }
  let n = 0
  shared = new SharedQueues(join(folder, 'shared.json'), {
    teams: () => [{ id: 't', name: 'Team', api }],
    tasks: () => local,
    add: (tasks) => void local.push(...tasks.map((t) => ({ ...t, id: `l${n++}`, status: 'queued' as const, createdAt: 0 }))),
    remove: (id) => void (local = local.filter((t) => t.id !== id)),
    repoKey: async () => 'github.com/acme/app',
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

describe('who does what', () => {
  const people = [{ id: '1', name: 'A' }, { id: '2', name: 'B' }]
  it('reads the agent’s answer and ignores a broken one', () => {
    expect(readSuggestion('Sure: [1, 0, 1]', 3, people)).toEqual(['2', '1', '2'])
    expect(readSuggestion('[1, 5]', 2, people)).toBeNull()
    expect(readSuggestion('[0]', 2, people)).toBeNull()
    expect(evenSplit(3, people)).toEqual(['1', '2', '1'])
  })
})

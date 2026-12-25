import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentDef } from '../shared/agents'
import type { Session } from '../shared/types'
import { AgentHub, claudeReport, type AgentServer } from './agent-hub'

const input = { title: 'QA agent', when: 'Before done', checklist: ['one', 'two'], tools: ['Read'] }
let dir: string
let held: Map<string, AgentDef>
let fail = ''
let answer = ''
const server: AgentServer = {
  listAgents: async () => [...held.values(), { nonsense: true }],
  saveAgent: async (a) => {
    if (fail) throw new Error(fail)
    held.set(a.id, a)
  },
  removeAgent: async (id) => {
    if (fail) throw new Error(fail)
    held.delete(id)
  }
}
const hub = () => new AgentHub(join(dir, 'agents.json'), join(dir, 'runs.json'), { server: (t) => (t === 't1' ? server : null), ask: async () => answer })

const session = (agent: Session['agent'] = 'claude'): Session => {
  const worktree = join(dir, `repo-${agent}`)
  if (!existsSync(worktree)) execFileSync('git', ['init', '-q', worktree])
  return { id: `s-${agent}`, agent, repo: worktree, worktree, repoKey: 'github.com/a/b' } as Session
}
const git = (s: Session, ...args: string[]) => execFileSync('git', ['-C', s.worktree, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]).toString()

const reportLine = (run: string, items: unknown[], role = 'assistant') =>
  JSON.stringify({ message: { role, content: [{ type: 'tool_use', input: { report: `<agentdeck-report run="${run}">${JSON.stringify({ items })}</agentdeck-report>` } }] } })
const project = (s: Session) => join(dir, 'claude', 'projects', s.worktree.replace(/[^a-zA-Z0-9]/g, '-'))
const transcript = (s: Session, main: string, sub?: { text: string; meta: object }) => {
  mkdirSync(join(project(s), 'c1', 'subagents'), { recursive: true })
  writeFileSync(join(project(s), 'c1.jsonl'), main)
  if (sub) {
    writeFileSync(join(project(s), 'c1', 'subagents', 'agent-1.jsonl'), sub.text)
    writeFileSync(join(project(s), 'c1', 'subagents', 'agent-1.meta.json'), JSON.stringify(sub.meta))
  }
}
const all = [{ n: 1, status: 'passed', note: 'a' }, { n: 2, status: 'passed', note: 'b' }]

let config: string | undefined
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentdeck-hub-'))
  held = new Map()
  fail = ''
  config = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
})
afterEach(() => {
  if (config === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = config
})

describe('your agents', () => {
  it('are kept on this computer, across restarts, with no server copy unless asked', async () => {
    const h = hub()
    const a = await h.save(input)
    expect(held.size).toBe(0)
    expect(hub().list()).toEqual([a])
    await expect(h.save(input)).rejects.toThrow(/already have/)
    await h.save({ ...a, when: 'Later' })
    expect(h.get(a.id).when).toBe('Later')
    await h.remove(a.id)
    expect(h.list()).toEqual([])
    expect(() => h.get(a.id)).toThrow(/no longer/)
  })

  it('lets two projects each have one of the same name, and lists what fits a project', async () => {
    const h = hub()
    await h.save({ ...input, project: { key: 'x', name: 'x' } })
    await h.save({ ...input, project: { key: 'y', name: 'y' } })
    await h.save({ ...input, title: 'All' })
    expect(h.forRepo('x').map((a) => a.title)).toEqual(['All', 'QA agent'])
    await expect(h.save(input)).rejects.toThrow(/already have/)
  })

  it('copies to the server when switched on, says when that failed, and removes it when switched off or deleted', async () => {
    const h = hub()
    fail = 'http 404'
    let a = await h.save({ ...input, backupTeam: 't1' })
    expect(a.backupError).toContain('older than agents')
    fail = ''
    await h.sync()
    expect(h.get(a.id).backupError).toBeUndefined()
    expect(held.get(a.id)).not.toHaveProperty('backupError')
    a = await h.save({ ...a, backupTeam: undefined })
    expect(held.size).toBe(0)
    a = await h.save({ ...a, backupTeam: 't1' })
    fail = 'offline'
    await h.remove(a.id)
    expect(held.size).toBe(1)
    fail = ''
    await h.sync()
    expect(held.size).toBe(0)
    expect((await h.save({ ...input, backupTeam: 'gone' })).backupError).toContain('no server')
  })

  it('restores only cleaned server copies that differ, and never doubles a name', async () => {
    const h = hub()
    const a = await h.save({ ...input, backupTeam: 't1' })
    expect(await h.serverCopies('t1')).toEqual([])
    held.set(a.id, { ...held.get(a.id)!, instructions: 'run !`id`', tools: ['Read', 'Evil'] as never })
    const [copy] = await h.serverCopies('t1')
    expect(copy.instructions).toBe('run `id`')
    expect(copy.tools).toEqual(['Read'])
    expect(h.restore([copy], false)).toBe(0)
    expect(h.restore([copy, { bad: true }], true)).toBe(1)
    expect(h.restore([{ ...copy, id: 'other' }], true)).toBe(0)
    expect(h.restore([{ ...input, title: 'New one' }], false)).toBe(1)
    await expect(h.serverCopies('nope')).rejects.toThrow(/no server/)
  })

  it('drafts with the model, asking once, and saves nothing', async () => {
    const h = hub()
    await expect(h.draft(' ', [])).rejects.toThrow(/Describe/)
    answer = '{"questions":["Which?"]}'
    expect(await h.draft('qa', [])).toEqual({ questions: ['Which?'] })
    answer = JSON.stringify({ draft: input })
    expect(await h.draft('qa', [{ question: 'Which?', answer: 'all' }])).toHaveProperty('draft.title', 'QA agent')
    expect(h.list()).toEqual([])
  })
})

describe('calling an agent in a session', () => {
  it('writes its subagent file, keeps it out of git, and rewrites only its own', async () => {
    const h = hub()
    const s = session()
    const a = await h.save(input)
    const { run, message } = await h.start(s, a.id)
    const file = join(s.worktree, '.claude/agents/qa-agent.md')
    expect(readFileSync(file, 'utf8')).toContain('name: qa-agent')
    expect(message).toContain(run.id)
    expect(message).not.toContain('\n')
    expect(git(s, 'status', '--porcelain')).toBe('')
    await h.save({ ...a, when: 'Changed' })
    await h.start(s, a.id)
    expect(readFileSync(file, 'utf8')).toContain('Changed')
    writeFileSync(file, 'mine now')
    await expect(h.start(s, a.id)).rejects.toThrow(/left alone/)
    expect(readFileSync(file, 'utf8')).toBe('mine now')
  })

  it('never touches a file the repository has, a subagent of the same name, or a link out of it', async () => {
    const h = hub()
    const a = await h.save(input)
    const s = session()
    mkdirSync(join(s.worktree, '.claude/agents'), { recursive: true })
    writeFileSync(join(s.worktree, '.claude/agents/other.md'), '---\nname: qa-agent\n---\n')
    await expect(h.start(s, a.id)).rejects.toThrow(/already has a subagent/)
    writeFileSync(join(s.worktree, '.claude/agents/other.md'), '---\nname: other\n---\n')
    writeFileSync(join(s.worktree, '.claude/agents/qa-agent.md'), 'theirs')
    git(s, 'add', '-A')
    git(s, 'commit', '-qm', 'x')
    await expect(h.start(s, a.id)).rejects.toThrow(/left alone/)
    const linked = session('gemini')
    mkdirSync(join(dir, 'outside'))
    symlinkSync(join(dir, 'outside'), join(linked.worktree, '.gemini'))
    await expect(h.start(linked, a.id)).rejects.toThrow(/link/)
    expect(h.runsFor(s.id)).toEqual([])
  })

  it('refuses a shell, and an agent of another project', async () => {
    const h = hub()
    const a = await h.save(input)
    await expect(h.start(session('shell'), a.id)).rejects.toThrow(/no agent/)
    const b = await h.save({ ...input, title: 'B', project: { key: 'zz', name: 'zz' } })
    await expect(h.start(session(), b.id)).rejects.toThrow(/zz only/)
  })

  it('reads the report from the subagent’s own transcript, not the instructions it was given', async () => {
    const h = hub()
    const s = session()
    const a = await h.save(input)
    const { run } = await h.start(s, a.id)
    expect(h.refresh(s, true)[0].state).toBe('waiting')
    transcript(s, '', { text: reportLine(run.id, all, 'user'), meta: { agentType: 'qa-agent' } })
    expect(h.refresh(s, true)[0].state).toBe('waiting')
    transcript(s, '', { text: `{broken agentdeck-report ${run.id}\n${reportLine(run.id, all)}`, meta: { agentType: 'qa-agent' } })
    const [done] = h.refresh(s, true)
    expect(done).toMatchObject({ state: 'passed' })
    expect(done.warning).toBeUndefined()
    expect(hub().runsFor(s.id)[0].state).toBe('passed')
  })

  it('says when the report came from somewhere less direct', () => {
    const s = session()
    const run = { id: 'AD-9', name: 'qa-agent' }
    expect(claudeReport(s.worktree, run)).toBeNull()
    transcript(s, reportLine('AD-9', all))
    expect(claudeReport(s.worktree, run)).toHaveProperty('warning', expect.stringContaining('own agent'))
    transcript(s, '', { text: reportLine('AD-9', all), meta: { agentType: 'general-purpose' } })
    expect(claudeReport(s.worktree, run)).toHaveProperty('warning', expect.stringContaining('general-purpose'))
  })

  it('marks a run with no report as missing, never as done', async () => {
    const h = hub()
    const s = session()
    const a = await h.save(input)
    const { run } = await h.start(s, a.id)
    expect(h.refresh(s, false)[0].state).toBe('missing')
    transcript(s, '', { text: `${run.id} agentdeck-report`, meta: { finished: true } })
    expect(h.refresh(s, true)[0].state).toBe('missing')
    h.drop(run)
    expect(h.runsFor(s.id)).toEqual([])
  })

  it.each(['codex', 'gemini'] as const)('asks %s to leave the report in a file, and says it was passed on', async (cli) => {
    const h = hub()
    const s = session(cli)
    const a = await h.save(input)
    const { run, message } = await h.start(s, a.id)
    expect(existsSync(join(s.worktree, cli === 'codex' ? '.codex/agents/qa-agent.toml' : '.gemini/agents/qa-agent.md'))).toBe(true)
    expect(message).toContain(`.agentdeck-agents/reports/${run.id}.json`)
    mkdirSync(join(s.worktree, '.agentdeck-agents/reports'), { recursive: true })
    writeFileSync(join(s.worktree, `.agentdeck-agents/reports/${run.id}.json`), JSON.stringify({ items: all.slice(0, 1) }))
    expect(h.refresh(s, true)[0]).toMatchObject({ state: 'incomplete', warning: expect.stringContaining('Passed on') })
    expect(git(s, 'status', '--porcelain')).toBe('')
  })
})

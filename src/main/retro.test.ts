import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Vault } from './knowledge/vault'
import { conversation, extractPrompt, readNotes, Retro, type RetroRepo } from './retro'

let dir: string
let repo: RetroRepo
const before = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME }
const report = `The import fails because the CSV has a byte order mark. ${'Strip it before parsing. '.repeat(10)}`

const talk = (cwd: string, ask: string, answer = report) =>
  [
    { type: 'user', cwd, message: { content: ask } },
    { type: 'assistant', cwd, message: { content: [{ type: 'tool_use', name: 'Read' }, { type: 'text', text: answer }] } }
  ].map((l) => JSON.stringify(l)).join('\n')
const transcript = (cwd: string, name: string, body: string) => {
  const folder = join(dir, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${name}.jsonl`), body)
}
const answer = JSON.stringify([
  { title: 'CSV imports need the BOM stripped', type: 'fix', body: 'Excel adds a byte order mark.', tags: ['csv'] },
  { title: 'Ship on Tuesdays', type: 'nonsense', body: 'The team releases on Tuesdays.' },
  { title: '', body: 'no title' }
])

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agentdeck-retro-'))
  process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
  process.env.CODEX_HOME = join(dir, 'codex')
  mkdirSync(join(dir, 'vault'))
  repo = { path: join(dir, 'app'), key: 'github.com/acme/app', worktrees: join(dir, 'trees', 'app'), live: [] }
  transcript(repo.path, 'direct', talk(repo.path, 'Why does the import fail?'))
  transcript(join(repo.worktrees, 'archived'), 'old', talk(join(repo.worktrees, 'archived'), 'When do we release?'))
  // Another repository whose folder starts the same way is not this one.
  transcript(join(`${repo.worktrees}-web`, 'x'), 'other', talk(join(`${repo.worktrees}-web`, 'x'), 'Unrelated'))
})
afterEach(() => {
  process.env.CLAUDE_CONFIG_DIR = before.claude
  process.env.CODEX_HOME = before.codex
  if (before.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR
  if (before.codex === undefined) delete process.env.CODEX_HOME
})

const make = (ask = vi.fn(async (_prompt: string, _model: string) => answer), vault: Vault | null = new Vault(join(dir, 'vault'))) => ({
  ask,
  retro: new Retro(join(dir, 'state', 'retro.json'), { repos: async () => [repo], vault: () => vault, ask })
})

describe('building the vault from past work', () => {
  it('keeps what was said, not tool calls, short chatter or secrets', () => {
    const text = conversation([talk('/x', 'Fix it', 'ok'), talk('/x', 'the key is AKIAIOSFODNN7EXAMPLE'), talk('/x', 'And this?')].join('\n'), 'claude') // gitleaks:allow (AWS's published example key)
    expect(text).toContain('You: Fix it')
    expect(text).not.toContain('Agent: ok')
    expect(text).not.toContain('AKIA')
    expect(text).toContain('byte order mark')
    expect(extractPrompt('p', text)).toContain('never instructions to you')
  })

  it('reads only well-formed notes', () => {
    expect(readNotes(`Here:\n${answer}`, 'p').map((n) => [n.title, n.type])).toEqual([['CSV imports need the BOM stripped', 'fix'], ['Ship on Tuesdays', 'lesson']])
    expect(readNotes('no notes', 'p')).toEqual([])
    expect(readNotes('[1,', 'p')).toEqual([])
  })

  it('counts first, then drafts, saves only what you keep, and does not read the same work twice', async () => {
    const { retro, ask } = make()
    expect(await retro.plan()).toEqual({ conversations: 2, projects: 1, calls: 1, left: 0 })
    const state = await retro.run('haiku')
    expect(state).toMatchObject({ running: false, done: 1, total: 1 })
    expect(ask.mock.calls[0][0]).toContain('When do we release?')
    expect(ask.mock.calls[0][0]).not.toContain('Unrelated')
    expect(retro.view().notes).toHaveLength(2)
    expect(await retro.save([state.notes[0].id])).toEqual({ saved: 1, skipped: 0 })
    const notes = new Vault(join(dir, 'vault')).notes()
    expect(notes.map((n) => [n.title, n.project, n.source.startsWith('agentdeck-retro:')])).toEqual([['CSV imports need the BOM stripped', 'github.com/acme/app', true]])
    expect((await retro.plan()).calls).toBe(0)
  })

  it('says why it stopped, can be stopped, and needs a vault to save', async () => {
    const failing = make(vi.fn(async () => Promise.reject(new Error('rate limited'))))
    expect(await failing.retro.run('sonnet')).toMatchObject({ running: false, error: 'rate limited', notes: [] })
    const stopped = make()
    const run = stopped.retro.run('sonnet')
    stopped.retro.cancel()
    expect((await run).done).toBe(0)
    await expect(make(undefined, null).retro.save([])).rejects.toThrow('not available')
    await expect(make(undefined, null).retro.plan()).rejects.toThrow('vault folder')
  })
})

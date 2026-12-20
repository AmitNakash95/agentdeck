import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types'
import { ingestInbox } from './inbox'
import { guessTags, importItems, referenceItems, type Reference } from './lessons'
import { TOOLS } from './mcp'
import { KnowledgeService } from './service'
import { Vault, type Context } from './vault'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'more-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const ctx: Context = { project: 'github.com/acme/shop', author: 'Amit', agent: 'claude', session: 's', origin: 'agent' }
const body = '**When:** pytest hangs for 30 s, then every test fails with `connection refused`.\n**Do:** `docker compose up -d db`.'

describe('review: merge or keep', () => {
  async function withCopy() {
    const v = new Vault(dir, { now: () => new Date('2026-12-30T00:00:00Z') })
    await v.save({ title: 'Start the test database before pytest', body, tags: ['postgres'] }, ctx)
    const copy = await v.save({ title: 'pytest hangs unless the database container runs', body: body + '\nSee compose.' }, ctx)
    return { v, copy }
  }
  it('merge folds the copy into the original and keeps the file to undo', async () => {
    const { v, copy } = await withCopy()
    expect(v.review().map((n) => n.title)).toEqual(['pytest hangs unless the database container runs'])
    expect(await v.resolve(copy.name!, 'merge')).toBe('Merged into [[Start the test database before pytest]].')
    expect(v.notes()).toHaveLength(1)
    expect(readFileSync(join(v.root, v.notes()[0].path!), 'utf8')).toContain('- Merged 2026-12-30 from a copy: pytest hangs for 30 s')
    expect(readdirSync(join(v.root, '.agentdeck/merged'))).toEqual(['pytest hangs unless the database container runs.md'])
    expect(readFileSync(join(v.root, 'Review.md'), 'utf8')).toContain('Nothing to review.')
  })
  it('keep removes the mark and the note stays', async () => {
    const { v, copy } = await withCopy()
    expect(await v.resolve(copy.name!, 'keep')).toContain('Kept')
    expect(v.notes()).toHaveLength(2)
    expect(v.review()).toHaveLength(0)
  })
  it('says when there is no such note', async () => {
    await expect(new Vault(dir).resolve('nope', 'keep')).rejects.toThrow(/No note named/)
  })
})

describe('imports', () => {
  it('guess tags only from the vocabulary already in use', () => {
    expect(guessTags('The postgres container must run before ci starts', ['postgres', 'ci', 'redis', 'docker-compose'])).toEqual(['postgres', 'ci'])
    expect(guessTags('docker compose is slow', ['docker-compose'])).toEqual(['docker-compose'])
    expect(guessTags('nothing relevant', ['postgres'])).toEqual([])
  })
  it('lessons are tagged from existing tags; tools and skills become reference notes agents cannot write', async () => {
    const v = new Vault(dir)
    await v.save({ title: 'Seed note', body: 'Some other words about css.', tags: ['postgres'] }, ctx)
    const refs: Reference[] = [
      { id: 't1', kind: 'tool', name: 'reset-db', description: 'Reset the postgres database', project: 'github.com/acme/shop', detail: 'run `.agentdeck/bin/reset-db`.', code: '#!/bin/sh\ndropdb x', author: 'AgentDeck', team: '', created: '2026-12-01T00:00:00Z' },
      { id: 's1', kind: 'skill', name: 'review-pr', description: 'Review a pull request', project: '', detail: 'use the `review-pr` skill.', code: 'x'.repeat(3000), author: 'Dana', team: 'Acme', created: '2026-12-02T00:00:00Z' }
    ]
    const seen = new Set<string>()
    const r = await importItems(v, referenceItems(refs), seen)
    expect(r.added).toBe(2)
    const tool = v.notes().find((n) => n.title === 'Tool: reset-db')!
    expect(tool).toMatchObject({ type: 'tool', tags: ['postgres'], project: 'github.com/acme/shop', source: 'agentdeck-tool:t1' })
    expect(tool.body).toContain('dropdb x')
    expect(v.notes().find((n) => n.title === 'Skill: review-pr')!.body).not.toContain('xxxx') // long code is left out
    expect(readFileSync(join(v.root, 'Start here.md'), 'utf8')).toContain('Skill: review-pr')
    expect((await importItems(v, referenceItems(refs), r.seen)).added).toBe(0)
    // An agent cannot write one of these kinds.
    expect((await v.save({ title: 'Fake tool', body: 'x y z', type: 'tool' }, ctx)).message).toMatch(/Unknown type/)
    expect(JSON.stringify(TOOLS)).not.toContain('"tool"')
  })
  it('writes a table view for Obsidian', async () => {
    const v = new Vault(dir)
    await v.save({ title: 'A note', body: 'some body here' }, ctx)
    expect(readFileSync(join(v.root, 'Notes.base'), 'utf8')).toContain('type: table')
  })
})

describe('inbox', () => {
  it('files what agents without the tools leave, and says what happened', async () => {
    const v = new Vault(dir)
    const inbox = join(dir, 'ctx', 'inbox')
    mkdirSync(inbox, { recursive: true })
    writeFileSync(join(inbox, 'a.md'), `---\ntitle: Start the database first\ntype: fix\ntags: [postgres]\nagent: gemini\n---\n${body}\n`)
    writeFileSync(join(inbox, 'b.md'), '# Leaky note\n\ntoken ghp_' + 'a'.repeat(36))
    writeFileSync(join(inbox, 'c.txt'), 'ignored')
    expect(await ingestInbox(v, inbox, ctx.project)).toBe(2)
    expect(v.notes()[0]).toMatchObject({ title: 'Start the database first', type: 'fix', tags: ['postgres'], agent: 'gemini', project: ctx.project })
    expect(readdirSync(inbox).sort()).toEqual(['_result.md', 'b.md.rejected', 'c.txt'])
    const result = readFileSync(join(inbox, '_result.md'), 'utf8')
    expect(result).toContain('a.md: Saved as [[Start the database first]]')
    expect(result).toContain('b.md: This looks like it contains a GitHub token')
    expect(await ingestInbox(v, join(dir, 'none'), ctx.project)).toBe(0)
  })
})

describe('service: sharing and Gemini', () => {
  let settings: Settings
  beforeEach(() => {
    mkdirSync(join(dir, 'built'))
    writeFileSync(join(dir, 'built', 'knowledge-mcp.js'), 'x')
    mkdirSync(join(dir, 'vault'))
    settings = { ...DEFAULT_SETTINGS, knowledgeDir: join(dir, 'vault') }
  })
  const svc = () => new KnowledgeService(() => settings, dir, join(dir, 'built', 'knowledge-mcp.js'), async () => '/usr/bin/node')
  const who = { sessionId: 'g1', title: 't', agent: 'gemini' as const, repoKey: 'github.com/acme/shop', worktree: '', author: 'Amit', team: 'Acme' }

  it('only a note a person marked share: team is offered to the team, once', async () => {
    const k = svc()
    const v = k.vault()!
    const a = await v.save({ title: 'Private note', body: 'only for me here' }, ctx)
    const b = await v.save({ title: 'Shared note', body: 'for the whole team please' }, ctx)
    expect(k.pendingShares()).toEqual([])
    const file = join(v.root, b.path!)
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: active$/m, 'status: active\nshare: team'))
    expect(a.status).toBe('created')
    expect(k.pendingShares().map((n) => n.title)).toEqual(['Shared note'])
    k.markShared(k.pendingShares()[0].id)
    expect(svc().pendingShares()).toEqual([])
    // Searching and reviewing go through the service too.
    expect((await k.search('whole team'))[0].title).toBe('Shared note')
    expect(k.review()).toEqual([])
    await expect(k.resolve('Shared note', 'keep')).resolves.toContain('Kept')
    expect(await k.inbox(ctx.project, [join(dir, 'ctx')])).toBe(0)
    expect(await k.importReferences([])).toBe(0)
  })

  it('gives Gemini the server through its project settings file, merged with what is there', async () => {
    const wt = join(dir, 'wt')
    mkdirSync(join(wt, '.gemini'), { recursive: true })
    writeFileSync(join(wt, '.gemini', 'settings.json'), JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }))
    expect(await svc().extras({ ...who, worktree: wt })).toEqual({ flags: '', hint: '' })
    const cfg = JSON.parse(readFileSync(join(wt, '.gemini', 'settings.json'), 'utf8'))
    expect(cfg.theme).toBe('dark')
    expect(cfg.mcpServers.other).toEqual({ command: 'x' })
    expect(cfg.mcpServers['agentdeck-knowledge'].command).toBe('/usr/bin/node')
    expect(cfg.mcpServers['agentdeck-knowledge'].args).toEqual(expect.arrayContaining(['--vault', join(dir, 'vault'), '--agent', 'gemini']))
  })

  it('creates the file when there is none, and leaves a hand-written non-JSON one alone', async () => {
    const wt = join(dir, 'wt2')
    mkdirSync(wt)
    await svc().extras({ ...who, worktree: wt })
    expect(existsSync(join(wt, '.gemini', 'settings.json'))).toBe(true)
    const wt3 = join(dir, 'wt3')
    mkdirSync(join(wt3, '.gemini'), { recursive: true })
    writeFileSync(join(wt3, '.gemini', 'settings.json'), '// comment\n{')
    expect(await svc().extras({ ...who, worktree: wt3 })).toBeNull()
    expect(readFileSync(join(wt3, '.gemini', 'settings.json'), 'utf8')).toBe('// comment\n{')
  })
})

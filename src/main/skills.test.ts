import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanSkill, isDir, linkSkills, localSkills, readSkillDir, skillDescription, skillsIndex, writeTeamSkills } from './skills'
import { cleanBackupSkill, readBackup, writeBackup } from '../shared/lessons'
import type { Session, TeamSkill } from '../shared/types'

const md = '---\nname: release-notes\ndescription: "Write release notes from merged PRs"\n---\n\nSteps…\n'
const skill = (over: Partial<TeamSkill> = {}): TeamSkill => ({
  id: 's1',
  name: 'release-notes',
  description: 'Write release notes from merged PRs',
  files: [
    { path: 'SKILL.md', content: md },
    { path: 'scripts/notes.sh', content: 'echo ```notes```\n' }
  ],
  author: 'Sam',
  status: 'approved',
  createdAt: '2026-12-01T00:00:00Z',
  ...over
})

describe('team skills', () => {
  it('reads a skill folder: text files, no dot files, description from SKILL.md', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'sk-')), 'release-notes')
    mkdirSync(join(dir, 'scripts'), { recursive: true })
    writeFileSync(join(dir, 'SKILL.md'), md)
    writeFileSync(join(dir, 'scripts', 'notes.sh'), 'echo hi')
    writeFileSync(join(dir, '.DS_Store'), 'x')
    writeFileSync(join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0, 0]))
    const s = readSkillDir(dir)
    expect(s.name).toBe('release-notes')
    expect(s.description).toBe('Write release notes from merged PRs')
    expect(s.files.map((f) => f.path)).toEqual(['SKILL.md', 'scripts/notes.sh'])
    expect(skillDescription('no front matter')).toBe('')
  })

  it('refuses paths that leave the folder, and skills without SKILL.md', () => {
    expect(() => cleanSkill({ name: 'x', files: [{ path: '../evil', content: '' }, { path: 'SKILL.md', content: '' }] })).toThrow(/Bad file path/)
    expect(() => cleanSkill({ name: 'x', files: [{ path: 'a/./b', content: '' }] })).toThrow(/Bad file path/)
    expect(() => cleanSkill({ name: 'x', files: [{ path: 'README.md', content: '' }] })).toThrow(/no SKILL.md/)
    expect(() => cleanSkill({ name: 'Bad Name', files: [{ path: 'SKILL.md', content: '' }] })).toThrow(/not a skill name/)
  })

  it('writes approved skills, skips proposals, removes what is gone, and links them into worktrees out of git', async () => {
    const root = join(mkdtempSync(join(tmpdir(), 'skills-')), 'team')
    expect(writeTeamSkills(root, [skill(), skill({ id: 's2', name: 'draft', status: 'proposed' })])).toEqual(['release-notes'])
    expect(readFileSync(join(root, 'release-notes', 'scripts', 'notes.sh'), 'utf8')).toBe('echo ```notes```\n')
    expect(existsSync(join(root, 'draft'))).toBe(false)

    const repo = mkdtempSync(join(tmpdir(), 'repo-'))
    execFileSync('git', ['init', '-q', repo])
    mkdirSync(join(repo, '.claude', 'skills', 'own'), { recursive: true })
    const s = { worktree: repo, repo } as Session
    await linkSkills(s, root, ['release-notes'])
    expect(lstatSync(join(repo, '.claude', 'skills', 'release-notes')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain('/.claude/skills/release-notes')
    expect(execFileSync('git', ['-C', repo, 'status', '--porcelain']).toString()).not.toContain('release-notes')

    // Removed from the team: the folder and the link go; the repository's own skill stays.
    expect(writeTeamSkills(root, [])).toEqual([])
    await linkSkills(s, root, [])
    expect(existsSync(join(repo, '.claude', 'skills', 'release-notes'))).toBe(false)
    expect(existsSync(join(repo, '.claude', 'skills', 'own'))).toBe(true)
    expect(skillsIndex([skill()])).toContain('**release-notes**: Write release notes from merged PRs')
  })

  it('round-trips through a backup, fences and all', () => {
    const text = writeBackup({
      exportedAt: '2026-12-20T10:00:00Z',
      teams: [],
      skills: [{ teamId: 't1', teamName: 'Acme', name: 'release-notes', description: 'Notes', author: 'Sam', files: skill().files }]
    })
    expect(text).toContain('## Skills <!-- skills -->')
    expect(text).toContain('````')
    const back = readBackup(text)
    expect(back.skills).toEqual([{ teamId: 't1', teamName: 'Acme', name: 'release-notes', description: 'Notes', author: 'Sam', files: skill().files }])
    expect(cleanBackupSkill({ name: 'x', files: [{ path: '../x', content: '' }] })).toBeNull()
  })
})

describe('your own skills', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('lists the skill folders under CLAUDE_CONFIG_DIR that have a SKILL.md and a valid name', () => {
    const config = mkdtempSync(join(tmpdir(), 'adk-claude-'))
    vi.stubEnv('CLAUDE_CONFIG_DIR', config)
    expect(localSkills()).toEqual([])
    const root = join(config, 'skills')
    for (const n of ['zeta', 'alpha', 'Bad Name', 'no-md', 'huge']) mkdirSync(join(root, n), { recursive: true })
    writeFileSync(join(root, 'zeta', 'SKILL.md'), md)
    writeFileSync(join(root, 'alpha', 'SKILL.md'), '---\ndescription: First\n---\n')
    writeFileSync(join(root, 'Bad Name', 'SKILL.md'), md)
    writeFileSync(join(root, 'no-md', 'README.md'), 'x')
    writeFileSync(join(root, 'huge', 'SKILL.md'), md)
    for (let i = 0; i < 41; i++) writeFileSync(join(root, 'huge', `f${String(i).padStart(2, '0')}.md`), 'x')
    writeFileSync(join(root, 'file.txt'), 'not a folder')
    const list = localSkills()
    expect(list.map((s) => [s.name, s.description])).toEqual([
      ['alpha', 'First'],
      ['zeta', 'Write release notes from merged PRs']
    ])
    expect(list[0].dir).toBe(join(root, 'alpha'))
  })

  it('skips links and files over 200 KB when reading a folder', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'sk-')), 'notes')
    mkdirSync(dir)
    writeFileSync(join(dir, 'SKILL.md'), md)
    writeFileSync(join(dir, 'big.txt'), 'x'.repeat(200_001))
    symlinkSync(join(dir, 'SKILL.md'), join(dir, 'link.md'))
    expect(readSkillDir(dir).files.map((f) => f.path)).toEqual(['SKILL.md'])
    for (let i = 0; i < 41; i++) writeFileSync(join(dir, `n${i}.md`), 'x')
    expect(() => readSkillDir(dir)).toThrow(/more than 40 files/)
  })
})

describe('checking skills', () => {
  const files = (n: number, content = 'x') => [{ path: 'SKILL.md', content }, ...Array.from({ length: n - 1 }, (_, i) => ({ path: `f${i}.md`, content }))]

  it('bounds the files: count, size, and text only; trims the description', () => {
    expect(() => cleanSkill({ name: 'x', files: [] })).toThrow(/1 to 40 files/)
    expect(() => cleanSkill({ name: 'x', files: 'nope' })).toThrow(/1 to 40 files/)
    expect(() => cleanSkill({ name: 'x', files: files(41) })).toThrow(/1 to 40 files/)
    expect(() => cleanSkill({ name: 'x', files: files(2, 'y'.repeat(200_001)) })).toThrow(/too large/)
    expect(() => cleanSkill({ name: 'x', files: [{ path: 'SKILL.md', content: 3 }] })).toThrow(/is not text/)
    expect(() => cleanSkill({ name: undefined, files: files(1) })).toThrow(/is not a skill name/)
    const ok = cleanSkill({ name: 'x', description: 'd'.repeat(600), files: [{ path: 'SKILL.md', content: 'c', extra: 1 } as never] })
    expect(ok).toEqual({ name: 'x', description: 'd'.repeat(500), files: [{ path: 'SKILL.md', content: 'c' }] })
  })

  it('reads the description quoted or not, with Windows line ends', () => {
    expect(skillDescription('---\r\nname: a\r\ndescription: \'Plain one\'\r\n---\r\nbody')).toBe('Plain one')
    expect(skillDescription('---\nname: a\n---\ndescription: outside')).toBe('')
  })

  it('lists approved skills only, by name; nothing when none', () => {
    expect(skillsIndex([])).toBe('')
    expect(skillsIndex([skill({ status: 'proposed' })])).toBe('')
    const text = skillsIndex([skill({ name: 'zeta', description: '' }), skill({ name: 'alpha' })])
    expect(text.indexOf('**alpha**')).toBeLessThan(text.indexOf('**zeta**'))
    expect(text).toContain('**zeta**: no description (`.claude/skills/zeta/SKILL.md`)')
  })

  it('rewrites a skill only when its version changed', () => {
    const root = join(mkdtempSync(join(tmpdir(), 'skills-')), 'team')
    writeTeamSkills(root, [skill()])
    const notes = join(root, 'release-notes', 'scripts', 'notes.sh')
    writeFileSync(notes, 'edited here')
    writeTeamSkills(root, [skill()])
    expect(readFileSync(notes, 'utf8')).toBe('edited here')
    writeTeamSkills(root, [skill({ id: 's9', files: [{ path: 'SKILL.md', content: md }] })])
    expect(existsSync(notes)).toBe(false)
    expect(readFileSync(join(root, 'release-notes', '.agentdeck-skill'), 'utf8')).toBe('3:s9')
    // A name that is not a skill name is never written.
    expect(writeTeamSkills(root, [skill({ name: '../escape' })])).toEqual([])
  })
})

describe('linking skills into a worktree', () => {
  it('leaves a link already there, and links that point elsewhere', async () => {
    const root = join(mkdtempSync(join(tmpdir(), 'skills-')), 'team')
    writeTeamSkills(root, [skill(), skill({ id: 's2', name: 'other' })])
    const repo = mkdtempSync(join(tmpdir(), 'repo-'))
    execFileSync('git', ['init', '-q', repo])
    const s = { worktree: repo, repo } as Session
    const dir = join(repo, '.claude', 'skills')
    mkdirSync(dir, { recursive: true })
    const elsewhere = mkdtempSync(join(tmpdir(), 'elsewhere-'))
    symlinkSync(elsewhere, join(dir, 'foreign'))
    // A dangling link with a skill's name is not replaced.
    symlinkSync(join(elsewhere, 'gone'), join(dir, 'other'))
    await linkSkills(s, root, ['release-notes', 'other'])
    await linkSkills(s, root, ['release-notes', 'other'])
    expect(readFileSync(join(dir, 'release-notes', 'SKILL.md'), 'utf8')).toBe(md)
    expect(readlinkSync(join(dir, 'other'))).toBe(join(elsewhere, 'gone'))
    expect(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8').match(/release-notes/g)).toHaveLength(1)
    await linkSkills(s, root, [])
    expect(existsSync(join(dir, 'release-notes'))).toBe(false)
    expect(lstatSync(join(dir, 'foreign')).isSymbolicLink()).toBe(true)
  })

  it('does nothing in a worktree without skills when there are none to link', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'repo-'))
    await linkSkills({ worktree: repo, repo } as Session, join(repo, 'none'), [])
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect(isDir(repo)).toBe(true)
    expect(isDir(join(repo, 'missing'))).toBe(false)
  })
})

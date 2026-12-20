import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { cleanSkill, linkSkills, readSkillDir, skillDescription, skillsIndex, writeTeamSkills } from './skills'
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

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GIT_FILE, gitBackup, githubPublic, isGitRepo } from './gitbackup'

const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()
const backup = (at: string, lesson: string) => `# AgentDeck lessons\nformat: agentdeck-lessons\nexported: ${at}\n\n- ${lesson}\n`
const github = (isPrivate: boolean | 'missing') =>
  (async () => (isPrivate === 'missing' ? new Response('{}', { status: 404 }) : new Response(JSON.stringify({ private: isPrivate })))) as unknown as typeof fetch

function repos() {
  const root = mkdtempSync(join(tmpdir(), 'gb-'))
  const origin = join(root, 'origin.git')
  const dir = join(root, 'backups')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  sh(dir, 'config', 'commit.gpgsign', 'false')
  sh(dir, 'remote', 'add', 'origin', origin)
  return { root, origin, dir }
}

describe('backups versioned with git', () => {
  it('commits when something changed, skips when only the time did, and pushes', async () => {
    const { dir, origin } = repos()
    expect(await isGitRepo(dir)).toBe(true)
    const a = await gitBackup(dir, backup('2026-12-01', 'one'), 'backup 1', github(false))
    expect(a).toMatchObject({ committed: true, pushed: true })
    const same = await gitBackup(dir, backup('2026-12-02', 'one'), 'backup 2', github(false))
    expect(same).toMatchObject({ committed: false, note: 'Nothing changed since the last version.' })
    await gitBackup(dir, backup('2026-12-03', 'two'), 'backup 3', github(false))
    expect(sh(origin, 'log', '--format=%s', 'main').trim().split('\n')).toEqual(['backup 3', 'backup 1'])
    expect(readFileSync(join(dir, GIT_FILE), 'utf8')).toContain('- two')
    // No identity configured: AgentDeck's is used rather than failing.
    expect(sh(dir, 'log', '-1', '--format=%an')).toBeTruthy()
  })

  it('never pushes to a public GitHub repository', async () => {
    const { dir, origin } = repos()
    sh(dir, 'remote', 'set-url', 'origin', 'git@github.com:acme/backups.git')
    sh(dir, 'remote', 'set-url', '--push', 'origin', origin)
    const r = await gitBackup(dir, backup('2026-12-01', 'one'), 'backup', github(false))
    expect(r).toMatchObject({ committed: true, pushed: false })
    expect(r.note).toMatch(/public/)
    expect(() => sh(origin, 'log', 'main')).toThrow()
  })

  it('reads visibility from GitHub: a private repository is a 404 there', async () => {
    expect(await githubPublic('https://github.com/acme/x', github('missing'))).toBe(false)
    expect(await githubPublic('git@github.com:acme/x.git', github(false))).toBe(true)
    expect(await githubPublic('git@gitlab.com:acme/x.git', github(false))).toBeNull()
    expect(await isGitRepo(tmpdir())).toBe(false)
  })
})

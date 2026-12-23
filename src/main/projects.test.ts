import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Projects } from './projects'

beforeAll(() => {
  Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' })
})
const dir = () => realpathSync(mkdtempSync(join(tmpdir(), 'agentdeck-projects-')))

describe('projects', () => {
  it('creates a repository on main with a first commit, and remembers it', async () => {
    const home = dir()
    const projects = new Projects(join(home, 'projects.json'))
    const path = await projects.create(home, 'my-app')
    expect(existsSync(join(path, 'README.md'))).toBe(true)
    expect(execFileSync('git', ['-C', path, 'log', '--format=%D']).toString()).toContain('main')
    expect(await projects.list([])).toEqual([{ path, name: 'my-app', key: 'local/my-app', published: false }])
  })

  it('refuses a name that would leave the folder, or a folder that is not a repository', async () => {
    const home = dir()
    const projects = new Projects(join(home, 'projects.json'))
    for (const bad of ['../x', '-x', '', 'a/b', '.git']) await expect(projects.create(home, bad)).rejects.toThrow()
    await expect(projects.pick(home)).rejects.toThrow(/not a git repository/)
  })

  it('publishes to an address by pushing, and only over https or SSH', async () => {
    const home = dir()
    const projects = new Projects(join(home, 'projects.json'))
    const path = await projects.create(home, 'app')
    for (const url of ['ext::sh -c id', '/tmp/x', '--upload-pack=x']) await expect(projects.publish(path, { kind: 'url', url })).rejects.toThrow(/https or SSH/)
    // An address nothing answers at: the push fails and no half-made remote is left behind.
    await expect(projects.publish(path, { kind: 'url', url: 'https://127.0.0.1:1/x.git' })).rejects.toThrow(/Could not push/)
    expect(execFileSync('git', ['-C', path, 'remote']).toString()).toBe('')
  })
})

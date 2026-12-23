import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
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

  it('remembers a picked repository and lists it with ones you have sessions in', async () => {
    const home = dir()
    const file = join(home, 'projects.json')
    const made = await new Projects(join(home, 'other.json')).create(home, 'picked')
    writeFileSync(file, '{"not": "a list"}')
    const projects = new Projects(file)
    expect(projects.saved()).toEqual([])
    // Git answers in its own spelling: forward slashes and long names on Windows.
    const picked = await projects.pick(made)
    expect(basename(picked)).toBe('picked')
    expect((await projects.list([picked, join(home, 'gone')])).map((p) => p.path)).toEqual([picked])
  })

  it('pushes to the address you give, and not twice', async () => {
    const home = dir()
    const projects = new Projects(join(home, 'projects.json'))
    const path = await projects.create(home, 'app')
    const bare = join(home, 'bare.git')
    execFileSync('git', ['init', '--bare', '-q', bare])
    // Git itself sends the https address to the local repository.
    execFileSync('git', ['-C', path, 'config', `url.${bare}.insteadOf`, 'https://example.test/app.git'])
    await projects.publish(path, { kind: 'url', url: ' https://example.test/app.git ' })
    expect(execFileSync('git', ['-C', bare, 'log', '--format=%s', 'main']).toString()).toContain('Start the project')
    await expect(projects.publish(path, { kind: 'url', url: 'https://example.test/app.git' })).rejects.toThrow(/already has an origin/)
  })

  it('needs the GitHub CLI to publish to GitHub', async () => {
    const home = dir()
    const projects = new Projects(join(home, 'projects.json'))
    const path = await projects.create(home, 'app')
    await expect(projects.publish(path, { kind: 'github', private: true }, null)).rejects.toThrow(/gh auth login/)
  })

  it.skipIf(process.platform === 'win32')('creates a private repository with the GitHub CLI', async () => {
    const home = dir()
    const projects = new Projects(join(home, 'projects.json'))
    const path = await projects.create(home, 'app')
    const gh = join(home, 'gh')
    writeFileSync(gh, `#!/bin/sh\necho "$@" > "${join(home, 'args')}"\n`)
    chmodSync(gh, 0o755)
    await projects.publish(path, { kind: 'github', private: true }, gh)
    expect(readFileSync(join(home, 'args'), 'utf8')).toContain('repo create app --private')
    await projects.publish(path, { kind: 'github', private: false }, gh)
    expect(readFileSync(join(home, 'args'), 'utf8')).toContain('--public')
  })

  it('keeps the newest first, and copes with a folder git cannot read or commit in', async () => {
    const home = dir()
    const projects = new Projects(join(home, 'projects.json'))
    const first = await projects.create(home, 'one')
    const second = await projects.create(home, 'two')
    expect(projects.saved()).toEqual([second, first])
    expect((await projects.list([home])).find((p) => p.path === home)).toMatchObject({ key: expect.any(String), published: false })
    const name = process.env.GIT_AUTHOR_NAME
    process.env.GIT_AUTHOR_NAME = ''
    await expect(projects.create(home, 'three')).rejects.toThrow(/first commit failed/)
    process.env.GIT_AUTHOR_NAME = name
  })
})

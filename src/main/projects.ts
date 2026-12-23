import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import type { Project, PublishTarget } from '../shared/types'
import { git, repoKey, repoRoot } from './git'
import { which } from './platform'

const run = promisify(execFile)

/** A new project's folder name: nothing that could climb out of the chosen folder or read as an option. */
export const PROJECT_NAME = /^[A-Za-z0-9][\w.-]{0,99}$/

/** Only real network remotes: git's other transports (ext::, a local path) can run commands or point anywhere. */
export const REMOTE_URL = /^(https:\/\/[^\s]+|ssh:\/\/[^\s]+|[\w.-]+@[\w.-]+:[^\s]+)$/

/**
 * The repositories you can start work on: those you picked or created here, plus the ones you already have sessions in.
 * Only these folders are accepted from the window when a task is queued.
 */
export class Projects {
  constructor(private readonly file: string) {}

  saved(): string[] {
    try {
      const r: unknown = JSON.parse(readFileSync(this.file, 'utf8'))
      return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  remember(path: string): void {
    writeFileSync(this.file, JSON.stringify([path, ...this.saved().filter((p) => p !== path)].slice(0, 50)), { mode: 0o600 })
  }

  async list(alsoFrom: string[]): Promise<Project[]> {
    const paths = [...new Set([...this.saved(), ...alsoFrom])].filter((p) => existsSync(p))
    return Promise.all(
      paths.map(async (path) => ({
        path,
        name: basename(path),
        key: await repoKey(path).catch(() => ''),
        published: !!(await git(path, ['remote', 'get-url', 'origin']).catch(() => '')).trim()
      }))
    )
  }

  /** A folder chosen in the file dialog: must be inside a git repository. */
  async pick(path: string): Promise<string> {
    const root = await repoRoot(path).catch(() => {
      throw new Error(`${basename(path)} is not a git repository. Use "New project" to create one.`)
    })
    this.remember(root)
    return root
  }

  /** A new folder with a git repository on main and a first commit, so a session can branch from it at once. */
  async create(parent: string, name: string): Promise<string> {
    if (!PROJECT_NAME.test(name)) throw new Error('Use letters, numbers, dots, dashes or underscores for the name.')
    const path = join(parent, name)
    if (existsSync(path)) throw new Error(`${path} already exists.`)
    mkdirSync(path)
    await git(path, ['init', '-b', 'main'])
    writeFileSync(join(path, 'README.md'), `# ${name}\n`)
    await git(path, ['add', 'README.md'])
    await git(path, ['commit', '-m', 'Start the project']).catch(() => {
      throw new Error(`Created ${path}, but the first commit failed. Set your git name and email (git config --global user.name / user.email), then commit.`)
    })
    this.remember(path)
    return path
  }

  /** Sends a project that has no origin yet to GitHub (through the GitHub CLI) or to an empty repository you made elsewhere. */
  async publish(path: string, target: PublishTarget, ghPath?: string | null): Promise<void> {
    if ((await git(path, ['remote', 'get-url', 'origin']).catch(() => '')).trim()) throw new Error('This project already has an origin remote.')
    if (target.kind === 'url') {
      const url = target.url.trim()
      if (!REMOTE_URL.test(url)) throw new Error('Paste an https or SSH address of an empty repository.')
      await git(path, ['remote', 'add', 'origin', url])
      try {
        await git(path, ['push', '-u', 'origin', 'HEAD'])
      } catch (e) {
        await git(path, ['remote', 'remove', 'origin'])
        throw new Error(`Could not push: ${(e as Error).message}`)
      }
      return
    }
    const gh = ghPath === undefined ? await which('gh') : ghPath
    if (!gh) throw new Error('Install the GitHub CLI (gh) and run "gh auth login", or publish with a remote address instead.')
    await run(gh, ['repo', 'create', basename(path), target.private ? '--private' : '--public', '--source', path, '--remote', 'origin', '--push'], { cwd: path, timeout: 90_000, windowsHide: true })
  }
}

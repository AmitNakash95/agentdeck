import { constants, copyFileSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { git, gitInput } from './git'
import { staysInside } from './safe-write'

export const INCLUDE_FILE = '.worktreeinclude'

/**
 * A new worktree holds only what git tracks, so `.env` files and the like are missing. As Claude Code does, copy the
 * files that match the repository's .worktreeinclude (gitignore patterns) and are also ignored by git. Never a tracked
 * file, never a link, never over an existing file. Returns what was copied.
 */
export async function copyIncluded(repo: string, worktree: string): Promise<string[]> {
  if (!existsSync(join(repo, INCLUDE_FILE))) return []
  const matched = await git(repo, ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${INCLUDE_FILE}`])
  if (!matched) return []
  // check-ignore exits 1 when nothing is ignored.
  const ignored = await gitInput(repo, ['check-ignore', '-z', '--stdin'], matched).catch(() => '')
  const copied: string[] = []
  for (const file of ignored.split('\0').filter(Boolean)) {
    const to = join(worktree, file)
    try {
      if (!lstatSync(join(repo, file)).isFile() || existsSync(to) || !staysInside(worktree, to)) continue
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(join(repo, file), to, constants.COPYFILE_EXCL)
      copied.push(file)
    } catch (e) {
      console.error(`${INCLUDE_FILE}: ${file}:`, e)
    }
  }
  return copied
}

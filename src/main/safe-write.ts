import { closeSync, constants, lstatSync, openSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

/**
 * Writing inside a worktree. What is there first is decided by the repository, so a link it committed where AgentDeck
 * writes must never send the write somewhere else on this computer.
 */

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/** Writes a file AgentDeck owns: a link in its place is removed (never followed). */
export function writeOwnFile(path: string, data: string): void {
  if (isLink(path)) unlinkSync(path)
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o644)
  try {
    writeFileSync(fd, data)
  } finally {
    closeSync(fd)
  }
}

/** Whether writing `path` stays in `root`: nothing on the way there is a link that leaves it, and it is not a link. */
export function staysInside(root: string, path: string): boolean {
  let at = root
  for (const part of relative(root, dirname(path)).split(sep).filter(Boolean)) {
    if (part === '..') return false
    at = join(at, part)
    if (!isLink(at)) continue
    try {
      if (!`${realpathSync(at)}${sep}`.startsWith(`${realpathSync(root)}${sep}`)) return false
    } catch {
      return false // leads nowhere
    }
  }
  return !isLink(path)
}

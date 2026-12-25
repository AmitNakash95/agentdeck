import { copyFileSync, closeSync, constants, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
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

/** A damaged file found since the app started: where it was set aside, and whether an earlier copy took its place. */
export interface Damaged {
  file: string
  kept: string
  restored: boolean
}
export const damaged: Damaged[] = []

const parsed = <T>(file: string): { value: T } | null => {
  try {
    return { value: JSON.parse(readFileSync(file, 'utf8')) as T }
  } catch {
    return null
  }
}

/**
 * A saved JSON file, or `fallback` when there is none. A file that will not parse is set aside as `<file>.unreadable-<time>`
 * before anything writes over it, and the last good copy (`<file>.bak`, see writeWhole) is used in its place.
 */
export function readSaved<T>(file: string, fallback: T): T {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return fallback
  }
  try {
    return JSON.parse(text) as T
  } catch {
    const kept = `${file}.unreadable-${Date.now()}`
    try {
      renameSync(file, kept)
    } catch {
      return fallback // gone meanwhile
    }
    const last = parsed<T>(`${file}.bak`)
    if (last) copyFileSync(`${file}.bak`, file)
    damaged.push({ file, kept, restored: !!last })
    return last ? last.value : fallback
  }
}

/** Writes a whole file or nothing: a crash part-way leaves the old one. The last readable version is kept as `<file>.bak`. */
export function writeWhole(file: string, text: string, mode?: number): void {
  if (parsed(file)) copyFileSync(file, `${file}.bak`)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, text, mode === undefined ? {} : { mode })
  renameSync(tmp, file)
}

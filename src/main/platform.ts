import { execFile } from 'node:child_process'
import { existsSync, lstatSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs'
import { promisify } from 'node:util'

/** Everything that differs between macOS, Linux and Windows lives here. */
export const isWindows = process.platform === 'win32'
const run = promisify(execFile)

/** The user's interactive shell: $SHELL on macOS and Linux, PowerShell on Windows. */
export function userShell(): string {
  if (isWindows) return 'powershell.exe'
  if (process.env.SHELL) return process.env.SHELL
  return existsSync('/bin/zsh') && process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
}

/**
 * Arguments that start the shell, optionally running one command. On macOS and Linux it is a login, interactive
 * shell, so it reads the same startup files (and PATH from nvm, asdf, Homebrew…) as the user's terminal.
 */
export function shellArgs(command?: string): string[] {
  if (isWindows) return command ? ['-NoLogo', '-Command', command] : ['-NoLogo']
  return ['-l', '-i', ...(command ? ['-c', command] : [])]
}

/** Quotes one argument for userShell(). */
export function quoteArg(s: string): string {
  // PowerShell also ends a single-quoted string at the curly quotes, so those are doubled too.
  if (isWindows) return `'${s.replace(/['\u2018-\u201B]/g, '$&$&')}'`
  // Fish, unlike the other shells, reads a backslash inside single quotes.
  if (/(^|\/)fish$/.test(userShell())) return `'${s.replace(/[\\']/g, '\\$&')}'`
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/**
 * Quotes words written by people (a task, a ticket, a teammate's prompt). Windows PowerShell hands a double quote to a
 * program unescaped, which would end the argument there, so it is sent as a curly one.
 */
export function quoteText(s: string): string {
  return quoteArg(isWindows ? s.replace(/"/g, '\u201D') : s)
}

/** A command line that runs a program at `path` (PowerShell needs `&` to call a quoted path). */
export function invoke(path: string): string {
  return isWindows ? `& ${quoteArg(path)}` : quoteArg(path)
}

/** Runs a command line in the user's shell environment, for tool checks and setup steps. */
export function runInShell(command: string, cwd?: string, timeout = 15_000) {
  const opts = { cwd, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
  return isWindows
    ? run('powershell.exe', ['-NoLogo', '-NoProfile', '-Command', command], opts)
    : run(userShell(), ['-lc', command], opts)
}

/** Absolute path of a command on the user's PATH, or null. */
export async function which(command: string): Promise<string | null> {
  try {
    if (isWindows) {
      const { stdout } = await run('where.exe', [command], { timeout: 8000, windowsHide: true })
      const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      // npm installs a .cmd shim next to an extensionless sh script; only the former runs on Windows.
      return lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0] ?? null
    }
    const { stdout } = await run(userShell(), ['-lic', `command -v ${quoteArg(command)}`], { timeout: 8000 })
    const line = stdout.trim().split('\n').pop() ?? ''
    return line.startsWith('/') ? line : null
  } catch {
    return null
  }
}

/** Links a folder into another place. Windows uses a junction, which needs no admin rights. */
export function linkDir(target: string, path: string): void {
  symlinkSync(target, path, isWindows ? 'junction' : 'dir')
}

/** Removes a link made by linkDir without touching what it points to. */
export function unlinkDir(path: string): void {
  try {
    if (!lstatSync(path).isSymbolicLink()) return
  } catch {
    return
  }
  try {
    unlinkSync(path)
  } catch {
    rmdirSync(path) // a junction on Windows: rmdir removes the link only
  }
}

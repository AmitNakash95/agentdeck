import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** One row of `ps -axo pid=,ppid=,args=`. */
export interface Proc {
  pid: number
  ppid: number
  cmd: string
}

/** Installed apps and the system are never an agent's leftovers (an app opened with `open -a`). */
const SYSTEM = /^(\/System\/|\/usr\/(libexec|sbin)\/|\/Applications\/|\/Library\/)/
/** An interactive shell (no `-c` command): a terminal someone may be typing in. */
const INTERACTIVE = /^(\S*\/)?-?(zsh|bash|sh|fish|dash)(\s+-[a-zA-Z]+)*\s*$/

export function parsePs(out: string): Proc[] {
  const procs: Proc[] = []
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (m) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] })
  }
  return procs
}

/** pid -> working folder, from `lsof -d cwd -Fpn`. */
export function parseLsofCwd(out: string): Map<number, string> {
  const cwd = new Map<number, string>()
  let pid = 0
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && pid) cwd.set(pid, line.slice(1))
  }
  return cwd
}

/** Everything below `root` in the process tree. */
export function descendants(procs: Proc[], root: number): number[] {
  const kids = new Map<number, number[]>()
  for (const p of procs) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p.pid])
  const out: number[] = []
  const todo = [...(kids.get(root) ?? [])]
  while (todo.length) {
    const pid = todo.pop()!
    if (out.includes(pid)) continue
    out.push(pid)
    todo.push(...(kids.get(pid) ?? []))
  }
  return out
}

const inside = (path: string, dir: string): boolean => path === dir || path.startsWith(dir.endsWith('/') ? dir : dir + '/')

/**
 * What a session leaves running when its agent stops: every process below the agent's terminal, and processes
 * that left it (nohup, setsid, `&` then exit: now children of launchd) whose working folder is in the session's
 * worktree. The user's own terminals and editors open in the worktree are not children of launchd, so they stay.
 */
export function leftovers(procs: Proc[], cwds: Map<number, string>, root: number | undefined, worktree: string, self = process.pid): number[] {
  const out = new Set<number>(root ? descendants(procs, root) : [])
  for (const p of procs) {
    const dir = cwds.get(p.pid)
    if (p.ppid === 1 && dir && inside(dir, worktree) && !SYSTEM.test(p.cmd) && !INTERACTIVE.test(p.cmd)) {
      out.add(p.pid)
      for (const d of descendants(procs, p.pid)) out.add(d)
    }
  }
  out.delete(self)
  out.delete(1)
  return [...out]
}

export async function snapshot(): Promise<Proc[]> {
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,args='], { maxBuffer: 32 * 1024 * 1024 })
  return parsePs(stdout)
}

async function cwdsOf(): Promise<Map<number, string>> {
  try {
    const { stdout } = await run('lsof', ['-a', '-d', 'cwd', '-u', String(process.getuid?.() ?? ''), '-Fpn'], { maxBuffer: 32 * 1024 * 1024 })
    return parseLsofCwd(stdout)
  } catch (e) {
    // lsof exits 1 when some processes can't be read but still prints the rest
    const out = (e as { stdout?: string }).stdout
    return out ? parseLsofCwd(out) : new Map()
  }
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Stops `pids`: SIGTERM, then SIGKILL for whatever is still there after `graceMs`. */
export async function stopPids(pids: number[], graceMs = 2000): Promise<void> {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      /* already gone */
    }
  }
  const end = Date.now() + graceMs
  while (Date.now() < end && pids.some(isAlive)) await new Promise((r) => setTimeout(r, 200))
  for (const pid of pids.filter(isAlive)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
}

/** The processes below an agent's terminal, taken before the terminal is closed (its children re-parent after). */
export async function treeOf(root: number): Promise<number[]> {
  if (process.platform === 'win32') return []
  try {
    return descendants(await snapshot(), root)
  } catch {
    return []
  }
}

/**
 * After a session's agent stopped: stop the dev servers, headless browsers and background jobs it left running,
 * so they don't keep holding memory. `before` is `treeOf(pty pid)` taken while the terminal was still open.
 */
export async function stopLeftovers(worktree: string, before: number[] = []): Promise<number[]> {
  if (process.platform === 'win32' || !worktree) return []
  try {
    const procs = await snapshot()
    const live = new Set(procs.map((p) => p.pid))
    const found = new Set([...before.filter((p) => live.has(p)), ...leftovers(procs, await cwdsOf(), undefined, worktree)])
    for (const pid of before) if (live.has(pid)) for (const d of descendants(procs, pid)) found.add(d)
    found.delete(process.pid)
    const pids = [...found]
    if (pids.length) await stopPids(pids)
    return pids
  } catch {
    return []
  }
}

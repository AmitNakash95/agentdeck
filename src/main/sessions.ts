import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, symlinkSync, appendFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { EventEmitter } from 'node:events'
import * as pty from 'node-pty'
import { AGENTS, type AgentId, type NewSessionInput, type Session } from '../shared/types'
import * as g from './git'
import { INSTALL_HINT, resolveAgent } from './agents'
import { CONTEXT, WORKTREES, loadSessions, saveSessions } from './store'

const BACKLOG_LIMIT = 1_000_000 // characters of terminal output kept per session for replay
const QUIET_MS = 2_500 // no output for this long while alive => "waiting"

interface Live {
  proc: pty.IPty
  backlog: string
  lastOutput: number
  cols: number
  rows: number
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'session'
}

/** Shared, per-repo context that every session sees as .agentdeck/ in its worktree. */
function contextDir(repo: string): string {
  const dir = join(CONTEXT, slug(basename(repo)))
  mkdirSync(dir, { recursive: true })
  const learnings = join(dir, 'LEARNINGS.md')
  if (!existsSync(learnings)) {
    writeFileSync(learnings, `# Learnings for ${basename(repo)}\n\nLessons saved from earlier agent sessions. Read before starting work.\n`)
  }
  return dir
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/**
 * Whether Claude Code saved a conversation for this folder. It keeps them in
 * <config>/projects/<path with every non-alphanumeric character as '-'>/<id>.jsonl.
 * `claude --continue` fails with "No conversation found" when there is none.
 */
export function hasClaudeConversation(cwd: string): boolean {
  const config = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  const dir = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  try {
    return readdirSync(dir).some((f) => f.endsWith('.jsonl'))
  } catch {
    return false
  }
}

/** The command line for an agent. `resume` continues the agent's last conversation where there is one. */
export function agentCommand(agent: AgentId, bin: string, resume: boolean, cwd: string): string {
  const base = quote(bin)
  if (agent === 'claude') {
    const hint = 'Lessons from earlier sessions on this repo are in .agentdeck/LEARNINGS.md. Read it before you start.'
    const cont = resume && hasClaudeConversation(cwd) ? ' --continue' : ''
    return `${base}${cont} --append-system-prompt ${JSON.stringify(hint)}`
  }
  if (agent === 'codex' && resume) return `${base} resume --last`
  return base
}

export class SessionManager extends EventEmitter {
  private sessions: Session[] = loadSessions()
  private live = new Map<string, Live>()
  /** Messages for sessions that have no process (agent missing). */
  private notes = new Map<string, string>()
  private timer = setInterval(() => this.tick(), 1000)

  list(): Session[] {
    return this.sessions
  }

  private get(id: string): Session {
    const s = this.sessions.find((x) => x.id === id)
    if (!s) throw new Error(`Unknown session ${id}`)
    return s
  }

  private changed(): void {
    saveSessions(this.sessions)
    this.emit('sessions', this.sessions)
  }

  async create(input: NewSessionInput): Promise<Session> {
    const repo = await g.repoRoot(input.repo)
    const baseBranch = input.baseBranch || (await g.currentBranch(repo))
    const id = randomBytes(4).toString('hex')
    const name = `${slug(input.title)}-${id}`
    const branch = `agent/${name}`
    const worktree = join(WORKTREES, slug(basename(repo)), name)
    await g.addWorktree(repo, worktree, branch, baseBranch)

    // Link the shared context folder into the worktree and keep it out of git.
    await g.excludeInRepo(repo, '.agentdeck')
    symlinkSync(contextDir(repo), join(worktree, '.agentdeck'))

    const session: Session = {
      id,
      title: input.title || name,
      agent: input.agent,
      repo,
      branch,
      baseBranch,
      worktree,
      createdAt: Date.now(),
      status: 'running'
    }
    this.sessions.unshift(session)
    this.changed()
    await this.spawn(session, false)
    return session
  }

  private async spawn(session: Session, resume: boolean): Promise<void> {
    const shell = process.env.SHELL || '/bin/zsh'
    // Full terminal reset, so a restart does not draw over the previous run's screen.
    this.emit('data', session.id, '\x1bc')
    const bin = await resolveAgent(session.agent)
    if (!bin) {
      const { label, command } = AGENTS[session.agent]
      const note =
        `\x1b[33m${label} is not installed: no \`${command}\` on your PATH or in the usual install folders.\x1b[0m\r\n` +
        `Install it in a terminal, sign in once, then press Resume:\r\n\r\n  ${INSTALL_HINT[session.agent]}\r\n`
      this.notes.set(session.id, (this.notes.get(session.id) ?? '') + note)
      this.emit('data', session.id, note)
      session.status = 'exited'
      session.exitCode = 127
      this.changed()
      return
    }
    const cmd = session.agent === 'shell' ? [] : ['-c', agentCommand(session.agent, bin, resume && !!session.ran, session.worktree)]
    session.ran = true
    // A login shell gives the agent the same PATH the user has in their terminal.
    const proc = pty.spawn(shell, ['-l', '-i', ...cmd], {
      name: 'xterm-256color',
      cwd: session.worktree,
      cols: 120,
      rows: 32,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        AGENTDECK_SESSION: session.id,
        AGENTDECK_CONTEXT: join(session.worktree, '.agentdeck')
      } as Record<string, string>
    })
    const live: Live = { proc, backlog: '', lastOutput: Date.now(), cols: 120, rows: 32 }
    this.live.set(session.id, live)
    session.status = 'running'
    delete session.exitCode

    proc.onData((data) => {
      live.backlog = (live.backlog + data).slice(-BACKLOG_LIMIT)
      live.lastOutput = Date.now()
      if (session.status !== 'running') {
        session.status = 'running'
        this.changed()
      }
      this.emit('data', session.id, data)
    })
    proc.onExit(({ exitCode }) => {
      if (this.live.get(session.id)?.proc !== proc) return
      this.live.delete(session.id)
      session.status = 'exited'
      session.exitCode = exitCode
      const note = `\r\n\x1b[2m[process exited with code ${exitCode}]\x1b[0m\r\n`
      live.backlog += note
      this.emit('data', session.id, note)
      this.emit('attention', session, 'exited')
      this.changed()
    })
  }

  private tick(): void {
    const now = Date.now()
    for (const s of this.sessions) {
      const live = this.live.get(s.id)
      if (live && s.status === 'running' && now - live.lastOutput > QUIET_MS) {
        s.status = 'waiting'
        this.emit('attention', s, 'waiting')
        this.changed()
      }
    }
  }

  write(id: string, data: string): void {
    this.live.get(id)?.proc.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const live = this.live.get(id)
    if (!live || cols < 2 || rows < 2 || (live.cols === cols && live.rows === rows)) return
    live.cols = cols
    live.rows = rows
    live.proc.resize(cols, rows)
  }

  backlog(id: string): string {
    return this.live.get(id)?.backlog ?? this.notes.get(id) ?? ''
  }

  async restart(id: string): Promise<void> {
    const s = this.get(id)
    this.live.get(id)?.proc.kill()
    this.live.delete(id)
    this.notes.delete(id)
    await this.spawn(s, true)
    this.changed()
  }

  diff(id: string) {
    const s = this.get(id)
    return g.diffSinceBase(s.worktree, s.baseBranch)
  }

  commit(id: string, message: string): Promise<string> {
    return g.commitAll(this.get(id).worktree, message)
  }

  addLearning(id: string, text: string): string {
    const s = this.get(id)
    const file = join(contextDir(s.repo), 'LEARNINGS.md')
    const date = new Date().toISOString().slice(0, 10)
    appendFileSync(file, `\n- ${date} (${s.title}, ${AGENTS[s.agent].label}): ${text.trim()}\n`)
    return file
  }

  async archive(id: string, deleteBranch: boolean): Promise<void> {
    const s = this.get(id)
    this.live.get(id)?.proc.kill()
    this.live.delete(id)
    await g.removeWorktree(s.repo, s.worktree, s.branch, deleteBranch)
    this.sessions = this.sessions.filter((x) => x.id !== id)
    this.changed()
  }

  worktreeOf(id: string): string {
    return this.get(id).worktree
  }

  dispose(): void {
    clearInterval(this.timer)
    for (const l of this.live.values()) l.proc.kill()
  }
}

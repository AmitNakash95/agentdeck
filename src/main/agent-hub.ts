import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AGENT_LIMITS,
  agentBody,
  claudeAgentFile,
  cleanAgent,
  codexAgentFile,
  draftPrompt,
  evaluate,
  findReport,
  geminiAgentFile,
  parseReport,
  readDraft,
  type AgentDef,
  type AgentRun,
  type AgentView,
  type DraftReply,
  type Report
} from '../shared/agents'
import { usesClaude, type Session } from '../shared/types'
import { excludeInRepo, git } from './git'
import { readSaved, staysInside, writeOwnFile, writeWhole } from './safe-write'
import { claudeFiles } from './tools/reader'

/**
 * Your agents on this computer (~/.agentdeck/agents.json, always the primary copy), the files that put them into a
 * session's worktree, and what each run reported (~/.agentdeck/agent-runs.json).
 */

/** A team server that keeps your private copies. */
export interface AgentServer {
  listAgents(): Promise<unknown[]>
  saveAgent(agent: AgentDef): Promise<unknown>
  removeAgent(id: string): Promise<unknown>
}

export interface HubDeps {
  /** The server of a team that can keep a private copy, or null. */
  server(teamId: string): AgentServer | null
  /** One question to Claude Code with no tools. */
  ask(prompt: string): Promise<string>
}

interface Saved {
  agents: AgentView[]
  /** Files AgentDeck wrote into worktrees, with what it wrote: only those, unchanged, are ever written again. */
  written: Record<string, string>
  /** Server copies still to be removed. */
  removals: { id: string; teamId: string }[]
}

const REPORTS = '.agentdeck-agents'
const KEEP_RUNS = 20
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** A small file's text, without following a link. */
function readSmall(path: string, max = 1_000_000): string | null {
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  } catch {
    return null
  }
  try {
    const st = fstatSync(fd)
    return st.isFile() && st.size <= max ? readFileSync(fd, 'utf8') : null
  } finally {
    closeSync(fd)
  }
}

/** Every string inside a value: the report may be in a reply's text or in the message a subagent hands back with a tool. */
function strings(v: unknown, out: string[]): string[] {
  if (typeof v === 'string') out.push(v)
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out)
  return out
}

/** What the model (never you, never the instructions) wrote in a Claude Code transcript. */
function replies(transcript: string): string {
  const out: string[] = []
  for (const line of transcript.split('\n')) {
    if (!line.includes('agentdeck-report')) continue
    try {
      const j = JSON.parse(line) as { message?: { role?: string; content?: unknown } }
      if (j.message?.role === 'assistant') strings(j.message.content, out)
    } catch {
      /* a line still being written */
    }
  }
  return out.join('\n')
}

export interface Found {
  report: Report
  warning?: string
}

/** The report for a run from Claude Code's transcripts: the subagent's own reply, else the session agent's. */
export function claudeReport(worktree: string, run: Pick<AgentRun, 'id' | 'name'>): Found | { ended: true } | null {
  let ended = false
  let main: Report | null = null
  for (const file of claudeFiles(worktree)) {
    const dir = join(file.replace(/\.jsonl$/, ''), 'subagents')
    let names: string[] = []
    try {
      names = readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    } catch {
      /* none spawned */
    }
    for (const n of names) {
      const text = readSmall(join(dir, n), 50_000_000)
      if (!text?.includes(run.id)) continue
      let meta: { agentType?: string; finished?: boolean } = {}
      try {
        meta = JSON.parse(readSmall(join(dir, n.replace(/\.jsonl$/, '.meta.json'))) ?? '{}')
      } catch {
        /* being written */
      }
      const report = findReport(replies(text), run.id)
      if (report)
        return { report, ...(meta.agentType && meta.agentType !== run.name && { warning: `Ran as ${meta.agentType}, not as ${run.name}: your agent's tool limits did not apply.` }) }
      if (meta.finished) ended = true
    }
    const text = readSmall(file, 200_000_000)
    if (text?.includes(run.id)) main = findReport(replies(text), run.id) ?? main
  }
  if (main) return { report: main, warning: 'Written by the session’s own agent, not by your subagent.' }
  return ended ? { ended: true } : null
}

export class AgentHub {
  private state: Saved
  private runs: Record<string, AgentRun[]>

  constructor(
    private file: string,
    private runsFile: string,
    private deps: HubDeps
  ) {
    const s = readSaved<Partial<Saved>>(file, {})
    this.state = { agents: Array.isArray(s.agents) ? s.agents : [], written: s.written ?? {}, removals: Array.isArray(s.removals) ? s.removals : [] }
    this.runs = readSaved<Record<string, AgentRun[]>>(runsFile, {})
  }

  private persist(): void {
    writeWhole(this.file, JSON.stringify(this.state, null, 2), 0o600)
  }

  list(): AgentView[] {
    return [...this.state.agents].sort((a, b) => a.title.localeCompare(b.title))
  }

  /** The agents that can work on a project. */
  forRepo(repoKey: string): AgentView[] {
    return this.list().filter((a) => !a.project || a.project.key === repoKey)
  }

  get(id: string): AgentView {
    const a = this.state.agents.find((x) => x.id === id)
    if (!a) throw new Error('That agent no longer exists.')
    return a
  }

  /** Two of your agents must not want the same file in one worktree. */
  private clash(a: AgentDef): AgentView | undefined {
    return this.state.agents.find((x) => x.id !== a.id && x.name === a.name && (!x.project || !a.project || x.project.key === a.project.key))
  }

  /** Creates or changes an agent. Saved here first; the server copy, if switched on, follows. */
  async save(input: unknown): Promise<AgentView> {
    const clean = cleanAgent({ ...(input as object), updatedAt: new Date().toISOString() })
    const old = this.state.agents.find((x) => x.id === clean.id)
    const agent: AgentView = { ...clean, id: old?.id ?? randomUUID() }
    const other = this.clash(agent)
    if (other) throw new Error(`You already have an agent called "${other.title}".`)
    if (!old && this.state.agents.length >= AGENT_LIMITS.agents) throw new Error(`You can have at most ${AGENT_LIMITS.agents} agents.`)
    if (old?.backupTeam && old.backupTeam !== agent.backupTeam) this.state.removals.push({ id: old.id, teamId: old.backupTeam })
    this.state.removals = this.state.removals.filter((r) => !(r.id === agent.id && r.teamId === agent.backupTeam))
    this.state.agents = [...this.state.agents.filter((x) => x.id !== agent.id), agent]
    this.persist()
    await this.sync([agent.id])
    return this.get(agent.id)
  }

  /** Deletes an agent here, and its server copy when it had one. */
  async remove(id: string): Promise<void> {
    const a = this.get(id)
    this.state.agents = this.state.agents.filter((x) => x.id !== id)
    if (a.backupTeam) this.state.removals.push({ id, teamId: a.backupTeam })
    this.persist()
    await this.sync([])
  }

  /** Brings server copies up to date: these agents (default: those that failed before), and pending removals. */
  async sync(ids = this.state.agents.filter((a) => a.backupError).map((a) => a.id)): Promise<void> {
    for (const id of ids) {
      const a = this.state.agents.find((x) => x.id === id)
      if (!a?.backupTeam) {
        if (a) delete a.backupError
        continue
      }
      const server = this.deps.server(a.backupTeam)
      try {
        if (!server) throw new Error('That team has no server that can keep a private copy.')
        const { backupError: _, ...def } = a
        await server.saveAgent(def)
        delete a.backupError
      } catch (e) {
        a.backupError = /\b404\b/.test((e as Error).message) ? 'The team server is older than agents. Run its setup again to update it.' : (e as Error).message
      }
    }
    for (const r of [...this.state.removals]) {
      try {
        const server = this.deps.server(r.teamId)
        if (server) await server.removeAgent(r.id)
        this.state.removals = this.state.removals.filter((x) => x !== r)
      } catch {
        /* tried again next time */
      }
    }
    this.persist()
  }

  /** What a team's server holds that is missing here or differs: cleaned, as anything from a server must be. */
  async serverCopies(teamId: string): Promise<AgentDef[]> {
    const server = this.deps.server(teamId)
    if (!server) throw new Error('That team has no server that can keep a private copy.')
    const out: AgentDef[] = []
    for (const raw of await server.listAgents()) {
      try {
        const a = cleanAgent({ ...(raw as object), backupTeam: teamId })
        const mine = this.state.agents.find((x) => x.id === a.id)
        if (a.id && (!mine || sha(claudeAgentFile(mine)) !== sha(claudeAgentFile(a)))) out.push(a)
      } catch {
        /* one bad copy does not hide the others */
      }
    }
    return out
  }

  /**
   * Agents from a backup file or a server, cleaned again. One with the same id replaces yours only when `replace`;
   * one whose name is taken by another agent is left out.
   */
  restore(input: unknown[], replace: boolean): number {
    let n = 0
    for (const raw of input) {
      let a: AgentDef
      try {
        a = cleanAgent(raw)
      } catch {
        continue
      }
      const mine = this.state.agents.find((x) => x.id === a.id)
      const agent = { ...a, id: a.id || randomUUID() }
      if ((mine && !replace) || this.clash(agent) || (!mine && this.state.agents.length >= AGENT_LIMITS.agents)) continue
      this.state.agents = [...this.state.agents.filter((x) => x.id !== agent.id), agent]
      n++
    }
    if (n) this.persist()
    return n
  }

  async draft(description: string, answers: { question: string; answer: string }[]): Promise<DraftReply> {
    const text = String(description ?? '').trim()
    if (!text) throw new Error('Describe the agent first.')
    const given = (Array.isArray(answers) ? answers : []).map((a) => ({ question: String(a?.question ?? '').slice(0, 300), answer: String(a?.answer ?? '').slice(0, 2000) }))
    return readDraft(await this.deps.ask(draftPrompt(text, given)), given.length > 0)
  }

  // Sessions

  /**
   * Writes one file AgentDeck owns into a worktree. A file the repository or you already have there is never
   * overwritten: only what AgentDeck wrote itself, and nobody changed, is written again.
   */
  private async place(s: Session, rel: string, text: string): Promise<void> {
    const path = join(s.worktree, rel)
    if (!staysInside(s.worktree, path)) throw new Error(`${rel} is a link in this repository, so AgentDeck does not write there.`)
    if (existsSync(path)) {
      const tracked = (await git(s.worktree, ['ls-files', '--', rel])).trim()
      const current = readSmall(path)
      if (tracked || current === null || this.state.written[path] !== sha(current))
        throw new Error(`${rel} already exists and is not AgentDeck's, so it is left alone. Rename your agent to use it here.`)
    }
    mkdirSync(join(path, '..'), { recursive: true })
    await excludeInRepo(s.repo, `/${rel}`)
    writeOwnFile(path, text)
    this.state.written[path] = sha(text)
    this.persist()
  }

  /** Puts the agent where the session's CLI looks for it. Returns the file, and whether the CLI loads it as a subagent. */
  async install(s: Session, a: AgentDef): Promise<{ file: string; native: boolean }> {
    if (s.agent === 'shell') throw new Error('A shell session has no agent to ask.')
    const [dir, ext, body] = usesClaude(s.agent)
      ? ['.claude/agents', 'md', claudeAgentFile(a)]
      : s.agent === 'gemini'
        ? ['.gemini/agents', 'md', geminiAgentFile(a)]
        : s.agent === 'codex'
          ? ['.codex/agents', 'toml', codexAgentFile(a)]
          : [REPORTS, 'md', `${agentBody(a)}\n`]
    const file = `${dir}/${a.name}.${ext}`
    // The same name under another file name: only one of the two would load.
    if (usesClaude(s.agent)) {
      let others: string[] = []
      try {
        others = readdirSync(join(s.worktree, dir)).filter((f) => f.endsWith('.md') && f !== `${a.name}.md`)
      } catch {
        /* no folder yet */
      }
      if (others.some((f) => new RegExp(`^name:\\s*["']?${a.name}["']?\\s*$`, 'm').test(readSmall(join(s.worktree, dir, f)) ?? '')))
        throw new Error(`This repository already has a subagent called ${a.name}. Rename your agent to use it here.`)
    }
    await this.place(s, file, body)
    return { file, native: dir !== REPORTS }
  }

  runsFor(sessionId: string): AgentRun[] {
    return this.runs[sessionId] ?? []
  }

  /** A new run of an agent in a session: its file is put in place and the request to send is returned. */
  async start(s: Session, agentId: string): Promise<{ run: AgentRun; message: string }> {
    const a = this.get(agentId)
    if (a.project && a.project.key !== s.repoKey) throw new Error(`"${a.title}" is for ${a.project.name} only.`)
    const { file, native } = await this.install(s, a)
    const id = `AD-${randomBytes(6).toString('hex')}`
    const run: AgentRun = {
      id,
      sessionId: s.id,
      agentId: a.id,
      title: a.title,
      name: a.name,
      checklist: [...a.checklist],
      at: Date.now(),
      state: 'waiting',
      results: []
    }
    let message: string
    if (usesClaude(s.agent)) {
      message = `Use the ${a.name} subagent now to review this session's work. In its prompt give it the run id ${id}, what was asked for and what changed, and have it end with its report. If no ${a.name} subagent is available yet, run a general-purpose subagent and tell it to read and follow ${file}. Then show me its results without changing them.`
    } else {
      // Its reply cannot be read from here, so the report goes into a file.
      await excludeInRepo(s.repo, `/${REPORTS}/`)
      const how = native ? `Run the ${a.name} agent (${file}) on this session's work, or follow that file yourself if you cannot` : `Read ${file} and follow it on this session's work`
      message = `${how}. The run id is ${id}. When done, write only the report's JSON, unchanged, to ${REPORTS}/reports/${id}.json and show me the results.`
    }
    this.runs[s.id] = [run, ...this.runsFor(s.id)].slice(0, KEEP_RUNS)
    this.saveRuns()
    return { run, message }
  }

  /** A run that was never sent. */
  drop(run: AgentRun): void {
    this.runs[run.sessionId] = this.runsFor(run.sessionId).filter((r) => r.id !== run.id)
    this.saveRuns()
  }

  private saveRuns(): void {
    writeWhole(this.runsFile, JSON.stringify(this.runs), 0o600)
  }

  /** Looks for the reports still missing. `live`: the session's agent is still running. */
  refresh(s: Session, live: boolean): AgentRun[] {
    let changed = false
    for (const run of this.runsFor(s.id)) {
      // A report can still arrive after "missing" (the session was resumed).
      if (run.state !== 'waiting' && run.state !== 'missing') continue
      let found: ReturnType<typeof claudeReport> = null
      if (usesClaude(s.agent)) found = claudeReport(s.worktree, run)
      else {
        const path = join(s.worktree, REPORTS, 'reports', `${run.id}.json`)
        const text = staysInside(s.worktree, path) ? readSmall(path) : null
        const report = text ? parseReport(text) : null
        if (report) found = { report, warning: 'Passed on by the session’s own agent: AgentDeck cannot read this CLI’s replies.' }
      }
      if (found && 'report' in found) {
        Object.assign(run, evaluate(run.checklist, found.report), { reportedAt: Date.now() }, found.warning ? { warning: found.warning } : {})
        changed = true
        continue
      }
      const state = found || !live ? 'missing' : 'waiting'
      if (run.state !== state) {
        run.state = state
        changed = true
      }
    }
    if (changed) this.saveRuns()
    return this.runsFor(s.id)
  }

}

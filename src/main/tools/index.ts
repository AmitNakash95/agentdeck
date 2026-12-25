import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { usesClaude, type SaversView, type Session, type SharedTool, type TeamTool, type TeamToolsView, type ToolDraft, type ToolImportChoice, type ToolImportReview, type ToolsView, type ToolSuggestion } from '../../shared/types'
import { TOOL_NAME } from '../../shared/lessons'
import { CONTEXT, HOME, contextSlug } from '../store'
import { SAVER_COMMANDS, SAVER_IDS, SAVERS, saverInfo, saversMarkdown, saversOf, type Saver } from '../savers'
import { detect, type SessionLog } from './detect'
import { sha256 } from './hash'
import { claudeFiles, codexFiles, readSteps } from './reader'

/** Suggestions shown per project at a time: few and specific, like notifications. */
export const PER_PROJECT = 2
/** Sessions remembered after they are archived, so their history still counts. */
const KNOWN_LIMIT = 500

interface Known {
  worktree: string
  title: string
  agent: Session['agent']
  repoKey: string
  createdAt: number
}

interface State {
  accepted: TeamTool[]
  dismissed: string[]
  /** Suggestions already shown once (for "new suggestion" notifications). */
  seen: string[]
  known: Record<string, Known>
  /** Team commands you trusted: tool id → the sha256 of the exact content you read. */
  trusted?: Record<string, string>
  /** Token savers: yours per project, the ids each team admin switched on (last seen), and the ones you turned off here. */
  savers?: { projects: Record<string, { name: string; ids: string[] }>; teams: Record<string, string[]>; optOut: string[] }
}

/** Saver switches as saved on disk, with anything damaged dropped: only known shapes and ids of the right type survive. */
function cleanSavers(raw: unknown): NonNullable<State['savers']> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
  const projects: Record<string, { name: string; ids: string[] }> = {}
  for (const [key, p] of Object.entries(obj(r.projects))) {
    const o = obj(p)
    if (ids(o.ids).length) projects[key] = { name: typeof o.name === 'string' ? o.name : key.split('/').pop() || key, ids: ids(o.ids) }
  }
  return { projects, teams: Object.fromEntries(Object.entries(obj(r.teams)).map(([k, v]) => [k, ids(v)])), optOut: ids(r.optOut) }
}

export { sha256 }

export const CONDENSE = `#!/bin/sh
# Runs a command and prints what matters: errors and failures, then the last lines. The full output is saved
# to a private file whose path is printed at the end. Usage: condense 'npm test'   or   condense npm test
umask 077
log="\${TMPDIR:-/tmp}/agentdeck-$(date +%s)-$$.log"
if [ $# -eq 1 ]; then sh -c "$1" >"$log" 2>&1; else "$@" >"$log" 2>&1; fi
code=$?
lines=$(wc -l <"$log" | tr -d ' ')
if [ "$lines" -le 60 ]; then
  cat "$log"
else
  grep -n -i -E 'error|fail|panic|exception|traceback|✗|✕' "$log" | head -n 40
  echo '…'
  tail -n 20 "$log"
  echo "[condensed from $lines lines, exit code $code; full output: $log]"
fi
exit $code
`

const NAME = TOOL_NAME
/** A team tool's name is a file name in bin/: the team server's own rule, checked again here. */
const TEAM_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
/** What trusting a team command covers: where it runs, what it is called and what it says. */
const pinOf = (t: SharedTool) => sha256(JSON.stringify([t.repoKey, t.type, t.name, t.sha256]))

export class ToolFinder {
  private state: State
  private suggestions: ToolSuggestion[] = []
  private scannedAt?: number
  private sessionsRead = 0
  /** Each team's shared tools, from its server (team id → tools). */
  private team = new Map<string, SharedTool[]>()

  constructor(
    private sessions: () => Session[],
    private file = join(HOME, 'tools.json'),
    private contextRoot = CONTEXT
  ) {
    this.state = this.load()
  }

  private load(): State {
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<State>
      return {
        accepted: s.accepted ?? [],
        dismissed: s.dismissed ?? [],
        seen: s.seen ?? [],
        known: s.known ?? {},
        trusted: s.trusted ?? {},
        savers: cleanSavers(s.savers)
      }
    } catch {
      return { accepted: [], dismissed: [], seen: [], known: {}, trusted: {}, savers: cleanSavers(null) }
    }
  }

  private save(): void {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  /** Reads the transcripts of every session AgentDeck started (archived ones too) and finds the patterns. */
  scan(): ToolsView {
    for (const s of this.sessions())
      if (usesClaude(s.agent) || s.agent === 'codex')
        this.state.known[s.id] = { worktree: s.worktree, title: s.title, agent: s.agent, repoKey: s.repoKey, createdAt: s.createdAt }
    const ids = Object.keys(this.state.known).sort((a, b) => this.state.known[b].createdAt - this.state.known[a].createdAt)
    for (const id of ids.slice(KNOWN_LIMIT)) delete this.state.known[id]

    const known = Object.entries(this.state.known)
    const since = Math.min(Date.now(), ...known.map(([, k]) => k.createdAt))
    const codex = codexFiles(
      known.filter(([, k]) => k.agent === 'codex').map(([, k]) => k.worktree),
      since
    )
    const logs: SessionLog[] = []
    for (const [sessionId, k] of known) {
      const files = usesClaude(k.agent) ? claudeFiles(k.worktree) : (codex.get(k.worktree) ?? [])
      const steps = files.flatMap((f) => readSteps(f, k.worktree, usesClaude(k.agent) ? 'claude' : 'codex')).sort((a, b) => a.at - b.at)
      if (steps.length) logs.push({ sessionId, title: k.title, agent: k.agent, repoKey: k.repoKey, steps })
    }
    const skip = new Set([...this.state.dismissed, ...this.state.accepted.map((t) => t.id)])
    const perRepo = new Map<string, number>()
    this.suggestions = detect(logs).filter((s) => {
      if (skip.has(s.id)) return false
      const n = perRepo.get(s.repoKey) ?? 0
      perRepo.set(s.repoKey, n + 1)
      return n < PER_PROJECT
    })
    this.sessionsRead = logs.length
    this.scannedAt = Date.now()
    this.save()
    return this.view()
  }

  view(): ToolsView {
    return { suggestions: this.suggestions, accepted: this.state.accepted, scannedAt: this.scannedAt, sessionsRead: this.sessionsRead }
  }

  /** Suggestions not shown before; marks them shown. */
  fresh(): ToolSuggestion[] {
    const seen = new Set(this.state.seen)
    const fresh = this.suggestions.filter((s) => !seen.has(s.id))
    if (fresh.length) {
      this.state.seen = [...this.state.seen, ...fresh.map((s) => s.id)].slice(-1000)
      this.save()
    }
    return fresh
  }

  accept(id: string, edited: ToolDraft): ToolsView {
    const s = this.suggestions.find((x) => x.id === id)
    if (!s) throw new Error('That suggestion is gone. Scan again.')
    const name = String(edited?.name ?? '').trim()
    const content = String(edited?.content ?? '')
    if (!NAME.test(name)) throw new Error('Use a name of lowercase letters, digits and dashes (up to 40).')
    if (name === 'condense' || SAVER_COMMANDS.has(name)) throw new Error(`"${name}" is taken by AgentDeck. Pick another name.`)
    if (!content.trim() || content.length > 20_000) throw new Error('The tool is empty or too long.')
    if (s.draft.type === 'command' && this.state.accepted.some((t) => t.repoKey === s.repoKey && t.type === 'command' && t.name === name))
      throw new Error(`There is already a command called ${name} on this project.`)
    const tool: TeamTool = {
      id,
      pattern: s.pattern,
      repoKey: s.repoKey,
      repoName: s.repoName,
      type: s.draft.type,
      name,
      description: String(edited.description ?? s.draft.description).slice(0, 300),
      content,
      acceptedAt: Date.now()
    }
    this.state.accepted.push(tool)
    this.suggestions = this.suggestions.filter((x) => x.id !== id)
    this.save()
    this.deliver(s.repoKey)
    return this.view()
  }

  dismiss(id: string): ToolsView {
    if (!this.state.dismissed.includes(id)) this.state.dismissed.push(id)
    this.suggestions = this.suggestions.filter((x) => x.id !== id)
    this.save()
    return this.view()
  }

  remove(id: string): ToolsView {
    const tool = this.state.accepted.find((t) => t.id === id)
    this.state.accepted = this.state.accepted.filter((t) => t.id !== id)
    // Removed on purpose: don't suggest it again.
    if (!this.state.dismissed.includes(id)) this.state.dismissed.push(id)
    this.save()
    if (tool) this.deliver(tool.repoKey)
    return this.view()
  }

  /** A team's tools as read from its server; delivers every project whose tools changed. */
  setTeamTools(teamId: string, tools: SharedTool[]): void {
    const before = this.team.get(teamId) ?? []
    if (JSON.stringify(before) === JSON.stringify(tools)) return
    this.team.set(teamId, tools)
    for (const key of new Set([...before, ...tools].map((t) => t.repoKey))) this.deliver(key)
  }

  /** Lets a team command run in your sessions: pinned to the content you read. */
  trust(id: string, hash: string): void {
    const t = [...this.team.values()].flat().find((x) => x.id === id)
    if (!t) throw new Error('That tool is gone from the team.')
    if (sha256(t.content) !== t.sha256 || hash !== t.sha256 || !TEAM_NAME.test(t.name)) throw new Error('This tool changed since you read it. Read it again.')
    this.state.trusted = { ...this.state.trusted, [id]: pinOf(t) }
    this.save()
    this.deliver(t.repoKey)
  }

  untrust(id: string): void {
    const t = [...this.team.values()].flat().find((x) => x.id === id)
    const { [id]: _gone, ...rest } = this.state.trusted ?? {}
    this.state.trusted = rest
    this.save()
    if (t) this.deliver(t.repoKey)
  }

  /** How a team's tools look to you: trusted, changed since you trusted them, or refused. */
  teamView(teamId: string): TeamToolsView['tools'] {
    const trusted = this.state.trusted ?? {}
    return (this.team.get(teamId) ?? []).map((t) => {
      const tampered = sha256(t.content) !== t.sha256 || !TEAM_NAME.test(t.name) || (t.type !== 'command' && t.type !== 'note')
      return { ...t, tampered, trusted: !tampered && trusted[t.id] === pinOf(t), changed: !!trusted[t.id] && trusted[t.id] !== pinOf(t) }
    })
  }

  /** The team tools that run in a team's sessions on a project: approved notes, and approved commands you trusted. */
  teamToolsFor(teamId: string, repoKey: string): TeamTool[] {
    return this.teamView(teamId)
      .filter((t) => t.repoKey === repoKey && t.status === 'approved' && !t.tampered && (t.type === 'note' || t.trusted))
      .map((t) => ({ id: t.id, pattern: 'sequence' as const, repoKey, repoName: t.repoName, type: t.type, name: t.name, description: String(t.description).replace(/\s+/g, ' '), content: t.content, acceptedAt: Date.parse(t.createdAt) || 0 }))
  }

  /**
   * Writes a project's accepted tools into its context folder, which every session on it sees as .agentdeck/:
   * commands in bin/, and TOOLS.md that tells agents what is there. AgentDeck owns bin/ and TOOLS.md and rewrites them.
   */
  deliver(repoKey: string): void {
    const own = this.state.accepted.filter((t) => t.repoKey === repoKey)
    let teams: string[] = []
    try {
      teams = readdirSync(this.contextRoot)
    } catch {
      return
    }
    for (const team of teams) {
      const dir = join(this.contextRoot, team, contextSlug(repoKey))
      if (!existsSync(dir)) continue
      // Your own tools, then the team's (yours win on a name clash).
      const names = new Set(own.map((t) => `${t.type}:${t.name}`))
      // AgentDeck's own commands (condense, the token savers) are not replaced by a tool of the same name.
      const tools = [...own, ...this.teamToolsFor(team, repoKey).filter((t) => !names.has(`${t.type}:${t.name}`))].filter((t) => t.type !== 'command' || !SAVER_COMMANDS.has(t.name) && t.name !== 'condense')
      const savers = this.saversFor(team, repoKey)
      const bin = join(dir, 'bin')
      rmSync(bin, { recursive: true, force: true })
      rmSync(join(dir, 'TOOLS.md'), { force: true })
      if (!tools.length && !savers.length) continue
      mkdirSync(bin, { recursive: true })
      const write = (name: string, body: string) => {
        const f = join(bin, name)
        writeFileSync(f, body)
        chmodSync(f, 0o755)
      }
      const commands = tools.filter((t) => t.type === 'command')
      for (const t of commands) write(t.name, t.content)
      const notes = tools.filter((t) => t.type === 'note')
      if (notes.some((t) => t.pattern === 'heavy')) write('condense', CONDENSE)
      for (const s of savers) for (const c of s.scripts) write(c.name, c.content)
      writeFileSync(join(dir, 'TOOLS.md'), toolsMarkdown(commands, notes, savers))
    }
  }

  /** What a backup holds: every tool you accepted and every idea you dismissed. */
  exportState(): { accepted: TeamTool[]; dismissed: string[] } {
    return { accepted: this.state.accepted.map((t) => ({ ...t })), dismissed: [...this.state.dismissed] }
  }

  planImport(incoming: { accepted: TeamTool[]; dismissed: string[] }): ToolImportReview & { plan: Map<string, TeamTool | null> } {
    const review: ToolImportReview & { plan: Map<string, TeamTool | null> } = { added: [], unchanged: 0, conflicts: [], dismissed: incoming.dismissed.length, plan: new Map() }
    const sameTool = (a: TeamTool, b: TeamTool) => a.type === b.type && a.name === b.name && a.repoKey === b.repoKey && a.content.trim() === b.content.trim()
    for (const t of incoming.accepted) {
      const current =
        this.state.accepted.find((x) => x.id === t.id) ??
        this.state.accepted.find((x) => x.repoKey === t.repoKey && x.type === t.type && (t.type === 'command' ? x.name === t.name : x.content.trim() === t.content.trim()))
      if (current && sameTool(current, { ...t, name: current.type === 'note' ? current.name : t.name })) review.unchanged++
      else if (current) review.conflicts.push({ id: t.id, current, backup: t })
      else review.added.push(t)
      review.plan.set(t.id, current ?? null)
    }
    return review
  }

  /** Adds the tools you ticked and settles each conflict as you chose (keep is the default); merges dismissed ideas. */
  applyImport(incoming: { accepted: TeamTool[]; dismissed: string[] }, choices: Record<string, ToolImportChoice>) {
    const review = this.planImport(incoming)
    const result = { added: 0, replaced: 0, kept: 0 }
    const touched = new Set<string>()
    const unique = (t: TeamTool): TeamTool => {
      let name = t.name
      for (let n = 2; this.state.accepted.some((x) => x.repoKey === t.repoKey && x.type === 'command' && x.name === name); n++) name = `${t.name.slice(0, 36)}-${n}`
      return { ...t, name }
    }
    for (const t of review.added) {
      if (choices[t.id] !== 'add') continue
      this.state.accepted.push(t.type === 'command' ? unique(t) : t)
      touched.add(t.repoKey)
      result.added++
    }
    for (const c of review.conflicts) {
      const choice = choices[c.id]
      if (choice === 'replace') {
        this.state.accepted = this.state.accepted.map((x) => (x === c.current ? { ...c.backup, id: c.current.id } : x))
        result.replaced++
      } else if (choice === 'both') {
        this.state.accepted.push(unique({ ...c.backup, id: `${c.backup.id.slice(0, 50)}-${randomBytes(3).toString('hex')}` }))
        result.added++
      } else {
        result.kept++
        continue
      }
      touched.add(c.backup.repoKey)
      touched.add(c.current.repoKey)
    }
    this.state.dismissed = [...new Set([...this.state.dismissed, ...incoming.dismissed])]
    const skip = new Set([...this.state.dismissed, ...this.state.accepted.map((t) => t.id)])
    this.suggestions = this.suggestions.filter((s) => !skip.has(s.id))
    this.save()
    for (const key of touched) this.deliver(key)
    return result
  }

  /** Delivers every project's tools again (after a session's context folder appears). */
  deliverAll(): void {
    const team = [...this.team.values()].flat().map((t) => t.repoKey)
    const savers = Object.keys(this.state.savers?.projects ?? {})
    const sessions = this.sessions().map((s) => s.repoKey)
    for (const key of new Set([...this.state.accepted.map((t) => t.repoKey), ...team, ...savers, ...(this.hasTeamSavers() ? sessions : [])])) this.deliver(key)
  }

  // Token savers: built-in read-only scripts, off until switched on for a project (by you) or a team (by its admin).

  private hasTeamSavers(): boolean {
    return Object.values(this.state.savers?.teams ?? {}).some((ids) => ids.length > 0)
  }

  /** The savers a session of this team on this project gets: yours for the project, and the team's unless you turned them off here. */
  private saversFor(teamId: string, repoKey: string) {
    const st = this.state.savers
    const team = (st?.teams[teamId] ?? []).filter((id) => !st?.optOut.includes(id))
    return saversOf([...(st?.projects[repoKey]?.ids ?? []), ...team])
  }

  /** Every project you have sessions on, and what is switched on for each. */
  saversView(): Omit<SaversView, 'teams'> {
    const projects = new Map<string, { repoKey: string; repoName: string; enabled: string[] }>()
    for (const s of this.sessions()) projects.set(s.repoKey, { repoKey: s.repoKey, repoName: s.repoKey.split('/').pop() || s.repoKey, enabled: [] })
    for (const [repoKey, p] of Object.entries(this.state.savers?.projects ?? {})) projects.set(repoKey, { repoKey, repoName: p.name, enabled: [] })
    for (const p of projects.values()) p.enabled = (this.state.savers?.projects[p.repoKey]?.ids ?? []).filter((id) => SAVER_IDS.includes(id))
    return { catalog: SAVERS.map(saverInfo), projects: [...projects.values()].sort((a, b) => a.repoName.localeCompare(b.repoName)), optOut: this.state.savers?.optOut ?? [] }
  }

  /** The ids a team's admin switched on, as last read from its server. */
  teamSaverIds(teamId: string): string[] {
    return (this.state.savers?.teams[teamId] ?? []).filter((id) => SAVER_IDS.includes(id))
  }

  private saversState() {
    return (this.state.savers ??= { projects: {}, teams: {}, optOut: [] })
  }

  setSaver(repoKey: string, id: string, on: boolean): void {
    if (!SAVER_IDS.includes(id)) throw new Error('There is no such token saver.')
    if (!repoKey) throw new Error('Pick a project first.')
    const st = this.saversState()
    const cur = st.projects[repoKey] ?? { name: repoKey.split('/').pop() || repoKey, ids: [] }
    const ids = on ? [...new Set([...cur.ids, id])] : cur.ids.filter((x) => x !== id)
    if (ids.length) st.projects[repoKey] = { ...cur, ids }
    else delete st.projects[repoKey]
    this.save()
    this.deliver(repoKey)
  }

  /** What a team server says is on for the team. Delivers every project of that team's sessions again when it changed. */
  setTeamSavers(teamId: string, ids: string[]): void {
    const next = ids.filter((id) => SAVER_IDS.includes(id)).sort()
    const st = this.saversState()
    if (JSON.stringify(st.teams[teamId] ?? []) === JSON.stringify(next)) return
    if (next.length) st.teams[teamId] = next
    else delete st.teams[teamId]
    this.save()
    for (const key of new Set(this.sessions().filter((s) => s.teamId === teamId).map((s) => s.repoKey))) this.deliver(key)
  }

  /** You turn off (or back on) a saver your team's admin switched on, on this computer only. */
  optOutSaver(id: string, off: boolean): void {
    if (!SAVER_IDS.includes(id)) throw new Error('There is no such token saver.')
    const st = this.saversState()
    st.optOut = off ? [...new Set([...st.optOut, id])] : st.optOut.filter((x) => x !== id)
    this.save()
    this.deliverAll()
  }
}

export function toolsMarkdown(commands: TeamTool[], notes: TeamTool[], savers: Saver[] = []): string {
  const lines = [
    '# Tools for this project',
    '',
    'Made by AgentDeck from work that agents kept repeating here; the person you work with accepted each one.',
    'Use them instead of doing the same steps by hand. Run commands from the repository root.',
    ''
  ]
  if (commands.length) {
    lines.push('## Commands', '')
    for (const t of commands) lines.push(`- \`.agentdeck/bin/${t.name}\`: ${t.description}`)
    lines.push('')
  }
  if (notes.length) {
    lines.push('## Notes', '')
    for (const t of notes) lines.push(`- ${t.content.replace(/\s*\n\s*/g, ' ')}`)
    lines.push('')
  }
  lines.push(...saversMarkdown(savers))
  return lines.join('\n')
}

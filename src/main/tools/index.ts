import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Session, TeamTool, ToolDraft, ToolsView, ToolSuggestion } from '../../shared/types'
import { CONTEXT, HOME, contextSlug } from '../store'
import { detect, type SessionLog } from './detect'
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
}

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

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

export class ToolFinder {
  private state: State
  private suggestions: ToolSuggestion[] = []
  private scannedAt?: number
  private sessionsRead = 0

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
      return { accepted: s.accepted ?? [], dismissed: s.dismissed ?? [], seen: s.seen ?? [], known: s.known ?? {} }
    } catch {
      return { accepted: [], dismissed: [], seen: [], known: {} }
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
      if (s.agent === 'claude' || s.agent === 'codex')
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
      const files = k.agent === 'claude' ? claudeFiles(k.worktree) : (codex.get(k.worktree) ?? [])
      const steps = files.flatMap((f) => readSteps(f, k.worktree, k.agent as 'claude' | 'codex')).sort((a, b) => a.at - b.at)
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
    if (name === 'condense') throw new Error('"condense" is taken by AgentDeck. Pick another name.')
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

  /**
   * Writes a project's accepted tools into its context folder, which every session on it sees as .agentdeck/:
   * commands in bin/, and TOOLS.md that tells agents what is there. AgentDeck owns bin/ and TOOLS.md and rewrites them.
   */
  deliver(repoKey: string): void {
    const tools = this.state.accepted.filter((t) => t.repoKey === repoKey)
    let teams: string[] = []
    try {
      teams = readdirSync(this.contextRoot)
    } catch {
      return
    }
    for (const team of teams) {
      const dir = join(this.contextRoot, team, contextSlug(repoKey))
      if (!existsSync(dir)) continue
      const bin = join(dir, 'bin')
      rmSync(bin, { recursive: true, force: true })
      rmSync(join(dir, 'TOOLS.md'), { force: true })
      if (!tools.length) continue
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
      writeFileSync(join(dir, 'TOOLS.md'), toolsMarkdown(commands, notes))
    }
  }

  /** Delivers every project's tools again (after a session's context folder appears). */
  deliverAll(): void {
    for (const key of new Set(this.state.accepted.map((t) => t.repoKey))) this.deliver(key)
  }
}

export function toolsMarkdown(commands: TeamTool[], notes: TeamTool[]): string {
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
  return lines.join('\n')
}

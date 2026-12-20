import { createHash } from 'node:crypto'
import type { AgentId, ToolPattern, ToolSuggestion } from '../../shared/types'
import type { Step } from './reader'
import { AD_HOC, READ_ONLY, draftCommand, normalize, redact, splitCommand, type Template } from './template'

/**
 * The five patterns from docs/design/team-tools.md, as plain counting over the steps of each session. Pure: the same
 * transcripts always give the same suggestions.
 */

export interface SessionLog {
  sessionId: string
  title: string
  agent: AgentId
  repoKey: string
  steps: Step[]
}

/** Tokens an agent spends per tool call besides the output itself: reading the result and deciding the next step. */
export const TURN_TOKENS = 250
/** Output above this, per run on average, is worth condensing. */
export const HEAVY_TOKENS = 4000
/** What a condensed run still shows (summary and failures). */
const CONDENSED = 800
/** Think time between two calls counts up to this; longer gaps are the person, not the agent. */
const MAX_GAP_MS = 120_000

export const DESTRUCTIVE =
  /\brm\s+-\w*[rf]|\bgit\s+(reset\s+--hard|push\s+(-f\b|--force)|clean\s+-\w*f|checkout\s+--\s|branch\s+-D)|\b(drop|truncate)\s+(table|database|schema)\b|\bdocker\s+(system|volume)\s+prune/i

const repoName = (key: string) => key.split('/').pop() || key
const id = (pattern: ToolPattern, repo: string, key: string) => createHash('sha256').update(`${pattern}\0${repo}\0${key}`).digest('hex').slice(0, 12)
const short = (s: string) => redact(s.length > 200 ? `${s.slice(0, 199)}…` : s)
const minutes = (ms: number) => Math.round(ms / 6000) / 10

interface Run {
  log: SessionLog
  steps: Step[]
  templates: Template[]
}

function suggestion(
  pattern: ToolPattern,
  repoKey: string,
  key: string,
  runs: Run[],
  s: Pick<ToolSuggestion, 'title' | 'why' | 'draft'> & { tokens: number; ms: number }
): ToolSuggestion {
  const bySession = new Map<string, Run>()
  for (const r of runs) bySession.set(r.log.sessionId, r) // the latest run in each session
  const evidence = [...bySession.values()]
    .sort((a, b) => (b.steps[0]?.at ?? 0) - (a.steps[0]?.at ?? 0))
    .slice(0, 3)
    .map((r) => ({ sessionId: r.log.sessionId, title: r.log.title, agent: r.log.agent, at: r.steps[0]?.at ?? 0, steps: r.steps.map((st) => short(st.raw)) }))
  return {
    id: id(pattern, repoKey, key),
    pattern,
    repoKey,
    repoName: repoName(repoKey),
    title: s.title,
    why: s.why,
    sessions: bySession.size,
    occurrences: runs.length,
    saving: { tokens: Math.round(s.tokens), minutes: minutes(s.ms) },
    evidence,
    draft: s.draft
  }
}

/** A short command name from a template: "npm run test:unit -- <path>" → "npm-run-test-unit". */
export function commandName(t: string): string {
  const words = t
    .split(' ')
    .filter((w) => !w.startsWith('<') && !w.startsWith('-') && !/^(&&|\|\||\||;|2>&1|sudo|npx|env)$/.test(w))
    .slice(0, 3)
  return (
    words
      .join('-')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'task'
  )
}

const code = (s: string) => `\`${s.replace(/`/g, "'")}\``

const ARG: Record<string, string> = { path: 'file', n: 'number', hash: 'commit', str: 'text', branch: 'branch', url: 'url' }

function script(name: string, description: string, lines: string[], params: string[]): string {
  const usage = params.map((k) => `<${ARG[k] ?? k}>`).join(' ')
  return [
    '#!/bin/sh',
    `# ${description}`,
    `# Usage: .agentdeck/bin/${name}${usage ? ` ${usage}` : ''}`,
    '# Made by AgentDeck from your agents\' sessions; edit it freely.',
    'set -e',
    ...(params.length ? [`[ $# -ge ${params.length} ] || { echo "usage: .agentdeck/bin/${name} ${usage}" >&2; exit 2; }`] : []),
    'cd "$(git rev-parse --show-toplevel)"',
    ...lines,
    ''
  ].join('\n')
}

/**
 * The session's commands, a chained line split into its parts. A part before the last in a chain that went on
 * succeeded (&&), so only the last part carries the line's result and output.
 */
function bashRuns(log: SessionLog): { step: Step; t: Template }[] {
  const out: { step: Step; t: Template }[] = []
  for (const step of log.steps) {
    if (step.kind !== 'bash') continue
    const parts = splitCommand(step.raw)
    parts.forEach((raw, i) => {
      const t = normalize(raw)
      const last = i === parts.length - 1
      if (t) out.push({ step: last ? { ...step, raw } : { ...step, raw, ok: true, rejected: false, outTokens: 0, ms: 0 }, t })
    })
  }
  return out
}

const doing = (x: { t: Template }) => !READ_ONLY.test(x.t.text) && !AD_HOC.test(x.t.text)

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const it of items) m.set(key(it), [...(m.get(key(it)) ?? []), it])
  return m
}

/** The same 2–4 commands in a row, in at least 3 sessions on a project → one command. */
function sequences(logs: SessionLog[]): ToolSuggestion[] {
  const found = new Map<string, Run[]>()
  for (const log of logs) {
    const bash = bashRuns(log).filter(doing)
    for (let len = 2; len <= 4; len++) {
      for (let i = 0; i + len <= bash.length; i++) {
        const w = bash.slice(i, i + len)
        const texts = w.map((x) => x.t.text)
        if (new Set(texts).size < len || w.some((x) => !x.step.ok)) continue
        const key = `${log.repoKey}\0${texts.join('\n')}`
        found.set(key, [...(found.get(key) ?? []), { log, steps: w.map((x) => x.step), templates: w.map((x) => x.t) }])
      }
    }
  }
  const kept = [...found.entries()]
    .map(([key, runs]) => ({ key, runs, sessions: new Set(runs.map((r) => r.log.sessionId)).size, texts: key.split('\0')[1].split('\n') }))
    .filter((c) => c.sessions >= 3)
  // A sequence inside a longer one seen in as many sessions is the same habit: keep the longer.
  const dominated = (c: (typeof kept)[0]) =>
    kept.some(
      (o) =>
        o !== c &&
        o.key.split('\0')[0] === c.key.split('\0')[0] &&
        o.texts.length > c.texts.length &&
        o.sessions >= c.sessions &&
        o.texts.join('\n').includes(c.texts.join('\n'))
    )
  return kept
    .filter((c) => !dominated(c))
    .map((c) => {
      const repo = c.key.split('\0')[0]
      const params: string[] = []
      const lines = c.texts.map((_, i) => {
        const d = draftCommand(
          c.runs.map((r) => r.templates[i]),
          params.length + 1
        )
        params.push(...d.params)
        return d.command
      })
      let ms = 0
      for (const r of c.runs)
        for (let i = 1; i < r.steps.length; i++) ms += Math.min(MAX_GAP_MS, Math.max(0, r.steps[i].at - (r.steps[i - 1].at + r.steps[i - 1].ms)))
      const name = commandName(c.texts[c.texts.length - 1])
      const description = `Runs ${c.texts.length} steps your agents keep doing in order: ${c.texts.map((t) => t.split(' ').slice(0, 3).join(' ')).join(' → ')}`
      return suggestion('sequence', repo, c.texts.join('\n'), c.runs, {
        title: `One command for ${c.texts.map((t) => code(t.split(' ').slice(0, 3).join(' '))).join(' → ')}`,
        why: `Agents ran these ${c.texts.length} commands in this order ${c.runs.length} times in ${c.sessions} sessions.`,
        tokens: c.runs.length * (c.texts.length - 1) * TURN_TOKENS,
        ms,
        draft: { type: 'command', name, description, content: script(name, description, lines, params) }
      })
    })
}

/** A command whose output is large every time → run it condensed. */
function heavy(logs: SessionLog[]): ToolSuggestion[] {
  const all = logs.flatMap((log) => bashRuns(log).map((x) => ({ ...x, log })))
  const out: ToolSuggestion[] = []
  for (const [key, runs] of groupBy(all, (x) => `${x.log.repoKey}\0${x.t.text}`)) {
    const sessions = new Set(runs.map((r) => r.log.sessionId)).size
    const avg = runs.reduce((n, r) => n + r.step.outTokens, 0) / runs.length
    if (runs.length < 3 || sessions < 2 || avg < HEAVY_TOKENS) continue
    const [repo, text] = key.split('\0')
    const latest = runs[runs.length - 1].step.raw
    out.push(
      suggestion(
        'heavy',
        repo,
        text,
        runs.map((r) => ({ log: r.log, steps: [r.step], templates: [r.t] })),
        {
          title: `Condense the output of ${code(text.split(' ').slice(0, 4).join(' '))}`,
          why: `It printed about ${Math.round(avg / 100) / 10}k tokens each of the ${runs.length} times agents ran it, and they read all of it.`,
          tokens: runs.reduce((n, r) => n + Math.max(0, r.step.outTokens - CONDENSED), 0),
          ms: 0,
          draft: {
            type: 'note',
            name: `condense-${commandName(text)}`,
            description: `Run ${text} condensed`,
            content: `Run ${code(latest)} as ${code(`.agentdeck/bin/condense ${latest}`)}: it prints the summary and the failures, and saves the full output to a file you can read if you need more.`
          }
        }
      )
    )
  }
  return out
}

/** A command fails, a setup step fixes it, it passes: run the setup first. */
function fixLoops(logs: SessionLog[]): ToolSuggestion[] {
  const found: { log: SessionLog; a: { step: Step; t: Template }; b: { step: Step; t: Template }; again: Step }[] = []
  for (const log of logs) {
    const bash = bashRuns(log)
    for (let i = 0; i < bash.length - 2; i++) {
      const a = bash[i]
      if (a.step.ok || a.step.rejected) continue
      const b = bash[i + 1]
      if (!b.step.ok || b.t.text === a.t.text || !doing(b)) continue
      const again = bash.slice(i + 2, i + 4).find((x) => x.t.text === a.t.text && x.step.ok)
      if (again) found.push({ log, a, b, again: again.step })
    }
  }
  const out: ToolSuggestion[] = []
  for (const [key, runs] of groupBy(found, (f) => `${f.log.repoKey}\0${f.a.t.text}\0${f.b.t.text}`)) {
    const sessions = new Set(runs.map((r) => r.log.sessionId)).size
    if (sessions < 2) continue
    const [repo, aText, bText] = key.split('\0')
    const setup = draftCommand(runs.map((r) => r.b.t))
    const main = draftCommand(
      runs.map((r) => r.a.t),
      1 + setup.params.length
    )
    const description = `Runs ${bText.split(' ').slice(0, 3).join(' ')} first, then ${aText.split(' ').slice(0, 3).join(' ')}`
    out.push(
      suggestion(
        'fixloop',
        repo,
        `${aText}\n${bText}`,
        runs.map((r) => ({ log: r.log, steps: [r.a.step, r.b.step, r.again], templates: [r.a.t, r.b.t] })),
        {
          title: `Run ${code(bText.split(' ').slice(0, 4).join(' '))} before ${code(aText.split(' ').slice(0, 4).join(' '))}`,
          why: `In ${sessions} sessions, ${code(aText)} failed until the agent ran ${code(bText)}, then it passed.`,
          tokens: runs.reduce((n, r) => n + r.a.step.outTokens + r.b.step.outTokens + 2 * TURN_TOKENS, 0),
          ms: runs.reduce((n, r) => n + Math.max(0, r.b.step.at + r.b.step.ms - r.a.step.at), 0),
          draft: { type: 'command', name: commandName(aText), description, content: script(commandName(aText), description, [setup.command, main.command], [...setup.params, ...main.params]) }
        }
      )
    )
  }
  return out
}

/** The same files read at the start of most sessions → tell agents up front. */
function orientation(logs: SessionLog[]): ToolSuggestion[] {
  const out: ToolSuggestion[] = []
  for (const [repo, repoLogs] of groupBy(logs, (l) => l.repoKey)) {
    const reading = repoLogs.filter((l) => l.steps.some((s) => s.kind === 'read'))
    if (reading.length < 3) continue
    const count = new Map<string, number>()
    const early = new Map<string, Step[]>()
    for (const l of reading) {
      const reads = l.steps.slice(0, 12).filter((s) => s.kind === 'read' && s.raw && !s.raw.startsWith('/') && !s.raw.startsWith('.agentdeck'))
      early.set(l.sessionId, reads)
      for (const f of new Set(reads.map((s) => s.raw))) count.set(f, (count.get(f) ?? 0) + 1)
    }
    const files = [...count.entries()]
      .filter(([, n]) => n >= 3 && n >= reading.length / 2)
      .sort((a, b) => b[1] - a[1])
      .map(([f]) => f)
      .slice(0, 8)
    if (files.length < 2) continue
    const runs = reading
      .map((l) => ({ log: l, steps: early.get(l.sessionId)!.filter((s) => files.includes(s.raw)), templates: [] }))
      .filter((r) => r.steps.length)
    out.push(
      suggestion('orientation', repo, files.join('\n'), runs, {
        title: `Point agents at the ${files.length} files they always start with`,
        why: `Most sessions on this project began by finding and reading the same ${files.length} files.`,
        tokens: runs.length * files.length * TURN_TOKENS,
        ms: 0,
        draft: {
          type: 'note',
          name: 'read-first',
          description: 'Files to read first',
          content: `Start by reading these, in this order: ${files.map(code).join(', ')}.`
        }
      })
    )
  }
  return out
}

/** A destructive command you said no to → a standing "don't". */
function risky(logs: SessionLog[]): ToolSuggestion[] {
  const all = logs.flatMap((log) => bashRuns(log).map((x) => ({ ...x, log })))
  const out: ToolSuggestion[] = []
  const denied = all.filter((x) => x.step.rejected && DESTRUCTIVE.test(x.step.raw))
  for (const [key, runs] of groupBy(denied, (x) => `${x.log.repoKey}\0${x.t.text}`)) {
    const [repo, text] = key.split('\0')
    const n = new Set(runs.map((r) => r.log.sessionId)).size
    out.push(
      suggestion(
        'risky',
        repo,
        text,
        runs.map((r) => ({ log: r.log, steps: [r.step], templates: [r.t] })),
        {
          title: `Agents should not run ${code(text.split(' ').slice(0, 4).join(' '))}`,
          why: `You stopped an agent from running it at the permission prompt ${runs.length === 1 ? 'once' : `${runs.length} times`}${n > 1 ? ` in ${n} sessions` : ''}.`,
          tokens: 0,
          ms: 0,
          draft: {
            type: 'note',
            name: `guard-${commandName(text)}`,
            description: `Do not run ${text}`,
            content: `Do not run ${code(text)} (or anything like it). It was stopped at the permission prompt before. If it really seems needed, explain why and ask first.`
          }
        }
      )
    )
  }
  return out
}

/** Minimum estimated saving for a suggestion to be worth your attention (guards are always shown). */
export const MIN_TOKENS = 3000
export const MIN_MINUTES = 3

/** Every suggestion over the threshold: guards first, then the biggest saving. */
export function detect(logs: SessionLog[]): ToolSuggestion[] {
  const all = [...risky(logs), ...sequences(logs), ...fixLoops(logs), ...heavy(logs), ...orientation(logs)]
  const worth = (s: ToolSuggestion) => s.pattern === 'risky' || s.saving.tokens >= MIN_TOKENS || s.saving.minutes >= MIN_MINUTES
  const rank = (s: ToolSuggestion) => (s.pattern === 'risky' ? Infinity : s.saving.tokens + s.saving.minutes * 1000)
  return all.filter(worth).sort((a, b) => rank(b) - rank(a))
}

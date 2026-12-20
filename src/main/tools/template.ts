/**
 * Command templates: two runs of "the same command" with different files, numbers or names compare equal.
 * `npm test -- src/search/rank.test.ts` → `npm test -- <path>`. The slot values are kept: a slot that never changes
 * across runs is a constant, one that does becomes a parameter of the drafted script.
 */

export type SlotKind = 'path' | 'n' | 'hash' | 'str' | 'branch' | 'url'

export interface Template {
  /** For display and comparison: slots shown as <kind>. */
  text: string
  slots: { kind: SlotKind; value: string }[]
}

/** Commands longer than this are scripts in themselves (heredocs, one-off pipelines): not worth comparing. */
const MAX = 300

// One token: a quoted string, or a run of non-space characters.
const TOKEN = /"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g

function classify(tok: string): SlotKind | null {
  if (/^["']/.test(tok)) return 'str'
  if (/^[a-z]+:\/\/\S+$/i.test(tok)) return 'url'
  if (/^(agent|feature|fix|feat|chore|release)\/[\w.-]+$/.test(tok)) return 'branch'
  if (/^[0-9a-f]{7,40}$/.test(tok) && /[a-f]/.test(tok) && /\d/.test(tok)) return 'hash'
  if (/^-?\d+(\.\d+)?$/.test(tok)) return 'n'
  // A path: has a slash or a file extension, and is not an option or a package spec like @scope/name.
  if (!tok.startsWith('-') && !tok.startsWith('@') && (/\//.test(tok) || /^[\w.-]+\.[a-z][a-z0-9]{0,5}$/i.test(tok))) return 'path'
  return null
}

/**
 * Splits a command line on && ; || outside quotes: agents chain steps, and each is a step of its own.
 * A line with a heredoc or a subshell is left whole.
 */
export function splitCommand(raw: string): string[] {
  if (raw.includes('<<') || raw.includes('$(') || raw.includes('`') || /(^|[\s;])(for|while|until|if|case|do|then)\s/.test(raw)) return [raw.trim()]
  const parts: string[] = []
  let cur = ''
  let quote = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (quote) {
      if (ch === quote && raw[i - 1] !== '\\') quote = ''
      cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
    } else if ((ch === '&' && raw[i + 1] === '&') || (ch === '|' && raw[i + 1] === '|')) {
      parts.push(cur)
      cur = ''
      i++
    } else if (ch === ';' || ch === '\n') {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  return parts.map((p) => p.trim()).filter(Boolean)
}

/** Commands that only read or report: they are how agents look around, not a procedure worth a script. */
export const READ_ONLY =
  /^(cat|less|grep|rg|ag|head|tail|ls|tree|find|fd|wc|echo|printf|pwd|which|type|file|stat|du|df|sleep|true|cd|sed -n|awk|jq|git (status|log|diff|show|branch|remote|rev-parse|ls-files|blame|stash list)|gh (pr|run|issue) (view|list|checks)|dk (show|find|map|brief|status|recall|pr|prs|ci))\b/

/** One-off programs passed inline (python -c, node -e, sed -i edits) and variable assignments: never the same work twice. */
export const AD_HOC = /^(\w+=\S*$|(python3?|node|ruby|perl|bash|sh|zsh)\s+-\w*[ce]\b|sed\s+-i|perl\s+-\w*p\w*i|awk\b)/

/** The template of one shell command, or null for one too long or empty to compare. */
export function normalize(raw: string): Template | null {
  let cmd = raw.trim().replace(/\s+/g, ' ')
  // Agents often prefix "cd <the worktree> &&": it says nothing about the work.
  cmd = cmd.replace(/^cd \S+ && /, '')
  // Output filters (| tail -5, 2>&1 | grep …) change how much is read, not what was done.
  cmd = cmd.replace(/(\s+2>&1)?(\s+\|\s+(head|tail|grep|egrep|wc|sort|uniq|cut|less|cat)\b[^|]*)+$/, '').replace(/\s+2>&1$/, '')
  if (!cmd || cmd.length > MAX || cmd.includes('<<')) return null
  const slots: Template['slots'] = []
  const parts: string[] = []
  for (const tok of cmd.match(TOKEN) ?? []) {
    // --flag=value: keep the flag, slot the value.
    const eq = /^(--?[\w-]+=)(.+)$/.exec(tok)
    const [head, body] = eq ? [eq[1], eq[2]] : ['', tok]
    const prev = parts[parts.length - 1]
    const kind = /^(-b|-B|-c|checkout|switch|rebase|merge)$/.test(prev ?? '') && !/^["'-]/.test(body) && !/\.\w+$/.test(body) ? 'branch' : classify(body)
    if (kind) {
      slots.push({ kind, value: body })
      parts.push(`${head}<${kind}>`)
    } else parts.push(tok)
  }
  return { text: parts.join(' '), slots }
}

/**
 * Rebuilds a command from runs of one template: slots that were the same every time stay as they were, slots that
 * varied become required arguments ("$1", "$2", ..., numbered from `first`).
 */
export function draftCommand(runs: Template[], first = 1): { command: string; params: SlotKind[] } {
  const latest = runs[runs.length - 1]
  const params: SlotKind[] = []
  let i = 0
  const command = latest.text.replace(/<(path|n|hash|str|branch|url)>/g, () => {
    const k = i++
    const values = new Set(runs.map((r) => r.slots[k]?.value))
    if (values.size === 1) return latest.slots[k].value
    params.push(latest.slots[k].kind)
    return `"$${first + params.length - 1}"`
  })
  return { command, params }
}

/** Secrets never reach a suggestion's evidence or draft. */
export function redact(s: string): string {
  return s
    .replace(/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, '$1-…')
    .replace(/\b(gh[pousr]_|github_pat_|glpat-|xox[abp]-|AKIA|ASIA)[A-Za-z0-9_-]{8,}/g, '$1…')
    .replace(/\badk1_[A-Za-z0-9_-]+/g, 'adk1_…')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi, '$1…')
    .replace(/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1…')
    .replace(/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1…@')
}

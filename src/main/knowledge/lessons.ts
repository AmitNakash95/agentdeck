import { cleanTags, oneLine, type NoteType } from './note'
import { tokens } from './search'
import type { Context, Vault } from './vault'

/** The part of a team lesson the vault needs (the `Learning` of AgentDeck). */
export interface LessonLike {
  id: string
  repo: string
  text: string
  author: string
  session: string
  agent: string
  createdAt: string
  /** Suggested or rejected: not imported (only what a person approved becomes a note). */
  status?: string
}

/** Something AgentDeck knows that becomes one note: a team lesson, a team tool, a skill. */
export interface Item {
  /** What makes the import idempotent, e.g. `agentdeck-lesson:<id>`. */
  source: string
  title: string
  body: string
  type: NoteType
  project: string
  author: string
  agent: string
  session: string
  team: string
  created: string
}

/** A lesson's first line is its title: short, no trailing full stop. */
export function lessonTitle(text: string): string {
  const first = oneLine(text.trim().split(/\r?\n/)[0]).replace(/^[-*•]\s+/, '').replace(/[.:;]+$/, '')
  if (first.length <= 100) return first
  return `${first.slice(0, 97).replace(/\s+\S*$/, '')}…`
}

/** Tags the vault already uses that the text is about (a tag's words all appear in it). Never invents one: at most three. */
export function guessTags(text: string, inUse: string[]): string[] {
  const words = new Set(tokens(text))
  const out: string[] = []
  for (const t of inUse) {
    const parts = tokens(t.replace(/[/_-]+/g, ' '))
    if (t.length >= 2 && parts.length && parts.every((p) => words.has(p))) out.push(t)
    if (out.length === 3) break
  }
  return out
}

/**
 * Items → one note each, one way, once each: an item already in the vault (its source is the note's `source`) is skipped,
 * and one whose note you deleted is not brought back (`seen` remembers it). Returns how many notes were added.
 */
export async function importItems(vault: Vault, items: Item[], seen: Set<string>): Promise<{ added: number; seen: Set<string> }> {
  const notes = vault.notes()
  const have = new Set(notes.map((n) => n.source))
  const tags = vault.tagsInUse(notes)
  let added = 0
  for (const it of items) {
    if (seen.has(it.source) || have.has(it.source)) {
      seen.add(it.source)
      continue
    }
    if (!it.title) continue
    const ctx: Context = {
      project: oneLine(it.project),
      author: oneLine(it.author),
      agent: oneLine(it.agent),
      session: oneLine(it.session),
      team: it.team,
      origin: 'import',
      source: it.source,
      created: it.created,
      deferIndexes: true
    }
    const r = await vault.save({ title: it.title, body: it.body, type: it.type, tags: cleanTags(guessTags(`${it.title} ${it.body}`, tags)) }, ctx)
    if (r.status === 'created') added++
    // Duplicates and rejected items are remembered too, so each is looked at once.
    seen.add(it.source)
  }
  if (added) await vault.refresh()
  return { added, seen }
}

/** Team lessons → notes (type lesson, in the project's folder). */
export function lessonItems(team: string, lessons: LessonLike[]): Item[] {
  return lessons.filter((l) => !l.status).map((l) => ({
    source: `agentdeck-lesson:${l.id}`,
    title: lessonTitle(l.text),
    body: l.text.trim(),
    type: 'lesson' as const,
    project: l.repo,
    author: l.author,
    agent: l.agent,
    session: l.session,
    team,
    created: l.createdAt
  }))
}

export const importLessons = (vault: Vault, team: string, lessons: LessonLike[], seen: Set<string>) => importItems(vault, lessonItems(team, lessons), seen)

/** What a team tool or skill looks like to the importer. */
export interface Reference {
  id: string
  kind: 'tool' | 'skill'
  name: string
  description: string
  /** Tools: the repository. Skills: '' (they belong to a team). */
  project: string
  /** A command's usage line, a skill's file list, a note's text. */
  detail: string
  /** A short script or SKILL.md, shown in a code block (omitted if long). */
  code?: string
  author: string
  team: string
  created: string
}

export function referenceItems(refs: Reference[]): Item[] {
  return refs.map((r) => {
    const code = r.code && r.code.length <= 2500 && !r.code.includes('```') ? `\n\n\`\`\`\n${r.code.trim()}\n\`\`\`` : ''
    return {
      source: `agentdeck-${r.kind}:${r.id}`,
      title: `${r.kind === 'tool' ? 'Tool' : 'Skill'}: ${r.name}`,
      body: `**When:** ${oneLine(r.description) || r.name}\n**Do:** ${r.detail}${code}`,
      type: r.kind,
      project: r.project,
      author: r.author,
      agent: 'agentdeck',
      session: '',
      team: r.team,
      created: r.created
    }
  })
}

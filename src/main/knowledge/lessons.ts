import { oneLine } from './note'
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
}

/** A lesson's first line is its title: short, no trailing full stop. */
export function lessonTitle(text: string): string {
  const first = oneLine(text.trim().split(/\r?\n/)[0]).replace(/^[-*•]\s+/, '').replace(/[.:;]+$/, '')
  if (first.length <= 100) return first
  return `${first.slice(0, 97).replace(/\s+\S*$/, '')}…`
}

/**
 * Team lessons → one note each in the project's folder, one way. Idempotent: a lesson already in the vault (its id is
 * the note's `source`) is skipped, and one whose note you deleted is not brought back. Returns how many were added.
 */
export async function importLessons(vault: Vault, team: string, lessons: LessonLike[], seen: Set<string>): Promise<{ added: number; seen: Set<string> }> {
  const have = new Set(vault.notes().map((n) => n.source))
  let added = 0
  for (const l of lessons) {
    const source = `agentdeck-lesson:${l.id}`
    if (seen.has(source) || have.has(source)) {
      seen.add(source)
      continue
    }
    const text = l.text.trim()
    const title = lessonTitle(text)
    if (!title) continue
    const ctx: Context = { project: oneLine(l.repo), author: oneLine(l.author), agent: oneLine(l.agent), session: oneLine(l.session), team, origin: 'import', source, created: l.createdAt, deferIndexes: true }
    const r = await vault.save({ title, body: text, type: 'lesson' }, ctx)
    if (r.status === 'created') added++
    // Duplicates and rejected lessons are remembered too, so each is looked at once.
    seen.add(source)
  }
  if (added) await vault.refresh()
  return { added, seen }
}

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AppCommand, Notice, NoticeKind } from '../shared/types'

const KEEP = 100

/** What the two commands are about: a newer notice about the same thing replaces the older one. */
const about = (kind: NoticeKind, c: AppCommand) => `${kind}:${c.type}:${'id' in c ? c.id : 'key' in c ? c.key : ''}`

/**
 * Every notice AgentDeck raises, kept for the bell whether or not a desktop notification was shown: you may have been
 * looking at the window, have that kind turned off, or be away.
 */
export class Inbox {
  private items: Notice[]

  constructor(
    private readonly file: string,
    private readonly changed: (items: Notice[]) => void = () => undefined
  ) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as Notice[]
      this.items = Array.isArray(saved) ? saved.filter((n) => n?.id && n.command?.type).slice(0, KEEP) : []
    } catch {
      this.items = []
    }
  }

  list(): Notice[] {
    return this.items
  }

  add(note: { kind: NoticeKind; title: string; body: string; command: AppCommand }): void {
    const id = about(note.kind, note.command)
    // Tools and updates have no id of their own: the newest one says it all.
    const { kind, title, body, command } = note
    this.save([{ id, kind, title, body, command, at: Date.now(), read: false }, ...this.items.filter((n) => n.id !== id)])
  }

  /** Marks one, or all, as seen. */
  read(id?: string): void {
    this.save(this.items.map((n) => (!id || n.id === id ? { ...n, read: true } : n)))
  }

  /** Removes one, or all. */
  dismiss(id?: string): void {
    this.save(id ? this.items.filter((n) => n.id !== id) : [])
  }

  private save(items: Notice[]): void {
    this.items = items.slice(0, KEEP)
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(this.items), { mode: 0o600 })
    } catch {
      /* kept in memory: the bell still works until you quit */
    }
    this.changed(this.items)
  }
}

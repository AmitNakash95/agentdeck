import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Inbox } from './inbox'

const note = (id: string, title = 'Needs you') => ({ kind: 'waiting' as const, title, body: 'app', command: { type: 'open-session' as const, id } })

describe('the notice list behind the bell', () => {
  it('keeps one per thing, newest first, and remembers across restarts', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'agentdeck-inbox-')), 'sub', 'notices.json')
    const changed = vi.fn()
    const inbox = new Inbox(file, changed)
    inbox.add(note('a'))
    inbox.add(note('b'))
    inbox.add(note('a', 'Again'))
    expect(inbox.list().map((n) => n.title)).toEqual(['Again', 'Needs you'])
    expect(changed).toHaveBeenCalledTimes(3)
    inbox.read(inbox.list()[0].id)
    expect(inbox.list().map((n) => n.read)).toEqual([true, false])
    inbox.read()
    expect(new Inbox(file).list().every((n) => n.read)).toBe(true)
    inbox.dismiss(inbox.list()[0].id)
    expect(inbox.list()).toHaveLength(1)
    inbox.dismiss()
    expect(new Inbox(file).list()).toEqual([])
  })

  it('holds a hundred at most, and works when it cannot be saved', () => {
    const inbox = new Inbox('/dev/null/no')
    for (let i = 0; i < 105; i++) inbox.add(note(String(i)))
    expect(inbox.list()).toHaveLength(100)
    expect(inbox.list()[0].command).toEqual({ type: 'open-session', id: '104' })
    inbox.add({ kind: 'tool', title: 'Idea', body: '', command: { type: 'tools' } })
    inbox.add({ kind: 'invite', title: 'Plan', body: '', command: { type: 'open-plan', key: 't/q' } })
    expect(inbox.list()[0].title).toBe('Plan')
  })
})

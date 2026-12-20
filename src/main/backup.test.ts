import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/types'
import { BackupScheduler, prune } from './backup'

const tmp = () => mkdtempSync(join(tmpdir(), 'adk-bk-'))

describe('scheduled backups', () => {
  it('keeps the newest files it wrote and nothing else is touched', () => {
    const dir = tmp()
    for (const d of ['2026-12-01-0900', '2026-12-02-0900', '2026-12-03-0900']) writeFileSync(join(dir, `agentdeck-lessons-${d}.md`), '')
    writeFileSync(join(dir, 'notes.md'), '')
    prune(dir, 2)
    expect(readdirSync(dir).sort()).toEqual(['agentdeck-lessons-2026-12-02-0900.md', 'agentdeck-lessons-2026-12-03-0900.md', 'notes.md'])
  })

  it('is due when on and the last backup is older than the schedule', () => {
    const dir = tmp()
    const state = join(dir, 'backup.json')
    const now = Date.parse('2026-12-20T12:00:00Z')
    writeFileSync(state, JSON.stringify({ lastAt: '2026-12-19T13:00:00Z' }))
    const s = new BackupScheduler({} as never, state, dir)
    expect(s.due({ ...DEFAULT_SETTINGS, backupSchedule: 'off' }, now)).toBe(false)
    expect(s.due({ ...DEFAULT_SETTINGS, backupSchedule: 'weekly' }, now)).toBe(false)
    expect(s.due({ ...DEFAULT_SETTINGS, backupSchedule: 'daily' }, now)).toBe(false)
    expect(s.due({ ...DEFAULT_SETTINGS, backupSchedule: 'daily' }, now + 60 * 60 * 1000)).toBe(true)
    expect(new BackupScheduler({} as never, join(dir, 'none.json'), dir).due({ ...DEFAULT_SETTINGS, backupSchedule: 'weekly' }, now)).toBe(true)
  })
})

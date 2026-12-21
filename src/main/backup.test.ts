import { execFileSync } from 'node:child_process'
import { closeSync, fchmodSync, fstatSync, mkdtempSync, openSync, readdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeBackup } from '../shared/lessons'
import { DEFAULT_SETTINGS, type Decision, type Learning, type Settings } from '../shared/types'
import {
  apply,
  BackupScheduler,
  collect,
  count,
  incomplete,
  preview,
  prune,
  readBackupFile,
  review,
  setSkillSource,
  setToolSource,
  snapshot,
  stamp,
  writePrivate
} from './backup'
import type { Teams } from './team/registry'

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

const lesson = (id: string, text: string, repo = 'github.com/acme/shop'): Learning => ({
  id,
  repo,
  text,
  author: 'Sam',
  session: 's1',
  agent: 'claude',
  createdAt: '2026-12-01T10:00:00.000Z'
})

interface FakeTeam {
  id: string
  name: string
  lessons: Learning[]
  replace?: boolean
  fail?: string
  partial?: string
  restored: { lessons: Learning[]; replace: boolean }[]
  history?: Decision[]
  restoredHistory?: Decision[][]
}

const team = (id: string, name: string, lessons: Learning[], over: Partial<FakeTeam> = {}): FakeTeam => ({ id, name, lessons, restored: [], ...over })

/** The few Teams methods backups use, over plain objects. */
function fakeTeams(...list: FakeTeam[]): Teams {
  const wrap = (t: FakeTeam) => ({
    id: t.id,
    name: t.name,
    snapshot: async () => {
      if (t.fail) throw new Error(t.fail)
      return { lessons: t.lessons, complete: !t.partial, reason: t.partial }
    },
    allLearnings: async () => t.lessons,
    canReplace: async () => t.replace ?? false,
    restore: async (lessons: Learning[], replace: boolean) => {
      t.restored.push({ lessons, replace })
    },
    decisions: async () => {
      if (t.fail) throw new Error(t.fail)
      return t.history ?? []
    },
    restoreDecisions: async (list: Decision[]) => {
      ;(t.restoredHistory ??= []).push(list)
      return list.length
    }
  })
  const byId = new Map(list.map((t) => [t.id, wrap(t)]))
  return { all: () => [...byId.values()], has: (id: string) => byId.has(id), get: (id: string) => byId.get(id) } as unknown as Teams
}

const settings = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, backupGit: false, ...over })

describe('collect', () => {
  afterEach(() => {
    setToolSource(undefined)
    setSkillSource(undefined)
  })

  it('takes every team, marks one that cannot be reached, and adds tools and skills when there are any', async () => {
    const teams = fakeTeams(team('t1', 'Acme', [lesson('a', 'Use pnpm')]), team('t2', 'Side', [], { fail: 'offline' }), team('t3', 'Big', [], { partial: 'page 2 failed' }))
    const plain = await collect(teams)
    expect(plain.teams).toEqual([
      { id: 't1', name: 'Acme', lessons: [lesson('a', 'Use pnpm')], complete: true, note: undefined },
      { id: 't2', name: 'Side', lessons: [], complete: false, note: 'offline' },
      { id: 't3', name: 'Big', lessons: [], complete: false, note: 'page 2 failed' }
    ])
    expect(plain.tools).toBeUndefined()
    expect(plain.skills).toBeUndefined()
    expect(Date.parse(plain.exportedAt)).not.toBeNaN()
    expect(count(plain)).toBe(1)
    expect(incomplete(plain)).toEqual(['Side: offline', 'Big: page 2 failed'])

    setToolSource(() => ({ accepted: [], dismissed: ['lint'] }))
    const skill = { teamId: 't1', teamName: 'Acme', name: 'notes', description: 'd', author: 'Sam', files: [{ path: 'SKILL.md', content: 'x' }] }
    setSkillSource(async () => [skill])
    const full = await collect(teams)
    expect(full.tools).toEqual({ accepted: [], dismissed: ['lint'] })
    expect(full.skills).toEqual([skill])

    // Skills that cannot be fetched do not stop the backup.
    setSkillSource(() => Promise.reject(new Error('down')))
    expect((await collect(teams)).skills).toBeUndefined()
  })

  it('stamps files with the local date and time, to the second, so names in one minute differ and still sort by time', () => {
    expect(stamp(new Date(2026, 0, 5, 7, 3, 9))).toBe('2026-01-05-070309')
    expect(stamp(new Date(2026, 0, 5, 7, 3, 9))).not.toBe(stamp(new Date(2026, 0, 5, 7, 3, 41)))
    // Older names (to the minute) still sort before newer ones from the same minute.
    expect(['2026-01-05-070309', '2026-01-05-0703'].sort()).toEqual(['2026-01-05-0703', '2026-01-05-070309'])
  })
})

describe('backup files', () => {
  it('writes private files (0600, folder made) and replaces an existing file with the same mode', () => {
    const file = join(tmp(), 'deep', 'er', 'b.md')
    writePrivate(file, 'one')
    expect(readFileSync(file, 'utf8')).toBe('one')
    if (process.platform !== 'win32') {
      // Through a file descriptor, not the path: no check-then-use on the file name.
      const mode = (flags: string, change?: number) => {
        const fd = openSync(file, flags)
        try {
          if (change !== undefined) fchmodSync(fd, change)
          return fstatSync(fd).mode & 0o777
        } finally {
          closeSync(fd)
        }
      }
      expect(mode('r')).toBe(0o600)
      expect(mode('r+', 0o644)).toBe(0o644)
      writePrivate(file, 'two')
      expect(mode('r')).toBe(0o600)
      expect(readFileSync(file, 'utf8')).toBe('two')
    }
  })

  it('refuses a file larger than any backup, and a file that is not a backup', () => {
    const dir = tmp()
    const big = join(dir, 'big.md')
    writeFileSync(big, '')
    truncateSync(big, 50 * 1024 * 1024 + 1)
    expect(() => readBackupFile(big)).toThrow(/too large/)
    const other = join(dir, 'other.md')
    writeFileSync(other, '# My notes\n')
    expect(() => readBackupFile(other)).toThrow()
  })

  it('previews the teams, tools and skills in a file', () => {
    const file = join(tmp(), 'b.md')
    const skill = { teamId: 't1', teamName: 'Acme', name: 'notes', description: 'Notes', author: 'Sam', files: [{ path: 'SKILL.md', content: 'x' }] }
    writeFileSync(
      file,
      writeBackup({
        exportedAt: '2026-12-20T10:00:00.000Z',
        teams: [{ id: 't1', name: 'Acme', lessons: [lesson('a', 'Use pnpm'), lesson('b', 'Run tests')] }],
        tools: { accepted: [], dismissed: [] },
        skills: [skill]
      })
    )
    const p = preview(file)
    expect(p).toMatchObject({ file, exportedAt: '2026-12-20T10:00:00.000Z', teams: [{ id: 't1', name: 'Acme', count: 2 }], tools: 0 })
    expect(p.skills).toEqual([{ key: 0, teamId: 't1', teamName: 'Acme', name: 'notes', description: 'Notes', author: 'Sam', files: skill.files }])
  })
})

describe('the decision history in a backup', () => {
  const entry = (id: string, patch: Partial<Decision> = {}): Decision => ({ id, repo: 'github.com/acme/shop', kind: 'approved', subject: 'a', text: 'Use pnpm', actor: 'Amit', by: 'person', agent: 'claude', at: '2026-12-02T10:00:00.000Z', ...patch })

  it('is collected from every team, whole, and left out when there is none', async () => {
    const t1 = team('t1', 'Acme', [lesson('a', 'Use pnpm')], { history: [entry('d1'), entry('d2', { kind: 'edited', before: 'Use npm' })] })
    const out = await collect(fakeTeams(t1, team('t2', 'Side', [])))
    expect(out.decisions?.map((d) => [d.id, d.teamId])).toEqual([['d1', 't1'], ['d2', 't1']])
    expect((await collect(fakeTeams(team('t2', 'Side', [])))).decisions).toBeUndefined()
    // a team that cannot be listed does not stop the backup
    expect((await collect(fakeTeams(team('t3', 'Down', [], { fail: 'offline' })))).decisions).toBeUndefined()
  })

  it('is restored with the team it was mapped to, and only that team’s entries', async () => {
    const file = join(tmp(), 'b.md')
    writeFileSync(
      file,
      writeBackup({
        exportedAt: '2026-12-20T10:00:00.000Z',
        teams: [{ id: 'old1', name: 'Acme', lessons: [lesson('a', 'Use pnpm')] }, { id: 'old2', name: 'Other', lessons: [] }],
        decisions: [{ ...entry('d1'), teamId: 'old1' }, { ...entry('d2'), teamId: 'old2' }]
      })
    )
    const mine = team('t1', 'Acme', [], { replace: true })
    await apply(fakeTeams(mine), file, { old1: 't1' }, {})
    expect(mine.restoredHistory).toEqual([[expect.objectContaining({ id: 'd1', teamId: 'old1' })]])
  })

  it('keeps a lesson’s status through a file, and nothing else can make one up', async () => {
    const file = join(tmp(), 'b.md')
    writeFileSync(file, writeBackup({ exportedAt: '2026-12-20T10:00:00.000Z', teams: [{ id: 'old1', name: 'Acme', lessons: [{ ...lesson('a', 'Agent note'), status: 'suggested' }, lesson('b', 'Fine')] }] }))
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('suggested, not approved')
    expect(readBackupFile(file).teams[0].lessons.map((l) => l.status)).toEqual(['suggested', undefined])
    writeFileSync(file, text.replace('"status":"suggested"', '"status":"approved-by-admin"'))
    expect(readBackupFile(file).teams[0].lessons.map((l) => l.status)).toEqual([undefined, undefined])
  })
})

describe('importing a backup', () => {
  const backupFile = () => {
    const file = join(tmp(), 'b.md')
    writeFileSync(
      file,
      writeBackup({
        exportedAt: '2026-12-20T10:00:00.000Z',
        teams: [
          { id: 'old1', name: 'Acme', lessons: [lesson('a', 'Use pnpm'), lesson('b', 'Run tests first'), lesson('c', 'New lesson'), lesson('d', 'Other text')] },
          { id: 'old2', name: 'Gone', lessons: [lesson('z', 'Unmapped')] }
        ]
      })
    )
    return file
  }

  it('reviews only mapped teams that exist: added, unchanged and conflicts', async () => {
    const mine = team('t1', 'Acme here', [lesson('a', 'use  PNPM'), lesson('b', 'Run tests last'), lesson('d', 'Different')], { replace: true })
    const r = await review(fakeTeams(mine), backupFile(), { old1: 't1', old2: 'missing' })
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ from: 'old1', to: 't1', toName: 'Acme here', added: 1, unchanged: 1, canReplace: true })
    expect(r[0].conflicts.map((c) => [c.id, c.current.text, c.backup.text])).toEqual([
      ['b', 'Run tests last', 'Run tests first'],
      ['d', 'Different', 'Other text']
    ])
    expect(await review(fakeTeams(mine), backupFile(), { old1: '' })).toEqual([])
  })

  it('applies each conflict choice: keep, replace, or both under a new id', async () => {
    const mine = team('t1', 'Acme', [lesson('a', 'Use pnpm'), lesson('b', 'Run tests last'), lesson('d', 'Different')], { replace: true })
    const result = await apply(fakeTeams(mine), backupFile(), { old1: 't1' }, { b: 'replace', d: 'both' })
    expect(result).toEqual({ added: 2, replaced: 1, kept: 0 })
    const [fresh, replaced] = mine.restored
    expect(fresh.replace).toBe(false)
    expect(fresh.lessons.map((l) => l.text)).toEqual(['New lesson', 'Other text'])
    expect(fresh.lessons[1].id).not.toBe('d')
    expect(replaced).toEqual({ lessons: [expect.objectContaining({ id: 'b', text: 'Run tests first' })], replace: true })
  })

  it('keeps the current lesson when replacing is not allowed or nothing was chosen', async () => {
    const mine = team('t1', 'Acme', [lesson('b', 'Run tests last'), lesson('d', 'Different')], { replace: false })
    const result = await apply(fakeTeams(mine), backupFile(), { old1: 't1', old2: 'nope' }, { b: 'replace' })
    expect(result).toEqual({ added: 2, replaced: 0, kept: 2 })
    expect(mine.restored[1]).toEqual({ lessons: [], replace: true })
  })
})

describe('running scheduled backups', () => {
  it('writes a dated private file, records success, and prunes to the newest kept', async () => {
    const dir = tmp()
    const state = join(dir, 'state.json')
    const out = join(dir, 'out')
    for (const d of ['2020-01-01-0000', '2020-01-02-0000']) writePrivate(join(out, `agentdeck-lessons-${d}.md`), '')
    const s = new BackupScheduler(fakeTeams(team('t1', 'Acme', [lesson('a', 'Use pnpm')])), state, join(dir, 'default'))
    const status = await s.run(settings({ backupDir: out, backupKeep: 2 }))
    expect(status.dir).toBe(out)
    expect(status.lastError).toBeNull()
    expect(status.lastAt).toBe(status.lastAttemptAt)
    expect(status.incomplete).toEqual([])
    expect(status.lastFile).toMatch(/agentdeck-lessons-\d{4}-\d\d-\d\d-\d{6}\.md$/)
    expect(readBackupFile(status.lastFile!).teams[0].lessons[0].text).toBe('Use pnpm')
    expect(readdirSync(out).sort()).toEqual(['agentdeck-lessons-2020-01-02-0000.md', status.lastFile!.split(/[\\/]/).pop()])
    // The state survives a restart.
    const again = new BackupScheduler({} as never, state, join(dir, 'default'))
    expect(again.current(settings({ backupDir: '' }))).toMatchObject({ dir: join(dir, 'default'), lastAt: status.lastAt, lastFile: status.lastFile, lastError: null })
    expect(s.due(settings({ backupSchedule: 'daily' }))).toBe(false)
  })

  it('a partial backup is marked, does not count as done, and is retried after six hours', async () => {
    const dir = tmp()
    const s = new BackupScheduler(fakeTeams(team('t1', 'Acme', [], { fail: 'offline' })), join(dir, 'state.json'), dir)
    const status = await s.run(settings())
    expect(status.lastAt).toBeNull()
    expect(status.lastFile).toMatch(/-partial\.md$/)
    expect(status.incomplete).toEqual(['Acme: offline'])
    const daily = settings({ backupSchedule: 'daily' })
    expect(s.due(daily)).toBe(false)
    expect(s.due(daily, Date.now() + 6 * 60 * 60 * 1000 + 1000)).toBe(true)
    // After a restart it still waits, and still says which teams were missing.
    const again = new BackupScheduler({} as never, join(dir, 'state.json'), dir)
    expect(again.due(daily)).toBe(false)
    expect(again.current(daily).incomplete).toEqual(['Acme: offline'])
  })

  it('records an error and keeps the last good backup', async () => {
    const dir = tmp()
    const blocker = join(dir, 'file')
    writeFileSync(blocker, '')
    const s = new BackupScheduler(fakeTeams(team('t1', 'Acme', [])), join(dir, 'state.json'), dir)
    const status = await s.run(settings({ backupDir: join(blocker, 'sub') }))
    expect(status.lastError).toBeTruthy()
    expect(status.lastAt).toBeNull()
    expect(status.lastAttemptAt).toBeTruthy()
    expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).lastError).toBe(status.lastError)
  })

  it('runs once at a time and only when due', async () => {
    const dir = tmp()
    let calls = 0
    const teams = { all: () => (calls++, []) } as unknown as Teams
    const s = new BackupScheduler(teams, join(dir, 'state.json'), dir)
    await s.tick(settings({ backupSchedule: 'off' }))
    expect(calls).toBe(0)
    const [a, b] = await Promise.all([s.run(settings()), s.run(settings())])
    expect(calls).toBe(1)
    // The second call does not wait: it reports the status as it was.
    expect(a.lastFile).toBeTruthy()
    expect(b.lastFile).toBeNull()
    await s.tick(settings({ backupSchedule: 'weekly' }))
    expect(calls).toBe(1)
  })

  it('commits one file in a git folder, and says whether the folder is versioned', async () => {
    const dir = tmp()
    execFileSync('git', ['init', '-q', dir])
    const s = new BackupScheduler(fakeTeams(team('t1', 'Acme', [lesson('a', 'Use pnpm')])), join(tmp(), 'state.json'), dir)
    const on = settings({ backupGit: true })
    expect((await s.describe(on)).git).toBe(true)
    expect((await s.describe(settings())).git).toBe(false)
    const status = await s.run(on)
    expect(status.lastFile).toBe(join(dir, 'agentdeck-backup.md'))
    expect(status.gitNote).toMatch(/no origin/)
    expect(execFileSync('git', ['-C', dir, 'log', '--format=%s']).toString().trim()).toBe('AgentDeck backup: 1 lesson, 0 tools, 0 skills')
  })

  it('prunes partial backups but never the newest complete one, and ignores a missing folder', () => {
    const dir = tmp()
    const names = ['agentdeck-lessons-2026-12-01-0900.md', 'agentdeck-lessons-2026-12-02-0900-partial.md', 'agentdeck-lessons-2026-12-03-0900-partial.md']
    for (const n of names) writeFileSync(join(dir, n), '')
    prune(dir, 1)
    expect(readdirSync(dir).sort()).toEqual([names[0], names[2]])
    expect(() => prune(join(dir, 'missing'), 1)).not.toThrow()
  })
})

describe('safety snapshots', () => {
  it('writes the chosen team only, private, and keeps the newest 50', async () => {
    const dir = tmp()
    for (let i = 0; i < 52; i++) writeFileSync(join(dir, `agentdeck-snapshot-2000-01-01-${String(i).padStart(4, '0')}-old.md`), '')
    const file = await snapshot(fakeTeams(team('t1', 'Acme', [lesson('a', 'A')]), team('t2', 'Side', [lesson('b', 'B')])), dir, 'leave', 't2')
    expect(file).toMatch(/agentdeck-snapshot-.*-leave\.md$/)
    expect(readBackupFile(file).teams.map((t) => t.name)).toEqual(['Side'])
    const left = readdirSync(dir).filter((f) => f.startsWith('agentdeck-snapshot-'))
    expect(left).toHaveLength(50)
    expect(left).toContain(file.split(/[\\/]/).pop())
  })
})

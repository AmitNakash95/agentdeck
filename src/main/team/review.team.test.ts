import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Decision, Learning } from '../../shared/types'
import type { AddResult, TeamBackend } from './backend'
import { LocalBackend } from './local'
import { Team } from './index'

const repo = 'github.com/acme/app'
const input = (text: string, patch: Partial<Learning> = {}) => ({ repo, text, session: 'Fix login', agent: 'claude' as const, ...patch })
const fresh = () => {
  const home = mkdtempSync(join(tmpdir(), 'adk-rv-'))
  writeFileSync(join(home, 'config.json'), JSON.stringify({ backend: 'local', user: 'dana' }))
  return { home, team: new Team(home) }
}
/** A backend that is down until told otherwise. */
const flaky = (team: Team) => {
  const inner = team.backend as LocalBackend
  const state = { down: false }
  const guard = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    if (state.down) throw new Error('offline')
    return fn(...a)
  }
  const b: TeamBackend = {
    kind: 'local',
    check: async () => undefined,
    listLearnings: guard((r: string) => inner.listLearnings(r)),
    addLearning: guard((l: Learning, replace?: boolean) => inner.addLearning(l, replace)),
    decideLearning: guard((i: string, a: 'approve' | 'reject', t?: string) => inner.decideLearning(i, a, t)),
    listDecisions: guard((r: string, s?: string) => inner.listDecisions(r, s)),
    addDecision: guard((d: Decision) => inner.addDecision(d)),
    upsertPresence: async () => undefined,
    removePresence: async () => undefined,
    listPresence: async () => []
  }
  team.backend = b
  return state
}

describe('Team: suggested lessons', () => {
  it('saves a lesson a person writes as approved, and records it', async () => {
    const { team } = fresh()
    const l = await team.addLearning(input('Run migrations first'))
    expect(l.status).toBeUndefined()
    expect((await team.decisions(repo)).map((d) => [d.kind, d.actor, d.by])).toEqual([['saved', 'dana', 'person']])
  })

  it('keeps an agent’s lesson as suggested, out of LEARNINGS.md, and records who suggested it', async () => {
    const { team } = fresh()
    await team.addLearning(input('Approved note'))
    const r = await team.suggestLesson(input('Agent note', { session: 'Knowledge vault' }))
    expect('learning' in r && r.learning.status).toBe('suggested')
    const all = await team.learnings(repo)
    expect(all.map((l) => l.status)).toEqual([undefined, 'suggested'])
    const text = Team.render(repo, all)
    expect(text).toContain('Approved note')
    expect(text).not.toContain('Agent note')
    const [, suggested] = await team.decisions(repo)
    expect(suggested).toMatchObject({ kind: 'suggested', by: 'agent', agent: 'claude', session: 'Knowledge vault', actor: 'dana', text: 'Agent note' })
  })

  it('does not suggest text a person rejected, or text that is saved already', async () => {
    const { team } = fresh()
    const r = await team.suggestLesson(input('Use the staging key'))
    if (!('learning' in r)) throw new Error('expected a suggestion')
    expect(await team.suggestLesson(input('  use THE staging   key '))).toEqual({ skipped: 'duplicate' })
    await team.decide(repo, r.learning.id, 'reject')
    expect(await team.suggestLesson(input('Use the staging key'))).toEqual({ skipped: 'rejected' })
    expect((await team.learnings(repo)).filter((l) => l.status === 'rejected')).toHaveLength(1)
  })

  it('takes every new suggestion, however many an agent writes', async () => {
    const { team } = fresh()
    for (let i = 0; i < 30; i++) expect('learning' in (await team.suggestLesson(input(`one ${i}`)))).toBe(true)
    expect((await team.learnings(repo)).filter((l) => l.status === 'suggested')).toHaveLength(30)
  })

  it('queues what an older team server holds back for its limit, and does not write history itself', async () => {
    const { team } = fresh()
    const added: Learning[] = []
    const recorded: Decision[] = []
    const serverSays: AddResult = { skipped: 'limit' }
    team.backend = {
      ...(team.backend as LocalBackend),
      kind: 'selfhosted',
      auditsLessons: true,
      check: async () => undefined,
      listLearnings: async () => [],
      addLearning: async (l: Learning) => (added.push(l), serverSays),
      listDecisions: async () => [],
      addDecision: async (d: Decision) => void recorded.push(d)
    } as unknown as TeamBackend
    expect('learning' in (await team.suggestLesson(input('x')))).toBe(true)
    expect(team.status()).toMatchObject({ pending: 1, pendingReason: expect.stringMatching(/update the server/) })
    // A lesson queued while the upload runs is not overwritten.
    delete serverSays.skipped
    const upload = team.flush()
    ;(team as unknown as { setOutbox: (l: Learning[]) => void }).setOutbox([...added, { ...added[0], id: 'late' }])
    await upload
    expect(team.status().pending).toBe(1)
    expect('learning' in (await team.suggestLesson(input('y')))).toBe(true)
    await team.addLearning(input('z'))
    expect(added.map((l) => l.status)).toEqual(['suggested', 'suggested', 'suggested', undefined])
    expect(recorded).toEqual([]) // the server writes lesson entries from who signed in
  })

  it('keeps a suggestion in the outbox while the team is unreachable, still suggested, and uploads it later', async () => {
    const { team } = fresh()
    const net = flaky(team)
    net.down = true
    const r = await team.suggestLesson(input('queued'))
    expect('learning' in r).toBe(true)
    expect(team.status().pending).toBeGreaterThan(0)
    const seen = await team.learnings(repo)
    expect(seen.map((l) => l.status)).toEqual(['suggested'])
    expect(Team.render(repo, seen)).not.toContain('queued')
    net.down = false
    expect(await team.flush()).toBe(0)
    expect((await team.backend.listLearnings(repo))[0]).toMatchObject({ text: 'queued', status: 'suggested' })
    expect((await team.decisions(repo)).map((d) => d.kind)).toEqual(['suggested'])
  })

  it('keeps a suggestion waiting while an older server limits it, and drops one already decided', async () => {
    const { team } = fresh()
    team.backend = { ...team.backend, listLearnings: async () => [], listDecisions: async () => [], addDecision: async () => undefined, addLearning: async () => ({ skipped: 'limit' as const }) } as unknown as TeamBackend
    await team.suggestLesson(input('later'))
    expect(team.queuedIds().size).toBe(1)
    expect((await team.learnings('all')).map((l) => l.text)).toEqual(['later'])
    expect(await team.flush()).toBe(1)
    team.backend = { ...team.backend, addLearning: async () => ({ skipped: 'rejected' as const }) } as unknown as TeamBackend
    expect(await team.flush()).toBe(0)
  })
})

describe('Team: reviewing', () => {
  it('approves a suggestion: sessions read it from then on, and the history says who approved it', async () => {
    const { team } = fresh()
    const r = await team.suggestLesson(input('Agent note'))
    if (!('learning' in r)) throw new Error('expected a suggestion')
    await team.decide(repo, r.learning.id, 'approve')
    const all = await team.learnings(repo)
    expect(all[0].status).toBeUndefined()
    expect(Team.render(repo, all)).toContain('Agent note')
    expect((await team.decisions(repo)).map((d) => d.kind)).toEqual(['suggested', 'approved'])
  })

  it('edits then approves, keeping the text before', async () => {
    const { team } = fresh()
    const r = await team.suggestLesson(input('Agent wrote this'))
    if (!('learning' in r)) throw new Error('expected a suggestion')
    await team.decide(repo, r.learning.id, 'approve', '  A person fixed this  ')
    expect((await team.learnings(repo))[0].text).toBe('A person fixed this')
    expect((await team.decisions(repo)).at(-1)).toMatchObject({ kind: 'edited', before: 'Agent wrote this', text: 'A person fixed this', actor: 'dana', by: 'person', agent: 'claude' })
  })

  it('rejects a suggestion, and removes an approved lesson from future sessions', async () => {
    const { team } = fresh()
    const r = await team.suggestLesson(input('Bad advice'))
    const saved = await team.addLearning(input('Old advice'))
    if (!('learning' in r)) throw new Error('expected a suggestion')
    await team.decide(repo, r.learning.id, 'reject')
    await team.decide(repo, saved.id, 'reject')
    const all = await team.learnings(repo)
    expect(all.map((l) => l.status)).toEqual(['rejected', 'rejected'])
    expect(Team.render(repo, all)).not.toContain('advice')
    expect((await team.decisions(repo)).map((d) => d.kind)).toEqual(['suggested', 'saved', 'rejected', 'removed'])
  })

  it('does nothing when there is nothing to decide', async () => {
    const { team } = fresh()
    const saved = await team.addLearning(input('Fine as it is'))
    await team.decide(repo, saved.id, 'approve') // already approved
    await team.decide(repo, saved.id, 'approve', 'fine   AS it is') // same text
    await team.decide(repo, saved.id, 'reject')
    await team.decide(repo, saved.id, 'reject') // already removed
    expect((await team.decisions(repo)).map((d) => d.kind)).toEqual(['saved', 'removed'])
  })

  it('refuses an empty edit, a lesson that is gone and one that has not reached the team', async () => {
    const { team } = fresh()
    const r = await team.suggestLesson(input('Agent note'))
    if (!('learning' in r)) throw new Error('expected a suggestion')
    await expect(team.decide(repo, r.learning.id, 'approve', '   ')).rejects.toThrow(/empty/)
    await expect(team.decide(repo, 'nope', 'reject')).rejects.toThrow(/not in this team/)
    const net = flaky(team)
    net.down = true
    const q = await team.suggestLesson(input('queued one'))
    net.down = false
    if (!('learning' in q)) throw new Error('expected a suggestion')
    await expect(team.decide(repo, q.learning.id, 'approve')).rejects.toThrow(/not reached the team/)
  })

  it('leaves the lesson as it was when the team cannot be reached to decide', async () => {
    const { team } = fresh()
    const r = await team.suggestLesson(input('Agent note'))
    if (!('learning' in r)) throw new Error('expected a suggestion')
    const net = flaky(team)
    // listing works from the cache, the decision itself needs the team
    await team.learnings(repo)
    net.down = true
    await expect(team.decide(repo, r.learning.id, 'approve')).rejects.toThrow(/offline/)
    net.down = false
    expect((await team.learnings(repo))[0].status).toBe('suggested')
  })

  it('may review on Personal and Supabase; on a team server only the admin', async () => {
    const { team } = fresh()
    expect(await team.canReview()).toBe(true)
    const server = { whoami: async () => ({ role: 'member' }) }
    const t = team as unknown as { server: () => unknown; info: () => Promise<unknown> }
    t.server = () => server
    t.info = async () => ({ role: 'member' })
    expect(await team.canReview()).toBe(false)
    t.info = async () => ({ role: 'admin' })
    expect(await team.canReview()).toBe(true)
    t.info = async () => ({ role: 'member', reviewBy: 'members' })
    expect(await team.canReview()).toBe(true) // the creator opened it to every member
    t.info = async () => ({ role: 'member', reviewBy: 'admin' })
    expect(await team.canReview()).toBe(false)
    t.info = async () => { throw new Error('down') }
    expect(await team.canReview()).toBe(false)
  })
})

describe('Team: who approves', () => {
  it('only a team server has the setting', async () => {
    const { team } = fresh()
    await expect(team.setReviewBy('members')).rejects.toThrow(/Only a team server/)
    const calls: string[] = []
    ;(team as unknown as { server: () => unknown }).server = () => ({ setReviewBy: async (w: string) => void calls.push(w) })
    await team.setReviewBy('members')
    expect(calls).toEqual(['members'])
  })

  it('asks for a second person only where there is a team server', async () => {
    const { team } = fresh()
    await expect(team.setSecondPerson(true)).rejects.toThrow(/Only a team server/)
    const asked: boolean[] = []
    ;(team as unknown as { server: () => unknown }).server = () => ({ setSecondPerson: async (on: boolean) => void asked.push(on) })
    await team.setSecondPerson(true)
    expect(asked).toEqual([true])
  })
})

describe('Team: the decision history', () => {
  it('keeps history entries in an outbox while the team is unreachable, and uploads each once', async () => {
    const { team } = fresh()
    const net = flaky(team)
    net.down = true
    const d: Decision = { id: 'a1', repo, kind: 'decision', subject: 'note-1', text: 'Use Postgres', actor: 'Claude', by: 'agent', at: '2026-01-01T00:00:00.000Z' }
    await team.record(d)
    expect(team.status().pending).toBe(1)
    expect((await team.decisions(repo)).map((x) => x.id)).toEqual(['a1']) // visible while waiting
    expect(await team.flush()).toBe(1)
    net.down = false
    expect(await team.flush()).toBe(0)
    await team.record(d) // the same entry again changes nothing
    expect(await team.backend.listDecisions(repo)).toHaveLength(1)
    expect((await team.decisions(repo)).map((x) => x.id)).toEqual(['a1'])
  })

  it('drops an entry the team refuses for good (a repository it does not accept)', async () => {
    const { team } = fresh()
    const d: Decision = { id: 'a1', repo, kind: 'decision', subject: 'n', text: 't', actor: 'x', by: 'person', at: '2026-01-01T00:00:00.000Z' }
    team.backend = { ...team.backend, addDecision: async () => { throw new Error('this team accepts only the repositories its admin listed') } } as unknown as TeamBackend
    ;(team as unknown as { setDecisionOutbox: (l: Decision[]) => void }).setDecisionOutbox([d])
    expect(await team.flush()).toBe(0)
  })

  it('restores entries from a backup and skips those the team refuses', async () => {
    const { team } = fresh()
    const ok: Decision = { id: 'b1', repo, kind: 'approved', subject: 'l1', text: 't', actor: 'amit', by: 'person', at: '2026-01-01T00:00:00.000Z' }
    expect(await team.restoreDecisions([ok, { ...ok, id: 'b2' }])).toBe(2)
    const add = team.backend.addDecision.bind(team.backend)
    team.backend.addDecision = async (d) => (d.id === 'b3' ? Promise.reject(new Error('403')) : add(d))
    expect(await team.restoreDecisions([{ ...ok, id: 'b3' }, { ...ok, id: 'b4' }])).toBe(1)
  })

  it('reads an empty history when the team cannot be reached, and filters by project and time', async () => {
    const { team } = fresh()
    await team.record({ id: 'c1', repo, kind: 'decision', subject: 'n', text: 't', actor: 'x', by: 'person', at: '2026-01-01T00:00:00.000Z' })
    await team.record({ id: 'c2', repo: 'github.com/acme/other', kind: 'decision', subject: 'n', text: 't', actor: 'x', by: 'person', at: '2026-02-01T00:00:00.000Z' })
    expect((await team.decisions('all')).map((d) => d.id)).toEqual(['c1', 'c2'])
    expect((await team.decisions('all', '2026-01-15T00:00:00.000Z')).map((d) => d.id)).toEqual(['c2'])
    team.backend.listDecisions = async () => { throw new Error('down') }
    expect(await team.decisions(repo)).toEqual([])
  })
})

describe('Team: editing lesson details', () => {
  it('tidies and keeps them on this computer, replaces them all, and refuses a bad one', async () => {
    const { team } = fresh()
    const { id: d1 } = await team.addLearning({ repo, text: 'Run migrations', session: 's', agent: 'claude', title: 'Old', commit: 'abcdef1' })
    const read = async () => (await team.learnings(repo)).find((l) => l.id === d1)!
    await expect(team.decide(repo, d1, 'approve', undefined, { source: 'javascript:alert(1)' })).rejects.toThrow(/https/)
    await team.decide(repo, d1, 'approve', undefined, { title: ' New ', commit: '', topics: [' export ', ''], repos: ['GitHub.com/Acme/Other'] })
    expect(await read()).toMatchObject({ title: 'New', topics: ['export'], repos: ['github.com/acme/other'] })
    expect((await read()).commit).toBeUndefined()
    for (const [bad, why] of [[{ title: 'x'.repeat(121) }, /title/], [{ commit: 'nope' }, /commit/], [{ checkedOn: '2999-01-01' }, /date/], [{ topics: Array.from({ length: 11 }, (_, i) => `t${i}`) }, /Topics/]] as const) {
      await expect(team.decide(repo, d1, 'approve', undefined, bad)).rejects.toThrow(why)
    }
  })
})

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Presence, Session } from '../../shared/types'
import type { TeamBackend } from './backend'
import { Team } from './index'
import { acceptsRepo, lockReason, PIN_FILE, pinAllows, readPin } from './lock'

const tmp = () => mkdtempSync(join(tmpdir(), 'adk-lock-'))
const team = (rules: string[] = [], over: Partial<{ personal: boolean; name: string; url: string }> = {}) => ({
  personal: false,
  name: 'Acme',
  url: 'https://teams.acme.dev',
  rules,
  ...over
})

describe("a team's list of repositories", () => {
  it('accepts any repository while the list is empty', () => {
    expect(acceptsRepo([], 'github.com/someone/private')).toBe(true)
  })

  it('accepts exactly the listed ones, and every repository of an owner with owner/*', () => {
    const rules = ['github.com/acme/shop', 'gitlab.com/acme/*']
    expect(acceptsRepo(rules, 'github.com/acme/shop')).toBe(true)
    expect(acceptsRepo(rules, 'GitHub.com/Acme/Shop')).toBe(true)
    expect(acceptsRepo(rules, 'github.com/acme/shop-private')).toBe(false)
    expect(acceptsRepo(rules, 'github.com/me/dotfiles')).toBe(false)
    expect(acceptsRepo(rules, 'gitlab.com/acme/api')).toBe(true)
    expect(acceptsRepo(rules, 'gitlab.com/acme/')).toBe(false)
    // An owner whose name only starts the same is another owner.
    expect(acceptsRepo(rules, 'gitlab.com/acme-labs/api')).toBe(false)
  })
})

describe("a repository's .agentdeck.json", () => {
  const repo = (content?: string) => {
    const dir = tmp()
    if (content !== undefined) writeFileSync(join(dir, PIN_FILE), content)
    return dir
  }

  it('is optional', () => {
    expect(readPin(repo())).toBeNull()
    expect(lockReason('github.com/acme/shop', null, team())).toBeNull()
  })

  it('names the teams it may go to, by server address (any form) or team name', () => {
    const pin = readPin(repo(JSON.stringify({ teams: ['teams.acme.dev', ' Platform '] })))!
    expect(pin).toEqual({ teams: ['teams.acme.dev', 'Platform'] })
    expect(pinAllows(pin, { personal: false, name: 'Other', url: 'https://teams.acme.dev/' })).toBe(true)
    expect(pinAllows(pin, { personal: false, name: 'platform', url: 'https://elsewhere.dev' })).toBe(true)
    expect(pinAllows(pin, { personal: false, name: 'Other', url: 'https://teams.acme.dev.evil.com' })).toBe(false)
    expect(pinAllows(pin, { personal: false, name: 'Other' })).toBe(false)
  })

  it('keeps a repository Personal with an empty list, and Personal is always allowed', () => {
    const pin = readPin(repo('{"teams": []}'))
    expect(lockReason('github.com/me/notes', pin, team())).toMatch(/keeps it Personal/)
    expect(lockReason('github.com/me/notes', pin, team([], { personal: true }))).toBeNull()
  })

  it('shares nothing when the file is broken (fails closed), and says why', () => {
    for (const bad of ['{not json', '{"teams": "Acme"}', '{"teams": [1]}', '{}']) {
      const pin = readPin(repo(bad))!
      expect(pin.teams).toEqual([])
      expect(lockReason('github.com/acme/shop', pin, team())).toMatch(/\.agentdeck\.json is not valid/)
    }
  })

  it('names what refused: the pin first, then the team list', () => {
    const pin = readPin(repo(JSON.stringify({ teams: ['Platform'] })))
    expect(lockReason('github.com/acme/shop', pin, team())).toBe('.agentdeck.json in this repository allows only Platform; Acme is not one of them')
    expect(lockReason('github.com/me/x', null, team(['github.com/acme/*']))).toBe(
      'Acme accepts only the repositories its admin listed, and github.com/me/x is not one of them'
    )
    expect(lockReason('github.com/acme/x', readPin(repo(JSON.stringify({ teams: ['Acme'] }))), team(['github.com/acme/*']))).toBeNull()
  })
})

describe('a team with a lock', () => {
  /** A team on a server (its backend replaced by a recorder). */
  const serverTeam = (rules: string[]) => {
    const home = tmp()
    const dir = join(home, 'teams', 't1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ backend: 'selfhosted', url: 'https://teams.acme.dev', token: 'x'.repeat(20), team: 'Acme', user: 'Dana' }))
    const t = new Team(home, dir, 't1')
    const sent: Presence[][] = []
    const lessons: string[] = []
    const backend: TeamBackend = {
      kind: 'selfhosted',
      check: async () => undefined,
      listLearnings: async () => [],
      addLearning: async (l) => {
        if (!acceptsRepo(rules, l.repo)) throw new Error('teams.acme.dev answered 403: this team accepts only the repositories its admin listed')
        lessons.push(l.text)
      },
      upsertPresence: async (rows) => void sent.push(rows),
      removePresence: async () => undefined,
      listPresence: async () => [],
      listRepoRules: async () => rules,
      decideLearning: async () => undefined,
      listDecisions: async () => [],
      addDecision: async () => undefined
    }
    t.backend = backend
    return { t, sent, lessons }
  }
  const session = (repoKey: string, repo: string): Session =>
    ({ id: repoKey, repoKey, repo, title: 't', branch: 'b', agent: 'claude', status: 'running' }) as unknown as Session

  it('never publishes a session on a repository it does not accept, or one whose pin forbids it', async () => {
    const { t, sent } = serverTeam(['github.com/acme/*'])
    const pinned = tmp()
    writeFileSync(join(pinned, PIN_FILE), '{"teams": []}')
    await t.publish([session('github.com/acme/shop', tmp()), session('github.com/me/private', tmp()), session('github.com/acme/secret', pinned)])
    expect(sent.at(-1)!.map((p) => p.repo)).toEqual(['github.com/acme/shop'])
    expect(t.lockReason('github.com/me/private')).toMatch(/accepts only/)
  })

  it('never publishes the title of a queued task, which is its prompt', async () => {
    const { t, sent } = serverTeam(['github.com/acme/*'])
    const queued = { ...session('github.com/acme/shop', tmp()), title: 'fix the leak for ACME', privateTitle: true }
    await t.publish([queued])
    expect(sent.at(-1)![0].title).toBe(`Queued task ${queued.id}`)
    expect(JSON.stringify(sent)).not.toContain('ACME')
  })

  it('publishes the tickets a session works on, and lists who else has one', async () => {
    const { t, sent } = serverTeam(['github.com/acme/*'])
    const ticket = (identifier: string) => ({ identifier, title: 'x', url: 'u' })
    await t.publish([{ ...session('github.com/acme/shop', tmp()), ticket: ticket('ENG-1'), moreTickets: [ticket('ENG-2')] }])
    expect(sent.at(-1)![0].tickets).toEqual(['ENG-1', 'ENG-2'])
    const claims = [{ ticket: 'ENG-3', user: 'Noa', mine: false }, { ticket: 'ENG-4', user: 'Dana', mine: true }]
    t.backend.listClaims = async () => claims
    Object.assign(t, { info: async () => ({ role: 'admin' }) })
    t.backend.listPresence = async () => [{ ...(sent.at(-1)![0]), machine: 'other', user: 'Noa', tickets: ['ENG-3', 'ENG-5'] }]
    expect(await t.ticketHolders()).toEqual([{ ticket: 'ENG-3', user: 'Noa', releaseIn: 't1' }, { ticket: 'ENG-5', user: 'Noa' }])
    const released: unknown[] = []
    t.backend.releaseClaims = async (what) => void released.push(what)
    await t.releaseTicket('ENG-3')
    await t.releaseClaims('s1')
    expect(released).toEqual([{ ticket: 'ENG-3' }, { session: 's1' }])
  })

  it('carries on when claims cannot be read or released', async () => {
    const { t } = serverTeam(['github.com/acme/*'])
    const down = async () => {
      throw new Error('offline')
    }
    t.backend.listPresence = async () => []
    t.backend.listClaims = down
    t.backend.releaseClaims = down
    expect(await t.ticketHolders()).toEqual([])
    await expect(t.releaseClaims('s1')).resolves.toBeUndefined()
    t.backend.listClaims = async () => [{ ticket: 'ENG-1', user: 'Noa' }]
    Object.assign(t, { info: down })
    expect(await t.ticketHolders()).toEqual([{ ticket: 'ENG-1', user: 'Noa' }])
  })

  it('makes an agent token only on a server that offers them', async () => {
    const { t } = serverTeam(['github.com/acme/*'])
    Object.assign(t, { info: async () => ({ features: ['claims'] }) })
    expect(await t.agentToken()).toBeNull()
    Object.assign(t, { info: async () => ({ features: ['agent-tokens'] }) })
    Object.assign(t.backend, { agentToken: async () => ({ token: 'agent_abc' }) })
    Object.assign(t, { server: () => t.backend })
    expect(await t.agentToken()).toBe('agent_abc')
  })

  it('never publishes a hidden session', async () => {
    const { t, sent } = serverTeam(['github.com/acme/*'])
    await t.publish([{ ...session('github.com/acme/shop', tmp()), hidden: true }])
    expect(sent.at(-1) ?? []).toEqual([])
  })

  it('drops a queued lesson the server refuses for good, and keeps one that failed for another reason', async () => {
    const { t, lessons } = serverTeam(['github.com/acme/*'])
    t.backend.addLearning = async () => {
      throw new Error('offline')
    }
    await t.addLearning({ repo: 'github.com/acme/shop', text: 'kept', session: 's', agent: 'claude' })
    await t.addLearning({ repo: 'github.com/me/private', text: 'dropped', session: 's', agent: 'claude' })
    const real = serverTeam(['github.com/acme/*'])
    t.backend.addLearning = real.t.backend.addLearning
    expect(await t.flush()).toBe(0)
    expect(real.lessons).toEqual(['kept'])
    expect(lessons).toEqual([])
  })
})

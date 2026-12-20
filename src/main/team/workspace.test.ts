import { describe, expect, it } from 'vitest'

// The workspace rules of the team server (plain JavaScript, run by Node in the server image).
type Team = { id: string; name: string }
type Membership = { team: string; role: 'admin' | 'member' }
interface Rules {
  DEFAULT_TEAM: string
  resolveTeam: (a: { teams: Team[]; memberships: Membership[]; owner?: boolean; agentTeam?: string; header?: string }) => { team: Team; role: string }
  expiryFor: (kind: string, days?: number | null, now?: number) => Date
  usable: (row: { revoked_at?: Date | null; expires_at?: Date | string | null }, now?: number) => boolean
  mayIssue: (who: { role: string; agent: boolean; ownPerson: boolean }, kind: string, forSelf: boolean) => boolean
  teamId: (name: string, taken: string[], random?: () => string) => string
  RuleError: new (status: number, message: string) => Error & { status: number }
}
const load = async (): Promise<Rules> => (await import('../../../server/workspace.mjs' as string)) as Rules

const teams: Team[] = [
  { id: 'default', name: 'Acme' },
  { id: 'platform', name: 'Platform' },
  { id: 'payments', name: 'Payments' }
]
const failure = (fn: () => unknown): { status: number; message: string } => {
  try {
    fn()
  } catch (e) {
    return e as { status: number; message: string }
  }
  throw new Error('did not throw')
}

describe('which team a request is for', () => {
  it('uses the header, by id or by name, for a person in that team', async () => {
    const { resolveTeam } = await load()
    const memberships: Membership[] = [{ team: 'platform', role: 'admin' }, { team: 'payments', role: 'member' }]
    expect(resolveTeam({ teams, memberships, header: 'payments' })).toMatchObject({ team: { id: 'payments' }, role: 'member' })
    expect(resolveTeam({ teams, memberships, header: 'platform' })).toMatchObject({ role: 'admin' })
    expect(resolveTeam({ teams, memberships, header: 'PAYMENTS' }).team.id).toBe('payments')
  })

  it('refuses a team the person is not in, and a team that does not exist', async () => {
    const { resolveTeam } = await load()
    const memberships: Membership[] = [{ team: 'platform', role: 'member' }]
    expect(failure(() => resolveTeam({ teams, memberships, header: 'payments' })).status).toBe(403)
    expect(failure(() => resolveTeam({ teams, memberships, header: 'nope' })).status).toBe(404)
  })

  it('needs no header from a person in one team (old invite codes and app versions send none)', async () => {
    const { resolveTeam } = await load()
    expect(resolveTeam({ teams, memberships: [{ team: 'platform', role: 'member' }] }).team.id).toBe('platform')
  })

  it('prefers the default team, so a server that only had one team behaves as before', async () => {
    const { resolveTeam } = await load()
    const memberships: Membership[] = [{ team: 'platform', role: 'admin' }, { team: 'default', role: 'member' }]
    expect(resolveTeam({ teams, memberships })).toMatchObject({ team: { id: 'default' }, role: 'member' })
  })

  it('asks a person in several teams (none of them the default) to choose', async () => {
    const { resolveTeam } = await load()
    const e = failure(() => resolveTeam({ teams, memberships: [{ team: 'platform', role: 'member' }, { team: 'payments', role: 'member' }] }))
    expect(e.status).toBe(400)
    expect(e.message).toContain('AgentDeck-Team')
  })

  it('refuses a person in no team', async () => {
    const { resolveTeam } = await load()
    expect(failure(() => resolveTeam({ teams, memberships: [] })).status).toBe(403)
  })

  it('lets the owner act in any team as its admin, the default team without a header', async () => {
    const { resolveTeam } = await load()
    expect(resolveTeam({ teams, memberships: [], owner: true })).toMatchObject({ team: { id: 'default' }, role: 'admin' })
    expect(resolveTeam({ teams, memberships: [], owner: true, header: 'Payments' })).toMatchObject({ team: { id: 'payments' }, role: 'admin' })
    expect(failure(() => resolveTeam({ teams, memberships: [], owner: true, header: 'x' })).status).toBe(404)
  })

  it('binds an agent to its team, as a member, while its person is in it', async () => {
    const { resolveTeam } = await load()
    const memberships: Membership[] = [{ team: 'platform', role: 'admin' }]
    expect(resolveTeam({ teams, memberships, agentTeam: 'platform' })).toMatchObject({ team: { id: 'platform' }, role: 'member' })
    expect(resolveTeam({ teams, memberships, agentTeam: 'platform', header: 'Platform' }).team.id).toBe('platform')
    expect(failure(() => resolveTeam({ teams, memberships, agentTeam: 'platform', header: 'payments' })).status).toBe(403)
    expect(failure(() => resolveTeam({ teams, memberships: [], agentTeam: 'platform' })).status).toBe(403)
    expect(failure(() => resolveTeam({ teams, memberships, agentTeam: 'gone' })).status).toBe(403)
  })
})

describe('credentials', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')

  it('expire after the default for their kind, or the days asked, up to a limit', async () => {
    const { expiryFor } = await load()
    expect(expiryFor('device', undefined, now).toISOString()).toBe('2027-01-19T12:00:00.000Z')
    expect(expiryFor('agent', null, now).toISOString()).toBe('2027-03-20T12:00:00.000Z')
    expect(expiryFor('agent', 7, now).toISOString()).toBe('2026-12-27T12:00:00.000Z')
    expect(expiryFor('agent', 365, now).getTime()).toBe(now + 365 * 86_400_000)
  })

  it('refuse a lifetime past the limit, zero, nonsense and an unknown kind', async () => {
    const { expiryFor } = await load()
    for (const [kind, days] of [['device', 91], ['agent', 366], ['agent', 0], ['agent', -1], ['agent', 'soon'], ['agent', NaN]] as const)
      expect(failure(() => expiryFor(kind, days as number)).status).toBe(400)
    expect(failure(() => expiryFor('legacy')).status).toBe(400)
  })

  it('work until they expire or are revoked', async () => {
    const { usable } = await load()
    const later = new Date(now + 1000)
    expect(usable({ expires_at: later }, now)).toBe(true)
    expect(usable({ expires_at: new Date(now - 1) }, now)).toBe(false)
    expect(usable({ expires_at: later, revoked_at: new Date(now - 5000) }, now)).toBe(false)
    expect(usable({ expires_at: later.toISOString() }, now)).toBe(true)
  })

  it('are made by a member for themself (agents only), or by an admin; never by an agent', async () => {
    const { mayIssue } = await load()
    const member = { role: 'member', agent: false, ownPerson: true }
    expect(mayIssue(member, 'agent', true)).toBe(true)
    expect(mayIssue(member, 'device', true)).toBe(false)
    expect(mayIssue(member, 'agent', false)).toBe(false)
    expect(mayIssue({ role: 'admin', agent: false, ownPerson: false }, 'device', false)).toBe(true)
    expect(mayIssue({ role: 'admin', agent: true, ownPerson: true }, 'agent', true)).toBe(false)
  })
})

describe('team ids', () => {
  it('are readable, and never the default or one already taken', async () => {
    const { teamId } = await load()
    expect(teamId('Platform Team!', [])).toBe('platform-team')
    expect(teamId('  ', [])).toBe('team')
    expect(teamId('Platform', ['platform'], () => 'ab12')).toBe('platform-ab12')
    expect(teamId('default', [], () => 'ab12')).toBe('default-ab12')
    expect(teamId('Zürich ✓', [])).toBe('zurich')
  })
})

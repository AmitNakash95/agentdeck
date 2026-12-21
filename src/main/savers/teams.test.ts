import { describe, expect, it } from 'vitest'
import type { SaversView } from '../../shared/types'
import { saversView, setTeamSaver, syncTeamSavers, type SaverStore, type SaverTeam } from './teams'

function fakes(role: 'admin' | 'member' = 'admin') {
  const server = { ids: ['github'], down: false }
  const team = (id: string, withServer = true): SaverTeam => ({
    id,
    name: `Team ${id}`,
    serverBackend: () =>
      withServer
        ? {
            listSavers: async () => (server.down ? Promise.reject(new Error('offline')) : server.ids),
            setSaver: async (i, on) => {
              if (role !== 'admin') throw new Error('Only an admin can switch token savers on for the team')
              server.ids = on ? [...new Set([...server.ids, i])] : server.ids.filter((x) => x !== i)
              return server.ids
            }
          }
        : null,
    info: async () => (server.down ? null : { role })
  })
  const seen: Record<string, string[]> = {}
  const store: SaverStore = {
    saversView: () => ({ catalog: [], projects: [], optOut: [] }) as Omit<SaversView, 'teams'>,
    teamSaverIds: (t) => seen[t] ?? [],
    setTeamSavers: (t, ids) => void (seen[t] = ids)
  }
  return { server, team, store, seen }
}

describe('team token savers', () => {
  it('reads what the admin switched on, for team servers only', async () => {
    const { team, store, seen } = fakes()
    await syncTeamSavers([team('a'), team('personal'), team('supabase', false)], store)
    expect(seen).toEqual({ a: ['github'] })
  })

  it('keeps what it last saw when the server does not answer', async () => {
    const { team, store, seen, server } = fakes()
    await syncTeamSavers([team('a')], store)
    server.down = true
    await syncTeamSavers([team('a')], store)
    expect(seen.a).toEqual(['github'])
    const view = await saversView([team('a')], store)
    expect(view.teams).toEqual([{ teamId: 'a', teamName: 'Team a', admin: false, enabled: ['github'], error: 'the team server did not answer' }])
  })

  it('shows each team with whether you are its admin', async () => {
    const admin = await saversView([fakes('admin').team('a')], fakes('admin').store)
    expect(admin.teams[0]).toMatchObject({ teamId: 'a', admin: true })
    const f = fakes('member')
    const member = await saversView([f.team('a')], f.store)
    expect(member.teams[0]).toMatchObject({ admin: false, enabled: ['github'] })
    expect(member.teams[0]).not.toHaveProperty('error')
  })

  it('switches a saver for the team through the server, and passes on a refusal', async () => {
    const f = fakes('admin')
    await setTeamSaver([f.team('a')], f.store, 'a', 'files', true)
    expect(f.seen.a).toEqual(['github', 'files'])
    await setTeamSaver([f.team('a')], f.store, 'a', 'github', false)
    expect(f.seen.a).toEqual(['files'])
    const m = fakes('member')
    await expect(setTeamSaver([m.team('a')], m.store, 'a', 'files', true)).rejects.toThrow('Only an admin')
    await expect(setTeamSaver([m.team('local', false)], m.store, 'local', 'files', true)).rejects.toThrow('Only a team server')
    await expect(setTeamSaver([], m.store, 'nope', 'files', true)).rejects.toThrow('Only a team server')
  })
})

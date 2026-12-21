import type { SaversView } from '../../shared/types'

/** What this module needs from a team and from the finder (so it can be tested without a server). */
export interface SaverTeam {
  id: string
  name: string
  serverBackend(): { listSavers(): Promise<string[]>; setSaver(id: string, on: boolean): Promise<string[]> } | null
  info(): Promise<{ role: string } | null>
}

export interface SaverStore {
  saversView(): Omit<SaversView, 'teams'>
  teamSaverIds(teamId: string): string[]
  setTeamSavers(teamId: string, ids: string[]): void
}

const serverTeams = (teams: SaverTeam[]) => teams.filter((t) => t.id !== 'personal' && t.serverBackend())

/** Reads what each team server's admin switched on. A server that cannot be reached keeps what was last seen. */
export async function syncTeamSavers(teams: SaverTeam[], store: SaverStore): Promise<void> {
  for (const t of serverTeams(teams)) {
    const ids = await t.serverBackend()!.listSavers().catch(() => null)
    if (ids) store.setTeamSavers(t.id, ids)
  }
}

/** The savers screen: the catalog, your switches per project, and each team server's switches. */
export async function saversView(teams: SaverTeam[], store: SaverStore): Promise<SaversView> {
  await syncTeamSavers(teams, store)
  const rows = await Promise.all(
    serverTeams(teams).map(async (t) => {
      const info = await t.info().catch(() => null)
      return { teamId: t.id, teamName: t.name, admin: info?.role === 'admin', enabled: store.teamSaverIds(t.id), ...(info ? {} : { error: 'the team server did not answer' }) }
    })
  )
  return { ...store.saversView(), teams: rows }
}

/** An admin switches a saver on or off for the whole team; the server refuses anyone else. */
export async function setTeamSaver(teams: SaverTeam[], store: SaverStore, teamId: string, id: string, on: boolean): Promise<void> {
  const server = teams.find((t) => t.id === teamId)?.serverBackend()
  if (!server) throw new Error('Only a team server can switch token savers on for a team.')
  store.setTeamSavers(teamId, await server.setSaver(id, on))
}

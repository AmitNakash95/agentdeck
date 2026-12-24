// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import type { Ticket } from '../../shared/types'
import { arrange, NO_FILTERS, rememberTicketRepo, repoForTicket } from './tickets'

const t = (identifier: string, over: Partial<Ticket> = {}): Ticket => ({
  id: identifier, identifier, title: identifier, url: '', state: 'To do', stateType: 'unstarted', team: 'Core', project: '', assignee: '', mine: false,
  createdAt: '2026-01-01', updatedAt: '2026-01-01', priority: 0, description: '', ...over
})
const list = [
  t('ENG-10', { priority: 3, updatedAt: '2026-03-01', project: 'Web' }),
  t('ENG-2', { priority: 1, createdAt: '2026-02-01', state: 'Doing', stateType: 'started', description: 'login breaks' }),
  t('ENG-3', { stateType: 'backlog', state: 'Backlog', team: 'Ops', project: 'Api', labels: ['bug'] })
]
const ids = (f: Partial<typeof NO_FILTERS>) => arrange(list, { ...NO_FILTERS, ...f }).flatMap((g) => g.issues.map((i) => i.identifier))

describe('ticket filters and sorting', () => {
  it('sorts every way', () => {
    expect(ids({})[0]).toBe('ENG-10')
    expect(ids({ sort: 'created' })[0]).toBe('ENG-2')
    expect(ids({ sort: 'priority' })).toEqual(['ENG-2', 'ENG-10', 'ENG-3'])
    expect(ids({ sort: 'status' })).toEqual(['ENG-2', 'ENG-10', 'ENG-3'])
    expect(ids({ sort: 'identifier' })).toEqual(['ENG-2', 'ENG-3', 'ENG-10'])
  })

  it('filters by words, status, project, team, priority and label', () => {
    expect(ids({ query: 'LOGIN eng' })).toEqual(['ENG-2'])
    expect(ids({ statuses: ['backlog', 'started'] }).sort()).toEqual(['ENG-2', 'ENG-3'])
    expect(ids({ project: 'No project' })).toEqual(['ENG-2'])
    expect(ids({ team: 'Ops' })).toEqual(['ENG-3'])
    expect(ids({ priority: '3' })).toEqual(['ENG-10'])
    expect(ids({ label: 'bug' })).toEqual(['ENG-3'])
    expect(ids({ query: 'nothing' })).toEqual([])
  })

  it('groups by status in the order work flows, and by project with the rest last', () => {
    expect(arrange(list, { ...NO_FILTERS, group: 'status' }).map((g) => g.name)).toEqual(['Doing', 'To do', 'Backlog'])
    expect(arrange(list, { ...NO_FILTERS, group: 'project' }).map((g) => g.name)).toEqual(['Api', 'Web', 'No project'])
  })
})

describe('where to work on a ticket', () => {
  beforeEach(() => localStorage.clear())
  const projects = [{ path: '/code/app', name: 'app', key: 'github.com/acme/app', published: true }]

  it('is an issue’s own repository, else the folder last used for its project or team', () => {
    const issue = t('Acme/App#1', { url: 'https://github.com/Acme/App/issues/1', project: 'Acme/App' })
    expect(repoForTicket(issue, projects)).toBe('/code/app')
    expect(repoForTicket(list[0], projects)).toBe('')
    rememberTicketRepo(list[0], '/code/web')
    expect(repoForTicket(t('ENG-11', { project: 'Web' }))).toBe('/code/web')
    expect(repoForTicket(t('ENG-12'))).toBe('/code/web') // same team
    localStorage.setItem('agentdeck.ticketRepo', '{')
    expect(repoForTicket(list[0])).toBe('')
  })
})

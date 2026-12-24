import type { Project, Ticket } from '../../shared/types'

export type TicketSort = 'updated' | 'created' | 'priority' | 'status' | 'identifier'
export type TicketGroup = '' | 'status' | 'project'

export interface TicketFilters {
  query: string
  /** Empty: any. Statuses are kinds (started, unstarted…), so teams with their own names still match. */
  statuses: string[]
  project: string
  team: string
  priority: string
  label: string
  sort: TicketSort
  group: TicketGroup
}

export const NO_FILTERS: TicketFilters = { query: '', statuses: [], project: '', team: '', priority: '', label: '', sort: 'updated', group: '' }
/** A ticket in no project, in the project filter and as a group. */
export const NO_PROJECT = 'No project'
export const PRIORITY = ['No priority', 'Urgent', 'High', 'Medium', 'Low']
/** In the order work flows: what is under way first. */
export const STATUSES: [type: string, label: string][] = [['started', 'In progress'], ['unstarted', 'To do'], ['backlog', 'Backlog'], ['triage', 'Triage']]

const statusRank = (type: string) => {
  const n = STATUSES.findIndex(([t]) => t === type)
  return n < 0 ? STATUSES.length : n
}
// Urgent first; no priority last.
const priorityRank = (p: number) => p || 5

const COMPARE: Record<TicketSort, (a: Ticket, b: Ticket) => number> = {
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  created: (a, b) => b.createdAt.localeCompare(a.createdAt),
  priority: (a, b) => priorityRank(a.priority) - priorityRank(b.priority) || b.updatedAt.localeCompare(a.updatedAt),
  status: (a, b) => statusRank(a.stateType) - statusRank(b.stateType) || priorityRank(a.priority) - priorityRank(b.priority),
  identifier: (a, b) => a.identifier.localeCompare(b.identifier, undefined, { numeric: true })
}

/** Every word of the search must appear somewhere in the ticket. */
function matches(i: Ticket, f: TicketFilters): boolean {
  if (f.statuses.length && !f.statuses.includes(i.stateType)) return false
  if (f.project && (i.project || NO_PROJECT) !== f.project) return false
  if (f.team && i.team !== f.team) return false
  if (f.priority && String(i.priority) !== f.priority) return false
  if (f.label && !i.labels?.includes(f.label)) return false
  const text = `${i.identifier} ${i.title} ${i.project} ${i.assignee} ${i.labels?.join(' ') ?? ''} ${i.description}`.toLowerCase()
  return f.query.toLowerCase().split(/\s+/).every((word) => text.includes(word))
}

/** The tickets to show, filtered, sorted and in their groups (one unnamed group when not grouped). */
export function arrange(issues: Ticket[], f: TicketFilters): { name: string; issues: Ticket[] }[] {
  const found = issues.filter((i) => matches(i, f)).sort(COMPARE[f.sort])
  if (!found.length) return []
  if (!f.group) return [{ name: '', issues: found }]
  const groups = new Map<string, Ticket[]>()
  for (const i of found) {
    const name = f.group === 'status' ? i.state : i.project || NO_PROJECT
    groups.set(name, [...(groups.get(name) ?? []), i])
  }
  const rank = ([name, list]: [string, Ticket[]]) => (f.group === 'status' ? String(statusRank(list[0].stateType)) : name === NO_PROJECT ? '￿' : name)
  return [...groups].sort((a, b) => rank(a).localeCompare(rank(b))).map(([name, list]) => ({ name, issues: list }))
}

export type TicketSource = 'linear' | 'github'
export const isIssue = (i: Ticket) => i.url.startsWith('https://github.com/')

const REPOS = 'agentdeck.ticketRepo'
const places = (i: Ticket) => [i.project && `project:${i.project}`, `team:${i.team}`].filter(Boolean) as string[]
const saved = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(REPOS) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

/**
 * Where to work on it: a GitHub issue's own repository when you have a copy, else the folder you last used for tickets
 * of this project (or this team).
 */
export function repoForTicket(i: Ticket, projects: Project[] = []): string {
  const own = isIssue(i) && projects.find((p) => p.key.toLowerCase() === `github.com/${i.project}`.toLowerCase())
  return (own && own.path) || places(i).map((p) => saved()[p]).find(Boolean) || ''
}
export const rememberTicketRepo = (i: Ticket, repo: string): void =>
  localStorage.setItem(REPOS, JSON.stringify({ ...saved(), ...Object.fromEntries(places(i).map((p) => [p, repo])) }))

import type { AgentId, QueueTask } from './types'

/** A task queue shared with teammates through a team server. Only the owner changes it. */
export interface SharedTask {
  id: string
  title: string
  prompt: string
  agent: AgentId
  model?: string
  /** A member id ('' : nobody yet). */
  assignee: string
}

export interface SharedQueueDraft {
  id?: string
  name: string
  /** The repository key (host/owner/name): each member works in their own clone of it. */
  repo: string
  /** Member ids invited, besides the owner. */
  members: string[]
  tasks: SharedTask[]
  /** The owner pressed Go. */
  started: boolean
  /** Agents may pass their final reports to each other, for members who each allow it. */
  share?: boolean
  /** The plan's version when it was opened: the server refuses the save when it has changed since. */
  version?: string
}

/** One member's answer and progress; only that member writes it. */
export interface QueueReply {
  member: string
  /** 'changed' is worked out by the app: the tasks are no longer the ones that were approved. */
  answer: 'approved' | 'declined' | 'changed'
  /** Of the tasks that were approved. */
  hash: string
  tasks: Record<string, QueueTask['status']>
  /** Final reports of finished tasks, sent only with that member's permission. */
  reports?: Record<string, string>
}

/** What you allow for one queue. Kept on your computer. */
export interface Consent {
  /** Your agents' final reports go to the queue. */
  send: boolean
  /** Your agents are given teammates' reports. */
  receive: boolean
  /** Your agents pick up unassigned tasks when they have nothing else in this plan. */
  claim?: boolean
  /** An agent of yours that reviews each finished task and sums up the plan. Costs tokens; off unless chosen. */
  supervisor?: SupervisorConfig
}

export interface SupervisorConfig {
  agent: 'claude' | 'ollama' | 'atomic'
  model?: string
}

export interface Supervision {
  total: number
  reviews: { taskId: string; title: string; text: string }[]
  summary?: string
}

export interface SharedQueue extends Required<Omit<SharedQueueDraft, 'version'>> {
  /** Absent from an older server, which checks nothing. */
  version?: string
  owner: string
  replies: QueueReply[]
  /** Unassigned tasks a member has taken: task id to member id. The first to claim wins. */
  claims?: Record<string, string>
}

/** Who has a task: the person it was given to, else whoever claimed it. */
export const holderOf = (q: Pick<SharedQueue, 'claims'>, t: SharedTask): string => t.assignee || q.claims?.[t.id] || ''

export interface Person {
  id: string
  name: string
  /** Invited, and has not signed in yet. */
  invited?: boolean
}

export interface SharedQueueView extends SharedQueue {
  supervision?: Supervision
  /** Changes when your tasks in it change: what you approve is exactly what you were shown. */
  hash: string
  /** The same, covering the free tasks too: what you approve when your agents may claim them. */
  claimHash: string
  /** 'changed': you approved it, but your tasks are different now. */
  mine: 'none' | 'approved' | 'changed' | 'declined'
  consent: Consent
}

export interface TeamQueues {
  teamId: string
  teamName: string
  me: string
  people: Person[]
  queues: SharedQueueView[]
  error?: string
}

/** You were given tasks (or may claim one) and have not answered, or they changed since you approved them. */
export const isAsked = (q: Pick<SharedQueueView, 'owner' | 'mine' | 'tasks'>, me: string): boolean =>
  q.owner !== me && (q.mine === 'none' || q.mine === 'changed') && q.tasks.some((t) => t.assignee === me || !t.assignee)

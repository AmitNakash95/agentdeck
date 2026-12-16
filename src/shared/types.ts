export type AgentId = 'claude' | 'codex' | 'gemini' | 'shell'

export const AGENTS: Record<AgentId, { label: string; command: string }> = {
  claude: { label: 'Claude Code', command: 'claude' },
  codex: { label: 'Codex', command: 'codex' },
  gemini: { label: 'Gemini CLI', command: 'gemini' },
  shell: { label: 'Shell', command: '' }
}

/** running: output in the last few seconds; waiting: alive but quiet (probably needs you); exited: process ended. */
export type SessionStatus = 'running' | 'waiting' | 'exited'

export interface Session {
  id: string
  title: string
  agent: AgentId
  repo: string
  branch: string
  baseBranch: string
  worktree: string
  createdAt: number
  status: SessionStatus
  exitCode?: number
  /** The agent process has started at least once, so its CLI may have a conversation to resume. */
  ran?: boolean
}

export interface NewSessionInput {
  repo: string
  agent: AgentId
  title: string
  baseBranch?: string
}

export interface DiffResult {
  stat: string
  patch: string
}

export interface Api {
  listSessions(): Promise<Session[]>
  /** Absolute path of each agent's CLI, or null when it is not installed. */
  agents(): Promise<Record<AgentId, string | null>>
  createSession(input: NewSessionInput): Promise<Session>
  pickRepo(): Promise<string | null>
  listBranches(repo: string): Promise<string[]>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  restart(id: string): Promise<void>
  backlog(id: string): Promise<string>
  diff(id: string): Promise<DiffResult>
  commit(id: string, message: string): Promise<string>
  archive(id: string, deleteBranch: boolean): Promise<void>
  addLearning(id: string, text: string): Promise<string>
  openInEditor(id: string): Promise<void>
  onData(cb: (id: string, data: string) => void): () => void
  onSessions(cb: (sessions: Session[]) => void): () => void
}

import type { ProfileInput, ProfileSkill, ProfileView } from './profiles'
import type { AgentDef, AgentHubView, AgentInput, AgentRun, AgentView, DraftReply } from './agents'
import type { Consent, Person, SharedQueueDraft, SupervisorConfig, TeamQueues } from './sharedqueue'
export type AgentId = 'claude' | 'codex' | 'gemini' | 'ollama' | 'atomic' | 'shell'

export const AGENTS: Record<AgentId, { label: string; command: string }> = {
  claude: { label: 'Claude Code', command: 'claude' },
  codex: { label: 'Codex', command: 'codex' },
  gemini: { label: 'Gemini CLI', command: 'gemini' },
  // A local model from Ollama, driven by Claude Code's agent loop (Ollama speaks the Anthropic API).
  ollama: { label: 'Ollama (local)', command: 'claude' },
  // Atomic Chat's own coding agent (Pi, inside the app), on the model its Local API Server serves.
  atomic: { label: 'Atomic Chat', command: 'pi' },
  shell: { label: 'Shell', command: '' }
}

/** Agents whose conversations are Claude Code transcripts (metrics, search, handoff and tools read them). */
export const usesClaude = (a: AgentId): boolean => a === 'claude' || a === 'ollama'
/** A model served on this computer: one has to be chosen, and Claude's own aliases mean nothing to it. */
export const usesLocalModel = (a: AgentId): boolean => a === 'ollama' || a === 'atomic'

/** A model name an agent CLI accepts: opus, gpt-5-codex, qwen3-coder:30b, hf.co/org/model:Q4_K_M. */
export const MODEL_NAME = /^\w[\w.:/@-]{0,99}$/

/**
 * What a session means for you, from its process status and what it said last:
 * working · needs you (a question or a permission prompt) · done (finished its turn) · resolved (you, or a merged
 * pull request, closed it) · stopped (the process ended with an error).
 */
export type SessionState = 'working' | 'needs-you' | 'done' | 'resolved' | 'stopped'

export const STATE_LABEL: Record<SessionState, string> = { working: 'Working', 'needs-you': 'Needs you', done: 'Done', resolved: 'Resolved', stopped: 'Stopped' }

export function sessionState(s: Pick<Session, 'status' | 'attention' | 'resolved' | 'exitCode'>): SessionState {
  if (s.resolved) return 'resolved'
  if (s.status === 'running') return 'working'
  if (s.status === 'waiting') return s.attention === 'done' ? 'done' : 'needs-you'
  return s.exitCode === 0 ? 'done' : 'stopped'
}

export const needsYou = (s: Pick<Session, 'status' | 'attention' | 'resolved' | 'exitCode'>) => sessionState(s) === 'needs-you'

/** running: output in the last few seconds; waiting: alive but quiet (probably needs you); exited: process ended. */
/** One entry of a session's chat view: a message, or a tool the agent used. */
export interface ChatItem {
  kind: 'user' | 'agent' | 'tool'
  text: string
  failed?: boolean
}

/** What a live chat is doing: the reply so far, and what it asks you. */
export interface ChatLive {
  busy: boolean
  text: string
  ask?: { id: string; title: string; detail: string; questions?: { question: string; options: string[] }[] }
}

export type SessionStatus = 'running' | 'waiting' | 'exited'

export interface Session {
  id: string
  title: string
  /** The title is a queued task's own text: it stays on this computer (see sharedTitle). */
  privateTitle?: boolean
  /** Teammates don't see this session. Team lessons still reach it. */
  hidden?: boolean
  /** The agent runs for the chat view, not in a terminal. */
  chat?: boolean
  agent: AgentId
  repo: string
  branch: string
  /** The branch existed before this session (opened from a branch or pull request). */
  borrowed?: boolean
  baseBranch: string
  /** Stable id for the repo across machines: the normalized origin URL, else the folder name. */
  repoKey: string
  worktree: string
  createdAt: number
  status: SessionStatus
  exitCode?: number
  /** The agent process has started at least once, so its CLI may have a conversation to resume. */
  ran?: boolean
  /** The team this session shares learnings and presence with ('personal' = only this computer). */
  teamId?: string
  /** When the status last changed (ms), e.g. how long a session has been waiting for you. */
  statusSince?: number
  /** Time spent in each state so far (ms), not counting the current stretch since statusSince. */
  timing?: SessionTiming
  /** Its pull request's URL, once there is one (opened from AgentDeck or found on GitHub). */
  pr?: string
  /** Its branch's upstream and pull request, as last read (see branch.ts). */
  branchState?: BranchState
  /** Its own ports and name suffix (see ports.ts). */
  slot?: number
  /** Other sessions on the repository that changed the same files. */
  overlaps?: Overlap[]
  /** The repository's "done means" check for its latest work. */
  check?: { state: 'running' | 'passed' | 'failed' | 'gave-up'; attempts: number }
  /** Claude Code only: steer it from claude.ai or the Claude app (its Remote Control). */
  remoteControl?: boolean
  /** remoteControl was switched while it was working: applied when the agent finishes its turn. */
  remotePending?: boolean
  /** How many times its conversation was handed off to a fresh one. */
  handoffs?: number
  /** While waiting: the agent asked something or shows a prompt (input), or finished its turn (done). */
  attention?: 'input' | 'done'
  /** Agents it spawned in its current conversation: how many are working, and the most recent ones. */
  subagents?: { running: number; total: number; recent: SubAgent[] }
  /** Approved lessons for its repo that arrived since its agent started, not yet sent or dismissed. */
  news?: LessonNews[]
  /** You asked to send them: typed when the agent finishes its turn. */
  newsQueued?: boolean
  /** Closed by you, or by its pull request merging. Cleared when you send the agent something new. */
  resolved?: boolean
  /** A handoff under way, and its step. */
  handoff?: 'finishing' | 'wrapping-up' | 'exiting' | 'stopping' | 'starting'
  /** The Linear ticket or GitHub issue this session works on. */
  ticket?: { identifier: string; title: string; url: string }
  /** Further tickets the same session works through after `ticket`. */
  /** The profile it was started with: applied again on every start. */
  profile?: { id: string; name: string; problem?: string }
  /** Its profile's "done" check, used instead of the repository's. */
  profileCheck?: string
  /** One of your agents, chosen when the session was made; runId once it was set up. */
  reviewAgent?: { id: string; runId?: string }
  moreTickets?: { identifier: string; title: string; url: string }[]
  /** The model the agent runs (empty: the agent's own default). */
  model?: string
}

export interface LessonNews {
  id: string
  text: string
  author: string
}

export type PrChecks = 'pass' | 'fail' | 'pending' | 'none'

export interface PrInfo {
  number: number
  url: string
  title: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  head: string
  base: string
  checks: PrChecks
  review: 'approved' | 'changes' | 'required' | null
  conflicts: boolean
}

export interface BranchState {
  /** Commits ahead of / behind the branch on origin; null when it was never pushed. */
  upstream: { ahead: number; behind: number } | null
  pr: PrInfo | null
  /** The step that fits now (push, fix checks, …), or null. */
  next: SessionNext | null
  checkedAt: number
  /** Why the pull request could not be read (gh missing, signed out), if so. */
  note?: string
}

export interface SessionNext {
  kind: 'push' | 'open-pr' | 'checks' | 'conflicts' | 'review' | 'merged' | 'closed'
  label: string
  hint: string
  /** For the agent, when the step is its to do. */
  prompt?: string
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  /** auto: downloaded and installed on restart; manual: you download it (unsigned macOS, .deb); off: development build. */
  mode: 'auto' | 'manual' | 'off'
  current: string
  version?: string
  percent?: number
  error?: string
  checkedAt?: number
}

/** An agent a session spawned (Claude Code's Agent tool). */
export interface SubAgent {
  id: string
  description: string
  /** Its type: general-purpose, Explore, a custom agent… */
  kind: string
  state: 'running' | 'done' | 'failed'
  startedAt: number
  endedAt?: number
}

/** One line of the team activity feed. */
export interface ActivityEvent {
  id: string
  at: string
  teamId: string
  kind: 'started' | 'finished' | 'lesson' | 'skill' | 'tool' | 'pr' | 'merged' | 'resolved'
  who: string
  project: string
  text: string
  url?: string
}

export interface SessionTiming {
  working: number
  waiting: number
  /** How many times it stopped to wait for you. */
  waits: number
}

/** What the agent did, from its own transcript (Claude Code and Codex). */
export interface TokenCounts { input: number; output: number; cacheRead: number; cacheWrite: number }

export interface SessionMetrics {
  agent: AgentId
  /** Messages you sent it. */
  turns: number
  toolCalls: number
  tokens: TokenCounts
  /** The same tokens by the model that used them: a session can change model part way. */
  byModel?: Record<string, TokenCounts>
  /** Tokens in its context at the last reply. */
  context: number
  contextWindow?: number
  model?: string
}

/** One file of an agent skill folder (text). */
export interface SkillFile {
  path: string
  content: string
}

/** A skill shared with a team: approved for everyone, or waiting for the admin. */
export interface TeamSkill {
  id: string
  name: string
  description: string
  files: SkillFile[]
  author: string
  status: 'proposed' | 'approved'
  createdAt: string
  decidedBy?: string
  /** You shared it. */
  mine?: boolean
}

/** A skill on this computer you could share (~/.claude/skills). */
export interface LocalSkill {
  name: string
  description: string
  dir: string
  files: SkillFile[]
}

export interface TeamSkillsView {
  teamId: string
  teamName: string
  /** Approval needs a team server (Supabase has no admin; Personal has no one to share with). */
  supported: boolean
  admin: boolean
  skills: TeamSkill[]
  error?: string
}

export interface SkillsView {
  teams: TeamSkillsView[]
  local: LocalSkill[]
}

/** One text file attached to a team's or project's initial context. */
export interface ContextFile {
  name: string
  content: string
}

/** What a team or project gives every new session: a standing preprompt and reference files. */
export interface ContextSet {
  prompt: string
  /** Projects only: 'extend' adds to the team's set, 'replace' stands alone. */
  mode: 'extend' | 'replace'
  files: ContextFile[]
}

/** A set as kept and shown: where it applies, who wrote it, and whether it is in force. */
export interface ContextEntry extends ContextSet {
  /** 'team', or a repository key for a project. */
  scope: string
  id: string
  author: string
  updatedAt: string
  /** 'proposed' waits for the team admin (a member's change on a team server). */
  status: 'approved' | 'proposed'
  decidedBy?: string
  /** You wrote it. */
  mine?: boolean
}

export interface TeamContextView {
  teamId: string
  teamName: string
  personal: boolean
  /** Sets are kept on a team server and shared; otherwise they stay on this computer. */
  shared: boolean
  /** May change the sets directly (the Personal team's owner, or a team server's admin). Others propose. */
  admin: boolean
  entries: ContextEntry[]
  /** Projects (repository keys) you have sessions on with this team, plus those that already have a set. */
  repos: string[]
  error?: string
}

/** What a session of a team on a project will be given. */
export interface ContextPreview {
  /** The team it comes from (the one a new session on that repository would share with). */
  team?: string
  /** The INITIAL-CONTEXT.md text; empty when there is nothing. */
  text: string
  layers: { label: string; chars: number; files: { name: string; size: number }[] }[]
}

/** Where a search matched inside a session. */
export interface SearchHit {
  id: string
  matches: { who: 'you' | 'agent' | 'terminal'; text: string }[]
}

/** A teammate who already has a ticket. */
export interface TicketHolder {
  ticket: string
  user: string
  /** The team whose claim you may release (an admin, or any Supabase member). */
  releaseIn?: string
}

/** A Linear ticket or a GitHub issue, as the ticket browser lists it. */
export interface Ticket {
  id: string
  identifier: string
  title: string
  url: string
  /** The state's name (In Progress) and kind (backlog, unstarted, started, completed, canceled). */
  state: string
  stateType: string
  team: string
  /** GitHub only. */
  labels?: string[]
  /** The Linear project's name, or the GitHub repository (owner/name); empty when the ticket is in none. */
  project: string
  /** Who it is assigned to (empty: nobody), and whether that is you. */
  assignee: string
  mine: boolean
  createdAt: string
  updatedAt: string
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: number
  description: string
}

/** Whose open tickets the ticket browser shows. */
export type TicketScope = 'mine' | 'unassigned' | 'all'

export interface TicketList {
  issues: Ticket[]
  /** There are more than were loaded. */
  more: boolean
}

export interface LinearStatus {
  connected: boolean
  user?: string
  error?: string
  /** False where there is no system keychain: the key is then kept only until AgentDeck quits. */
  remembered: boolean
}

/** What a session changed since it branched, for the dashboard. */
export interface SessionChanges {
  /** Commits on the session's branch that are not on its base branch. */
  commits: number
  files: number
  added: number
  removed: number
  /** Edits not committed yet (tracked or new files). */
  uncommitted: boolean
}

export interface Insights {
  changes: Record<string, SessionChanges>
  /** Newest first, across every team and project you have sessions in. Approved lessons only. */
  lessons: (Learning & { teamId: string })[]
  /** Suggested lessons waiting for a person, across the same projects. */
  suggested: number
}

/** What the team-tools finder saw agents repeat, and the tool it drafted for it. */
export type ToolPattern = 'sequence' | 'heavy' | 'fixloop' | 'orientation' | 'risky'

export interface ToolSuggestion {
  id: string
  pattern: ToolPattern
  repoKey: string
  repoName: string
  title: string
  /** What was seen, in a sentence. */
  why: string
  sessions: number
  occurrences: number
  /** Estimated from this project's own transcripts; 0 for a guard. */
  saving: { tokens: number; minutes: number }
  /** A few sessions where it happened, with the matching steps (secrets redacted). */
  evidence: { sessionId: string; title: string; agent: AgentId; at: number; steps: string[] }[]
  draft: ToolDraft
}

export interface ToolDraft {
  /** command: a script in .agentdeck/bin; note: a line in .agentdeck/TOOLS.md. */
  type: 'command' | 'note'
  name: string
  description: string
  content: string
}

/** A tool on a team server: proposed by a member, approved by the admin. */
export interface SharedTool extends ToolDraft {
  id: string
  repoKey: string
  repoName: string
  sha256: string
  author: string
  status: 'proposed' | 'approved'
  createdAt: string
  decidedBy?: string
  /** You shared it. */
  mine?: boolean
}

/** One team's shared tools, as you see them. */
export interface TeamToolsView {
  teamId: string
  teamName: string
  admin: boolean
  tools: (SharedTool & {
    /** For a command: you trusted this exact content (it runs in your sessions). */
    trusted: boolean
    /** For a command: you trusted an earlier version; trust again to use this one. */
    changed: boolean
    /** The content does not match its sha256: refused. */
    tampered: boolean
  })[]
  error?: string
}

/** A tool you accepted: on for your sessions on that project. */
export interface TeamTool extends ToolDraft {
  id: string
  pattern: ToolPattern
  repoKey: string
  repoName: string
  acceptedAt: number
}

/** What importing a backup's tools would do. Tools are yours, not a team's: they go to this computer. */
export interface ToolImportReview {
  /** Not here yet: added only if you tick them (a script runs on your computer when an agent uses it). */
  added: TeamTool[]
  unchanged: number
  /** The same tool (or a command with the same name on the project), different now. */
  conflicts: { id: string; current: TeamTool; backup: TeamTool }[]
  /** Dismissed ideas in the backup; they are always merged, so they are not suggested again. */
  dismissed: number
}

/** Per tool id: 'add' or 'skip' for a new one; 'keep', 'replace' or 'both' for a conflict. */
export type ToolImportChoice = 'add' | 'skip' | 'keep' | 'replace' | 'both'

/** A token saver in AgentDeck's catalog: a few read-only scripts, off until someone switches them on. */
export interface SaverInfo {
  id: string
  title: string
  summary: string
  needs: string
  /** Digest of the scripts, to compare with what is in `.agentdeck/bin`. */
  sha256: string
  commands: { name: string; sha256: string }[]
}

/** Token savers as you see them: switched on per project (yours), or for a whole team (its admin's switch). */
export interface SaversView {
  catalog: SaverInfo[]
  /** Projects you have sessions on, with the saver ids you switched on for each. */
  projects: { repoKey: string; repoName: string; enabled: string[] }[]
  /** Team servers: the ids the admin switched on for everyone. */
  teams: { teamId: string; teamName: string; admin: boolean; enabled: string[]; error?: string }[]
  /** Team-enabled savers you turned off on this computer. */
  optOut: string[]
}

export interface ToolsView {
  suggestions: ToolSuggestion[]
  accepted: TeamTool[]
  scannedAt?: number
  /** Sessions whose transcripts were read in the last scan. */
  sessionsRead: number
}

export interface NewSessionInput {
  repo: string
  agent: AgentId
  title: string
  baseBranch?: string
  /** Defaults to the team this repo was last used with. */
  teamId?: string
  /** The title is the task's own text: keep it out of the branch name and what the team sees. */
  privateTitle?: boolean
  /** Don't show this session to teammates. */
  hidden?: boolean
  /** A Linear ticket (ENG-123) or GitHub issue (owner/name#12): the agent starts with it as its first message. */
  ticket?: string
  /** With a ticket: move it to In Progress in Linear. */
  startTicket?: boolean
  /** Tickets to work through after `ticket`, in this order, in the same session. */
  moreTickets?: string[]
  /** Work on an existing branch or pull request (a branch name, #12, or its URL) instead of a new branch. */
  from?: string
  /** The model to run (empty: the agent's default; required for Ollama). */
  model?: string
  /** A command run once in the new worktree before the agent starts (npm install…). */
  setup?: string
  /** Claude Code only: start with Remote Control (missing: the setting). */
  remoteControl?: boolean
  /** One of your agents: put into the session, for its agent to call before it says the work is done. */
  reviewAgent?: string
  /** A profile of yours (Claude Code and Ollama). */
  profile?: string
}

export interface Overlap {
  sessionId: string
  title: string
  files: string[]
}

export interface TaskProposal {
  title: string
  prompt: string
}

export interface QueueTask extends TaskProposal {
  id: string
  /** The profile its session starts with (Claude Code and Ollama). */
  profile?: string
  /** proposed: an agent suggested it and a person has not approved it. */
  status: 'proposed' | 'queued' | 'running' | 'done' | 'failed'
  repo: string
  agent: AgentId
  model?: string
  teamId?: string
  baseBranch?: string
  /** A Linear ticket (ENG-12) or GitHub issue (owner/name#12) its session is started from. */
  ticket?: string
  /** Move that Linear ticket to In Progress when the session starts. */
  startTicket?: boolean
  /** Further tickets for the same session, in order. */
  moreTickets?: string[]
  /** The session that proposed it (its swarm's lead), told when it finishes. */
  parent?: string
  /** Tasks added together, shown and managed as one group. */
  batch?: string
  /** A person paused its group: it is not started until resumed. */
  held?: boolean
  /** When a swarm worker was asked to commit work it had left uncommitted. */
  reminded?: number
  /** It came from a queue shared with your team, and you approved it. */
  shared?: { teamId: string; queueId: string; taskId: string }
  sessionId?: string
  createdAt: number
  startedAt?: number
  report?: string
  error?: string
}

/** A conversation in the Atomic Chat app, which AgentDeck follows but did not start. */
export interface AtomicChat {
  id: string
  title: string
  /** The model that last replied, else the one the conversation is set to. */
  model: string
  /** The engine that ran it, such as llamacpp. */
  provider: string
  replies: number
  /** Tokens the model wrote, over all replies. */
  written: number
  /** Tokens per second of the last reply; 0 when not recorded. */
  speed: number
  /** When something was last said. */
  at: number
  status: SessionStatus
  /** The project was found from the folder the conversation worked in. */
  auto: boolean
  /** You said it belongs to no project. */
  ignored: boolean
  path?: string
  repoKey?: string
  teamId?: string
}

/** A repository you can start work on. */
export interface Project {
  path: string
  name: string
  /** Its repository key (host/owner/name, or a local one when it has no origin). */
  key: string
  /** It has an origin remote. */
  published: boolean
}

export type PublishTarget = { kind: 'github'; private: boolean } | { kind: 'url'; url: string }

export interface QueueState {
  tasks: QueueTask[]
  paused: boolean
  /** Tokens used by finished tasks since the queue was last resumed. */
  spentTokens: number
  /** Swarms under way, by their lead's session id. */
  swarms?: Record<string, SwarmUse>
}

/** What a swarm has used since it started, or since you last allowed it more. */
export interface SwarmUse {
  startedAt: number
  /** Each member's token count when first seen, and what it has used since. */
  base: Record<string, number>
  used: Record<string, number>
  /** Set when a limit was reached: no messages are delivered and no worker starts until you allow more. */
  paused?: 'time' | 'tokens' | 'you'
}

export type SwarmMemberState = 'working' | 'needs you' | 'waiting for a peer' | 'idle' | 'done' | 'failed' | 'stopped'

/** A swarm as shown to the person: who is in it, how each is doing, and everything that was said. */
export interface SwarmView {
  leadId: string
  title: string
  members: { sessionId: string; name: string; title: string; state: SwarmMemberState }[]
  messages: { id: string; from: string; to: string; type: string; text: string; at: number }[]
  /** Absent once no worker is running or queued. */
  use?: SwarmUse
  /** Every agent still on the job is waiting for another: nobody will move without you. */
  stuck: boolean
}

export interface ChangedFile {
  path: string
  /** git's letter: A added, M modified, D deleted, R renamed. */
  status: string
  /** It has changes that are not committed. */
  uncommitted: boolean
  /** Renamed and not committed yet: its old path, committed with it. */
  from?: string
}

export interface DiffResult {
  stat: string
  patch: string
  files: ChangedFile[]
}

/** What AgentDeck needs from this computer, for the first run. */
export interface EnvironmentCheck {
  id: string
  label: string
  ok: boolean
  /** Needed for AgentDeck to work at all. */
  required: boolean
  /** When not ok: the command or step that fixes it. */
  fix?: string
  /** The fix is a command to run as it stands, so it can be copied. */
  command?: boolean
}

export interface Settings {
  /** Start AgentDeck when you log in (hidden in the menu bar / tray when that is on). */
  openAtLogin: boolean
  /** An icon in the macOS menu bar or the Windows / Linux tray; closing the window keeps sessions running. */
  tray: boolean
  theme: 'system' | 'light' | 'dark'
  /** 'glass' is translucent; the others are solid, quiet colors (no blur, no gradients). Each has a light and a dark variant. */
  look: 'glass' | 'graphite' | 'slate' | 'sage' | 'sand'
  /** Scales the whole window, terminals included. */
  textSize: 'small' | 'default' | 'large' | 'larger'
  /** 'system' follows the OS setting; 'on' always uses gentle cross-fades instead of motion. */
  reduceMotion: 'system' | 'on'
  /** 'system' follows the OS setting; 'more' always uses stronger borders and text. */
  contrast: 'system' | 'more'
  /** Show the focus ring on every focused control, not only during keyboard navigation. */
  focusRings: boolean
  /** Desktop notifications (only while AgentDeck is not the app in front). */
  notifyWaiting: boolean
  notifyDone: boolean
  /** A teammate or remote agent starts on a project where you have a live session. */
  notifyTeam: boolean
  /** A teammate saves a lesson on one of your projects. */
  notifyLessons: boolean
  /** A new team-tool suggestion (off by default). */
  notifyTools: boolean
  /** Send your token counts to your team server's board: you see yours per ticket, others only large totals (off by default). */
  shareTokens: boolean
  /** Teammates see that you work in Atomic Chat, on the projects its conversations belong to (off by default). Never their titles. */
  atomicShare: boolean
  /** Scheduled lessons backups into backupDir (empty: ~/Documents/AgentDeck backups). */
  backupSchedule: 'off' | 'daily' | 'weekly'
  backupDir: string
  /** How many scheduled backups to keep; older ones are deleted. */
  backupKeep: number
  /** The agent New session starts with ('' : the last one used). */
  favoriteAgent: AgentId | ''
  /** The setup command of each repository you gave one, by its folder. Yours only: never read from the repository. */
  repoSetup: Record<string, string>
  /** The command a repository's work must pass before it counts as done (yours only, like repoSetup). */
  repoCheck: Record<string, string>
  /** How many queued tasks run at once. */
  maxParallel: number
  /** Start no more queued tasks after this many tokens (0: no limit). */
  queueTokenBudget: number
  /** A swarm pauses and asks you after this long, or this many tokens (0: no limit). Cache reads are not counted. */
  swarmMinutes: number
  swarmTokens: number
  /** Start every new Claude Code session with Remote Control on. */
  remoteControlDefault: boolean
  /** Put the lesson hooks in each agent's own settings, so sessions started outside AgentDeck follow the rule too. */
  lessonsEverywhere: boolean
  /** Each agent's default model ('' or missing: the agent's own default). */
  agentModels: Partial<Record<AgentId, string>>
  /** Check GitHub releases for a new version every 6 hours, and say when there is one. */
  checkUpdates: boolean
  /** Your permission to download and install a new version by itself (off: AgentDeck asks you first). */
  autoUpdate: boolean
  /** When the backup folder is a git repository: commit one file and push it, instead of dated copies. */
  backupGit: boolean
  /** An Obsidian vault (or any folder) where agents write notes, in its AgentDeck/ folder ('' : off). */
  knowledgeDir: string
  /** Search the notes by meaning too, with a local Ollama embedding model (off: words only). */
  knowledgeEmbeddings: boolean
  knowledgeModel: string
}

export interface KnowledgeHit {
  name: string
  title: string
  type: string
  project: string
  tags: string[]
  summary: string
  path: string
}

/** A note waiting for a person: a possible duplicate (of another note) or a draft. */
export interface KnowledgeReviewItem {
  name: string
  title: string
  path: string
  project: string
  duplicateOf: string
  draft: boolean
}

/** The knowledge vault as Settings shows it. */
export interface KnowledgeStatus {
  enabled: boolean
  dir: string
  notes: number
  projects: number
  /** Why it is not working, if it is not (the folder is gone, node is missing). */
  problem?: string
  /** `node` is on PATH, so agents can start the notes server. */
  agentsReady: boolean
  embeddings: 'off' | 'ready' | 'unavailable'
  /** Notes with a vector, when embeddings are on. */
  embedded?: number
}

export const DEFAULT_SETTINGS: Settings = {
  openAtLogin: false,
  remoteControlDefault: false,
  lessonsEverywhere: false,
  repoSetup: {},
  repoCheck: {},
  maxParallel: 3,
  queueTokenBudget: 0,
  swarmMinutes: 60,
  swarmTokens: 2_000_000,
  tray: true,
  theme: 'system',
  look: 'glass',
  textSize: 'default',
  reduceMotion: 'system',
  contrast: 'system',
  focusRings: false,
  notifyWaiting: true,
  notifyDone: true,
  notifyTeam: true,
  notifyLessons: true,
  notifyTools: false,
  shareTokens: false,
  atomicShare: false,
  backupSchedule: 'off',
  backupDir: '',
  backupKeep: 30,
  backupGit: true,
  favoriteAgent: '',
  agentModels: {},
  checkUpdates: true,
  autoUpdate: false,
  knowledgeDir: '',
  knowledgeEmbeddings: false,
  knowledgeModel: 'bge-m3'
}

/** What the platform allows for "open at login" (not from a development build on macOS or Linux). */
export interface LoginSupport {
  supported: boolean
  reason?: string
}

/** Things the menu bar / tray (or the app menu) asks the window to do. */
export type AppCommand =
  | { type: 'session-action'; id: string; action: 'rename' | 'learning' | 'changes' | 'archived' | 'split' }
  | { type: 'open-session'; id: string } | { type: 'new-session' } | { type: 'tickets' } | { type: 'overview' } | { type: 'toggle-overview' } | { type: 'tools' } | { type: 'agents' } | { type: 'review' } | { type: 'sessions' } | { type: 'settings'; tab?: 'general' | 'data' }
  | { type: 'add-tasks' } | { type: 'teams' } | { type: 'search' } | { type: 'notifications' } | { type: 'step-session'; by: 1 | -1 } | { type: 'open-plan'; key: string }

/** One team found in a backup file, and the lessons it holds. */
export interface BackupFileTeam {
  id: string
  name: string
  count: number
}

export interface ImportPreview {
  file: string
  exportedAt: string
  teams: BackupFileTeam[]
  /** Tools in the backup (none in a backup from before tools were saved). */
  tools: number
  /** Your profiles in the backup. */
  profiles?: ProfileCopy[]
  /** Your agents in the backup. */
  agents?: { id: string; title: string; when: string; items: number }[]
  /** Skills in the backup; key is its place in the file, for importSkills. */
  skills: { key: number; teamId: string; teamName: string; name: string; description: string; author: string; files: SkillFile[] }[]
}

/** What importing one backup team into one of your teams would do. */
export interface ImportReview {
  from: string
  to: string
  toName: string
  added: number
  unchanged: number
  conflicts: { id: string; repo: string; current: Learning; backup: Learning }[]
  /** On a team server only the admin may overwrite a lesson. */
  canReplace: boolean
}

export interface BackupStatus {
  dir: string
  lastAt: string | null
  lastFile: string | null
  lastError: string | null
  lastAttemptAt?: string | null
  /** Teams the last scheduled backup could not list in full, with the reason. */
  incomplete?: string[]
  /** The folder is a git repository and backups are versioned there. */
  git?: boolean
  /** What happened with git last time (nothing changed, not pushed and why). */
  gitNote?: string
}

export interface Api {
  /** Your profiles, and the teams whose server can keep a private copy. */
  profiles(): Promise<ProfilesView>
  saveProfile(input: ProfileInput): Promise<ProfilesView>
  removeProfile(id: string): Promise<ProfilesView>
  /** Picks a skill folder (with a SKILL.md) to copy into a profile. null when cancelled. */
  pickProfileSkill(): Promise<ProfileSkill | null>
  /** Profiles a team's server holds that are missing here or differ, with every command each would run. */
  profileServerCopies(teamId: string): Promise<ProfileCopy[]>
  restoreProfiles(teamId: string, ids: string[]): Promise<ProfilesView>
  importProfiles(file: string, ids: string[]): Promise<number>
  agentHub(): Promise<AgentHubView>
  agentsForRepo(repo: string): Promise<AgentView[]>
  saveAgent(input: AgentInput & { projectPath?: string }): Promise<AgentHubView>
  removeAgent(id: string): Promise<AgentHubView>
  draftAgent(description: string, answers: { question: string; answer: string }[]): Promise<DraftReply>
  /** Agents a team's server holds that are missing on this computer or differ. */
  agentServerCopies(teamId: string): Promise<AgentDef[]>
  restoreAgents(teamId: string, ids: string[]): Promise<AgentHubView>
  importAgents(file: string, ids: string[]): Promise<number>
  callAgent(sessionId: string, agentId: string): Promise<void>
  agentRuns(sessionId: string): Promise<AgentRun[]>
  /** The native menu of your agents for a session. */
  agentMenu(sessionId: string): void
  /** Saves every lesson in every team to a Markdown backup chosen in a save dialog. null when cancelled. */
  exportLessons(): Promise<{ file: string; lessons: number; tools: number; incomplete: string[] } | null>
  /** Picks a backup file and lists the teams in it. null when cancelled. */
  openBackup(): Promise<ImportPreview | null>
  /** Compares each mapped backup team (backup team id → your team id) with what that team has now. */
  reviewImport(file: string, mapping: Record<string, string>): Promise<ImportReview[]>
  /** Imports: new lessons always; each conflict as decided (keyed by lesson id). */
  applyImport(file: string, mapping: Record<string, string>, choices: Record<string, 'keep' | 'replace' | 'both'>): Promise<{ added: number; replaced: number; kept: number }>
  /** Compares the backup's tools with the ones you use now. */
  reviewToolImport(file: string): Promise<ToolImportReview>
  applyToolImport(file: string, choices: Record<string, ToolImportChoice>): Promise<{ added: number; replaced: number; kept: number }>
  backupStatus(): Promise<BackupStatus>
  backupNow(): Promise<BackupStatus>
  chooseBackupDir(): Promise<string | null>
  knowledgeStatus(): Promise<KnowledgeStatus>
  chooseKnowledgeDir(): Promise<string | null>
  knowledgeSync(): Promise<KnowledgeStatus>
  knowledgeOpen(): Promise<void>
  knowledgeSearch(query: string): Promise<KnowledgeHit[]>
  knowledgeReview(): Promise<KnowledgeReviewItem[]>
  knowledgeResolve(name: string, action: 'merge' | 'keep'): Promise<string>
  knowledgeOpenNote(path: string): Promise<void>
  /** Copies text to the system clipboard (works whether or not the window has focus). */
  copy(text: string): Promise<void>
  /** Versions, installed tools and team/update state as text for a bug report (nothing personal). */
  diagnostics(): Promise<string>
  environment(): Promise<EnvironmentCheck[]>
  queue(): Promise<QueueState>
  queueAdd(tasks: Pick<QueueTask, 'repo' | 'agent' | 'model' | 'profile' | 'title' | 'prompt' | 'ticket' | 'startTicket' | 'moreTickets'>[]): Promise<void>
  projects(): Promise<Project[]>
  /** Asks where to put it, then creates a folder with a git repository. null: cancelled. */
  createProject(name: string, teamId?: string): Promise<string | null>
  publishProject(path: string, target: PublishTarget): Promise<void>
  /** Who the GitHub CLI is signed in as; `fresh` asks again. */
  githubStatus(fresh?: boolean): Promise<GithubStatus>
  githubRepos(): Promise<GithubRepo[]>
  githubIssues(scope: TicketScope): Promise<TicketList>
  githubSearchIssues(query: string): Promise<Ticket[]>
  /** Building the vault from past conversations: what it would read, the run, and the notes you keep. */
  retroPlan(): Promise<RetroPlan>
  retroRun(model: string): Promise<RetroState>
  retroState(): Promise<RetroState>
  retroCancel(): Promise<void>
  retroSave(ids: string[]): Promise<{ saved: number; skipped: number }>
  /** Asks where to put it, then clones. null: cancelled. */
  githubClone(repo: string): Promise<string | null>
  sharedQueues(): Promise<TeamQueues[]>
  sharedQueueSupervise(teamId: string, id: string, config: SupervisorConfig | null): Promise<void>
  sharedQueueSave(teamId: string, draft: SharedQueueDraft, folder: string, consent?: Consent): Promise<void>
  sharedQueueRemove(teamId: string, queueId: string): Promise<void>
  /** hash: of the tasks you were shown. folder: your clone of the repository. */
  sharedQueueApprove(teamId: string, queueId: string, hash: string, folder: string, consent?: Consent): Promise<void>
  sharedQueueDecline(teamId: string, queueId: string): Promise<void>
  /** Who should do each task: an agent's suggestion, or an even split when it cannot give one. */
  sharedQueueSuggest(tasks: string[], people: Person[]): Promise<{ assignees: string[]; by: 'claude' | 'split' }>
  queueApprove(id: string): Promise<void>
  queueRemove(id: string): Promise<void>
  /** Pauses or resumes these tasks only. Agents already running are not stopped. */
  queueHold(ids: string[], held: boolean): Promise<void>
  queuePause(paused: boolean): Promise<void>
  /** Gives a paused swarm another full time and token allowance. */
  swarmAllow(leadId: string): Promise<void>
  swarms(): Promise<SwarmView[]>
  /** A message from you, to one member by name or to 'all'. */
  swarmSend(leadId: string, to: string, text: string): Promise<void>
  /** Delivers no messages and starts no worker until you allow more. Agents at work carry on. */
  swarmPause(leadId: string): Promise<void>
  /** Pauses the swarm and stops every agent in it. */
  swarmStop(leadId: string): Promise<void>
  recheck(id: string): Promise<void>
  /** Brings the main window forward and runs a command there. */
  showInMain(command: AppCommand): void
  popOutOverview(): void
  overviewWindowOpen(): Promise<boolean>
  onOverviewWindow(cb: (open: boolean) => void): () => void
  /** Writes a window error to the log file. */
  reportError(text: string): void
  openLogs(): void
  /** Shows the folder to import into Atomic Chat, so its own agent chats follow the lesson rule. */
  showAtomicPackage(): void
  settings(): Promise<{ settings: Settings; login: LoginSupport }>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  onSettings(cb: (s: Settings) => void): () => void
  onCommand(cb: (c: AppCommand) => void): () => void
  /** The bell's list, newest first. */
  notices(): Promise<Notice[]>
  noticeRead(id?: string): Promise<void>
  noticeDismiss(id?: string): Promise<void>
  onNotices(cb: (items: Notice[]) => void): () => void
  listSessions(): Promise<Session[]>
  /** Absolute path of each agent's CLI, or null when it is not installed. */
  agents(): Promise<Record<AgentId, string | null>>
  /** Models to offer for an agent: Claude's aliases, Ollama's installed models (empty for the others: type one). */
  models(agent: AgentId): Promise<string[]>
  createSession(input: NewSessionInput): Promise<Session>
  pickRepo(): Promise<string | null>
  listBranches(repo: string): Promise<string[]>
  write(id: string, data: string): void
  /** The conversation of a session, from its agent's transcript, and what is happening now in a live chat. */
  chat(id: string): Promise<{ items: ChatItem[]; live?: ChatLive } | null>
  /** Restarts the session as a chat or as a terminal, resuming the same conversation. */
  setChat(id: string, on: boolean): Promise<void>
  chatAnswer(id: string, ask: string, allow: boolean, answers?: Record<string, string>): void
  chatStop(id: string): void
  resize(id: string, cols: number, rows: number): void
  restart(id: string): Promise<void>
  backlog(id: string): Promise<string>
  diff(id: string): Promise<DiffResult>
  commit(id: string, message: string, files?: string[]): Promise<string>
  archive(id: string, deleteBranch: boolean): Promise<void>
  /** What can be brought back: work kept when sessions were archived, and worktrees with no session. */
  recovery(): Promise<Recovery>
  recoverSessions(): Promise<number>
  /** Returns the name of the new branch holding the restored work. */
  restoreArchived(id: string): Promise<string>
  addLearning(id: string, text: string): Promise<string>
  /** Turns, tool calls and tokens from the agent's transcript; null for agents without one. */
  sessionMetrics(id: string): Promise<SessionMetrics | null>
  skills(): Promise<SkillsView>
  /** The team activity feed, newest first. */
  activity(): Promise<ActivityEvent[]>
  updateStatus(): Promise<UpdateStatus>
  checkForUpdates(): Promise<UpdateStatus>
  /** Restarts into a downloaded update; with a manual one, opens its download page. */
  installUpdate(): Promise<void>
  onUpdate(cb: (s: UpdateStatus) => void): () => void
  /** Shared tools of each team on a team server, with your trust. */
  teamTools(): Promise<TeamToolsView[]>
  /** Shares one of your tools with a team (the admin approves it). */
  shareTool(teamId: string, toolId: string): Promise<{ id: string; status: SharedTool['status'] }>
  decideTool(teamId: string, id: string, approve: boolean): Promise<void>
  /** Admin: retires a tool on every teammate's computer; author: withdraws a proposal. */
  retireTool(teamId: string, id: string): Promise<void>
  /** Runs (or stops running) a team command in your sessions, pinned to the content you read. */
  trustTool(id: string, sha256: string, on: boolean): Promise<void>
  /** Shares skills from a backup with your teams (the admin approves them as usual). */
  importSkills(file: string, picks: { key: number; teamId: string }[]): Promise<{ approved: number; proposed: number }>
  /** Shares one of your skills with a team: approved at once for the admin, otherwise it waits for the admin. */
  shareSkill(teamId: string, dir: string): Promise<SkillsView>
  decideSkill(teamId: string, id: string, approve: boolean): Promise<SkillsView>
  removeSkill(teamId: string, id: string): Promise<SkillsView>
  /** Every team's initial context (preprompt and files per team and project). */
  contexts(): Promise<TeamContextView[]>
  /** Saves a set for a team ('team') or a project (its repository key). A member of a team server proposes; the admin's applies at once. */
  saveContext(teamId: string, scope: string, set: ContextSet): Promise<TeamContextView[]>
  /** Removes a set (admin), or withdraws your own proposal. */
  removeContext(teamId: string, id: string): Promise<TeamContextView[]>
  decideContext(teamId: string, id: string, approve: boolean): Promise<TeamContextView[]>
  /** What a new session of that team (or, with '', of the team that repository was last used with) on that repository (a repository key, or a folder on this computer) will receive. */
  previewContext(teamId: string, repo: string): Promise<ContextPreview>
  /** Asks how to archive (keep or delete the branch, or cancel), then archives. True when archived. */
  askArchive(id: string): Promise<boolean>
  /** Shows the session's right-click menu. */
  sessionMenu(id: string): void
  /** Which session the window shows (and the one beside it), for the Session menu in the menu bar. */
  sessionShown?(id: string | null, split: string | null): void
  /** Searches what you asked, what agents answered and what terminals show, across your sessions. */
  searchSessions(query: string): Promise<SearchHit[]>
  /** Pushes the branch and opens a pull request (or GitHub's compare page). Returns its URL. */
  openPr(id: string): Promise<{ url: string; how: 'created' | 'exists' | 'compare' }>
  /** Reads the session's upstream and pull request now. */
  refreshBranch(id: string): Promise<BranchState>
  /** Does the step its branch state calls for (push, ask the agent, archive, open the pull request). */
  runNext(id: string): Promise<'done' | 'archived' | 'none'>
  /** Ends the agent's conversation and starts a fresh one here, briefed on the work so far. */
  /** Asks the agent to stop, waits for it to exit, then starts a fresh conversation briefed on the work. force: stop it right away. */
  handoff(id: string, force?: boolean): Promise<void>
  /** Marks a session resolved, or open again. */
  resolve(id: string, resolved: boolean): Promise<void>
  /** A new name; the branch keeps its own. */
  renameSession(id: string, title: string): Promise<Session>
  openInEditor(id: string): Promise<void>
  /** 'darwin', 'linux' or 'win32'. */
  platform: string
  /** Changes per session and recent team lessons, for the dashboard. */
  insights(): Promise<Insights>
  /** Suggested lessons waiting for a person, approved ones, the decision history and what each agent suggested. */
  reviewList(): Promise<ReviewView>
  /** How many suggested lessons wait for a person on your projects (for the badge). */
  reviewCount(): Promise<number>
  /** Team creator: who may approve and reject suggested lessons on a team server. */
  setReviewBy(teamId: string, who: 'admin' | 'members'): Promise<void>
  /** Whether a lesson a person saves waits for somebody else (team creator only). */
  setSecondPerson(teamId: string, on: boolean): Promise<void>
  /** Approves (with the text as edited), rejects or, for an approved lesson, removes it; returns the refreshed view. */
  reviewDecide(teamId: string, repo: string, id: string, action: 'approve' | 'reject', text?: string, details?: LessonDetails): Promise<ReviewView>
  tools(): Promise<ToolsView>
  scanTools(): Promise<ToolsView>
  /** Turns a suggestion on for your sessions on that project, with the draft as you edited it. */
  acceptTool(id: string, draft: ToolDraft): Promise<ToolsView>
  dismissTool(id: string): Promise<ToolsView>
  removeTool(id: string): Promise<ToolsView>
  /** Token savers: the catalog, your per-project switches and each team's. */
  savers(): Promise<SaversView>
  /** Switches a saver on or off for one of your projects. */
  setSaver(repoKey: string, id: string, on: boolean): Promise<SaversView>
  /** A team admin switches a saver on or off for the whole team. */
  setTeamSaver(teamId: string, id: string, on: boolean): Promise<SaversView>
  /** You turn off a saver your team admin switched on, on this computer only (or back on). */
  optOutSaver(id: string, off: boolean): Promise<SaversView>
  /** The scripts of a saver, to read before switching it on. */
  saverSource(id: string): Promise<{ name: string; content: string }[]>
  linearStatus(): Promise<LinearStatus>
  /** Checks the key with Linear, then keeps it (encrypted). */
  linearConnect(key: string): Promise<LinearStatus>
  linearDisconnect(): Promise<LinearStatus>
  /** Your open tickets, or a search (text or ENG-123). */
  linearSearch(query: string): Promise<Ticket[]>
  linearList(scope: TicketScope): Promise<TicketList>
  /** Every team you are in, with each one's connection status. */
  teams(): Promise<TeamsView>
  /** Adds a team from a URL and token (checked first; rejects with the reason when it does not answer). */
  addTeam(config: TeamConfig): Promise<TeamsView>
  /** Joins a team from an invite code (adk1_...). Joining the same server again updates that team. */
  joinTeam(code: string, user: string): Promise<TeamsView>
  /** Leaves a team on this computer. Its sessions keep running and move to Personal. */
  leaveTeam(teamId: string): Promise<TeamsView>
  /** Your role and the team's name; null for Personal and for Supabase teams. */
  teamInfo(teamId: string): Promise<TeamInfo | null>
  members(teamId: string): Promise<Member[]>
  /** The repositories a team accepts ('host/owner/name' or 'host/owner/*'); empty: any. Admin changes them. */
  repoRules(teamId: string): Promise<string[]>
  addRepoRule(teamId: string, pattern: string): Promise<string[]>
  removeRepoRule(teamId: string, pattern: string): Promise<string[]>
  /** Creates a member and returns their invite code (shown once). */
  inviteMember(teamId: string, name: string): Promise<string>
  revokeMember(teamId: string, memberId: string): Promise<void>
  /** Creator only: make a member an admin, or an admin a member again. */
  setMemberRole(teamId: string, memberId: string, role: 'admin' | 'member'): Promise<void>
  /** The team's MCP endpoint and your token, for connecting remote agents. Null for Personal and Supabase. */
  mcpEndpoint(teamId: string): Promise<{ url: string; token: string } | null>
  /** Invite code for a Supabase team (the shared key). */
  shareCode(teamId: string): Promise<string>
  prerequisites(): Promise<Prerequisites>
  /** Starts the team server on this computer with Docker and adds it as a team you admin. */
  /** lan: teammates on this network can reach the server (plain HTTP); otherwise only this computer. */
  setupLocalServer(teamName: string, user: string, lan: boolean): Promise<TeamsView>
  /** Installs or updates the team server on a computer reached over SSH, then adds the team. */
  setupRemoteServer(target: { host: string; port?: number }, teamName: string, user: string): Promise<TeamsView>
  onSetupProgress(cb: (line: string) => void): () => void
  /** Absolute path of the project, for showing copyable deploy commands. */
  projectDir(): Promise<string>
  /** Teammates' running sessions (not this machine's), freshest first. */
  /** Tickets teammates already have. */
  /** The team a new session on this project shares with when you don't choose one. */
  teamForRepo(repo: string): Promise<string>
  ticketHolders(): Promise<TicketHolder[]>
  /** A new token for a remote agent, or null when the team server is too old to make one. */
  agentToken(teamId: string): Promise<string | null>
  oldVersions(teamId: string): Promise<OldVersion[]>
  restoreVersion(teamId: string, kind: OldVersion['kind'], id: string): Promise<void>
  releaseTicket(teamId: string, ticket: string): Promise<void>
  /** Opens the team server's board in the browser, signed in. */
  openBoard(teamId: string): Promise<void>
  teamPresence(): Promise<Presence[]>
  /** Your Atomic Chat conversations of the last week, read from this computer. */
  atomicChats(): Promise<AtomicChat[]>
  /** The conversation's project folder; '' for "not a project", null to go by its folder again. */
  atomicAssign(id: string, path: string | null): Promise<AtomicChat[]>
  learnings(id: string): Promise<Learning[]>
  /** Tells the agent about its new lessons, now or when it finishes its turn. */
  sendNews(id: string): Promise<void>
  setRemoteControl(id: string, on: boolean): Promise<void>
  dismissNews(id: string): Promise<void>
  /** Takes back a Send that is still waiting for the turn to end. */
  cancelNews(id: string): Promise<void>
  onData(cb: (id: string, data: string) => void): () => void
  onSessions(cb: (sessions: Session[]) => void): () => void
}

/** Where team data (learnings, presence) lives. Code and worktrees always stay local and sync through git. */
export type BackendKind = 'local' | 'selfhosted' | 'gcp' | 'aws' | 'railway' | 'cloud'

export interface TeamConfig {
  backend: BackendKind
  /** Your name as teammates see it. */
  user: string
  /** selfhosted, gcp, aws: the AgentDeck server URL. cloud: the Supabase project URL. */
  url?: string
  /** selfhosted, gcp, aws: your personal or admin token. cloud: the Supabase API key. */
  token?: string
  /** The team's display name, from the server or the invite. */
  team?: string
  /**
   * A team server on a computer you reach over SSH: AgentDeck connects through an encrypted tunnel, and url is the
   * server's address on that computer (http://127.0.0.1:8787).
   */
  ssh?: { host: string; port?: number; remotePort?: number }
}

export interface TeamSummary extends TeamStatus {
  id: string
  name: string
  /** Your name in this team. */
  user: string
}

/** Every team you are in. 'personal' (this computer only) is always first. */
export interface TeamsView {
  user: string
  teams: TeamSummary[]
}

export interface TeamInfo {
  team: string
  /** admin can invite and remove members. */
  role: 'admin' | 'member'
  /** The team's creator (holds the server's own admin token): the only one who can make members admins. */
  owner?: boolean
  name: string
  /** The server holds suggested lessons back until a person approves them (older servers do not). */
  review?: boolean
  /** Who may approve and reject suggested lessons: the admins (default), or every member. */
  reviewBy?: 'admin' | 'members'
  secondPerson?: boolean
  /** What this server can do beyond the basics; an older server says nothing. */
  features?: string[]
  /** The service that hosts this team decides who is in it, so nobody is invited, promoted or removed from the app. */
  hostMembers?: boolean
  /** False when the service that hosts this team has no board page to open. */
  boardPage?: false
}

/** A skill, tool or initial context that a newer approval replaced. */
export interface OldVersion {
  kind: 'skill' | 'tool' | 'context'
  id: string
  name: string
  /** The start of its text. */
  preview: string
  author: string
  createdAt: string
}

export interface Member {
  id: string
  name: string
  role?: 'admin' | 'member'
  createdAt: string
  revoked: boolean
}

/** Tools the setup screens check for, with whether each is installed. */
export type Prerequisites = Record<'docker' | 'dockerRunning' | 'terraform' | 'gcloud' | 'aws' | 'railway' | 'node', boolean>

/**
 * A lesson an AI agent wrote waits as 'suggested' until a person approves it; 'rejected' keeps its text so it is not
 * suggested again. No status means approved: every lesson saved before suggestions existed, and every lesson a person saves.
 */
export type LessonStatus = 'suggested' | 'rejected'

export interface Learning {
  id: string
  repo: string
  text: string
  author: string
  session: string
  /** 'mcp': a remote agent that saved it through the team server's MCP endpoint. */
  agent: AgentId | 'mcp'
  createdAt: string
  status?: LessonStatus
  /** Optional details: a name, where and when it was learned, and where else it applies. */
  title?: string
  source?: string
  commit?: string
  checkedOn?: string
  repos?: string[]
  topics?: string[]
  /** Sessions that were given it and called it wrong, until a person says it is right (team server). */
  wrong?: number
}

/** A lesson's optional details, as a person edits them. */
export type LessonDetails = Pick<Learning, 'title' | 'source' | 'commit' | 'checkedOn' | 'repos' | 'topics'>

/** What one entry of a project's decision history records. */
export type DecisionKind = 'suggested' | 'saved' | 'approved' | 'edited' | 'rejected' | 'removed' | 'decision'

/**
 * One entry of a project's decision history: append-only, never edited, synced with the team's lessons. Lesson entries
 * (suggested, saved, approved, edited, rejected, removed) say who did what to which lesson, and an edit keeps the text
 * before. 'decision' entries are project decisions an agent or a person wrote down as a `type: decision` note.
 */
export interface Decision {
  id: string
  repo: string
  kind: DecisionKind
  /** The lesson (or the vault note) this is about. */
  subject: string
  /** The text decided on; for an edit, the text after. */
  text: string
  /** Edits only: the text before. */
  before?: string
  /** Who did it: a person's name (the team member behind an agent, for a suggestion). */
  actor: string
  by: 'person' | 'agent'
  /** The agent the lesson or decision came from ('mcp': a remote agent). */
  agent?: string
  session?: string
  at: string
}

/** A suggested or approved lesson in the Review screen, with the team it belongs to. */
export interface ReviewItem extends Learning {
  teamId: string
  teamName: string
  /** false: a member of a team server sees suggestions but only an admin decides; or the lesson is still queued. */
  canReview: boolean
  /** Still waiting to upload to the team: nobody can decide on it yet. */
  queued?: boolean
}

/** What each agent suggested and what happened to it. */
export interface AgentTally {
  agent: string
  suggested: number
  approved: number
  edited: number
  rejected: number
  /** Waiting for a person now. */
  pending: number
}

export interface ReviewView {
  suggested: ReviewItem[]
  approved: ReviewItem[]
  history: (Decision & { teamId: string; teamName: string })[]
  tally: AgentTally[]
}

/** One ticket session as the team board keeps it, after the session ends too. No free text. */
export interface WorkReport {
  id: string
  repo: string
  user: string
  agent: AgentId
  tickets: string[]
  pr: { number: number; state: PrInfo['state']; checks: PrChecks } | null
  /** By model, only when you share token counts. */
  tokens: Record<string, TokenCounts> | null
}

/** One running session, published so teammates see who is working on what. */
/** Why a teammate's session waits, when its agent said. */
export type WaitReason = 'approval' | 'question' | 'error' | 'access' | 'checks' | 'dependency'
export const WAIT_REASON: Record<WaitReason, string> = { approval: 'waiting for approval', question: 'waiting for an answer', error: 'stopped on an error', access: 'missing access', checks: 'blocked by failing checks', dependency: 'waiting for other work' }

export interface Presence {
  id: string
  repo: string
  user: string
  machine: string
  title: string
  branch: string
  agent: AgentId
  status: SessionStatus
  /** Only while it waits. */
  reason?: WaitReason
  /** The model it uses, when its agent says. */
  model?: string
  updatedAt: string
  /** Set on this side: which of your teams this teammate is in. */
  teamId?: string
  /** The Linear tickets or GitHub issues it works on. */
  tickets?: string[]
}

export interface TeamStatus {
  backend: BackendKind
  ok: boolean
  error?: string
  /** Learnings and history not uploaded yet, waiting in the outbox. */
  pending: number
  /** Why they did not upload the last time it was tried. */
  pendingReason?: string
}

export type GithubStatus =
  | { state: 'no-cli' | 'signed-out' }
  | { state: 'ready'; login: string; name: string; avatar: string }

export interface GithubRepo {
  /** owner/name */
  name: string
  private: boolean
  description: string
}

export interface RetroPlan {
  conversations: number
  projects: number
  calls: number
  /** Conversations that wait for another run. */
  left: number
}

export interface RetroCandidate {
  id: string
  project: string
  title: string
  body: string
  type: string
  tags: string[]
}

export interface RetroState {
  running: boolean
  done: number
  total: number
  notes: RetroCandidate[]
  error?: string
}

/** The name teammates and the team server see. */
export const sharedTitle = (s: Pick<Session, 'id' | 'title' | 'privateTitle' | 'hidden'>): string => (s.hidden ? `Hidden session ${s.id}` : s.privateTitle ? `Queued task ${s.id}` : s.title)

/** Every ticket a session works on, in order. */
export const ticketsOf = (s: Pick<Session, 'ticket' | 'moreTickets'>): NonNullable<Session['ticket']>[] => (s.ticket ? [s.ticket, ...(s.moreTickets ?? [])] : [])

export type NoticeKind = 'waiting' | 'done' | 'invite' | 'team' | 'lesson' | 'tool' | 'pr' | 'update'

/** One entry behind the bell. */
export interface Notice {
  id: string
  kind: NoticeKind
  title: string
  body: string
  command: AppCommand
  at: number
  read: boolean
}

export interface Recovery {
  archived: { id: string; repo: string; title: string; at: number; files: number }[]
  lost: { worktree: string; title: string; branch: string }[]
}

export interface ProfilesView {
  profiles: ProfileView[]
  backupTeams: { id: string; name: string; why?: string }[]
}

/** A profile from a server or a backup file, as shown before it is used. */
export interface ProfileCopy {
  id: string
  title: string
  commands: string[]
}

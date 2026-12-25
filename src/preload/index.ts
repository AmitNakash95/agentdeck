import { contextBridge, ipcRenderer } from 'electron'
import type { Api, AppCommand, Session, Settings, UpdateStatus } from '../shared/types'

const api: Api = {
  platform: process.platform,
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  agents: () => ipcRenderer.invoke('agents'),
  models: (agent) => ipcRenderer.invoke('agents:models', agent),
  insights: () => ipcRenderer.invoke('sessions:insights'),
  reviewCount: () => ipcRenderer.invoke('review:count'),
  setReviewBy: (teamId, who) => ipcRenderer.invoke('review:by', teamId, who),
  reviewList: () => ipcRenderer.invoke('review:list'),
  reviewDecide: (teamId, repo, id, action, text) => ipcRenderer.invoke('review:decide', teamId, repo, id, action, text),
  teams: () => ipcRenderer.invoke('team:list'),
  addTeam: (config) => ipcRenderer.invoke('team:add', config),
  joinTeam: (code, user) => ipcRenderer.invoke('team:join', code, user),
  leaveTeam: (id) => ipcRenderer.invoke('team:leave', id),
  teamInfo: (id) => ipcRenderer.invoke('team:info', id),
  members: (id) => ipcRenderer.invoke('team:members', id),
  repoRules: (id) => ipcRenderer.invoke('team:repos', id),
  addRepoRule: (id, pattern) => ipcRenderer.invoke('team:repos:add', id, pattern),
  removeRepoRule: (id, pattern) => ipcRenderer.invoke('team:repos:remove', id, pattern),
  inviteMember: (id, name) => ipcRenderer.invoke('team:invite', id, name),
  revokeMember: (id, memberId) => ipcRenderer.invoke('team:revoke', id, memberId),
  setMemberRole: (id, memberId, role) => ipcRenderer.invoke('team:role', id, memberId, role),
  mcpEndpoint: (id) => ipcRenderer.invoke('team:mcp', id),
  shareCode: (id) => ipcRenderer.invoke('team:shareCode', id),
  prerequisites: () => ipcRenderer.invoke('team:prereqs'),
  setupLocalServer: (teamName, user, lan) => ipcRenderer.invoke('team:setupLocal', teamName, user, lan),
  projectDir: () => ipcRenderer.invoke('app:projectDir'),
  teamPresence: () => ipcRenderer.invoke('team:presence'),
  teamForRepo: (repo) => ipcRenderer.invoke('team:forRepo', repo),
  ticketHolders: () => ipcRenderer.invoke('team:ticketHolders'),
  agentToken: (teamId) => ipcRenderer.invoke('team:agentToken', teamId),
  oldVersions: (teamId) => ipcRenderer.invoke('team:oldVersions', teamId),
  restoreVersion: (teamId, kind, id) => ipcRenderer.invoke('team:restoreVersion', teamId, kind, id),
  releaseTicket: (teamId, ticket) => ipcRenderer.invoke('team:releaseTicket', teamId, ticket),
  learnings: (id) => ipcRenderer.invoke('sessions:learnings', id),
  sendNews: (id) => ipcRenderer.invoke('sessions:sendNews', id),
  showInMain: (command) => ipcRenderer.send('main:show', command),
  popOutOverview: () => ipcRenderer.send('overview:popout'),
  overviewWindowOpen: () => ipcRenderer.invoke('overview:open'),
  onOverviewWindow: (cb) => {
    const l = (_e: unknown, open: boolean) => cb(open)
    ipcRenderer.on('overview:window', l)
    return () => void ipcRenderer.removeListener('overview:window', l)
  },
  queue: () => ipcRenderer.invoke('queue:get'),
  queueAdd: (tasks) => ipcRenderer.invoke('queue:add', tasks),
  projects: () => ipcRenderer.invoke('projects:list'),
  createProject: (name, teamId) => ipcRenderer.invoke('projects:create', name, teamId),
  publishProject: (path, target) => ipcRenderer.invoke('projects:publish', path, target),
  githubStatus: (fresh) => ipcRenderer.invoke('github:status', fresh),
  githubRepos: () => ipcRenderer.invoke('github:repos'),
  githubIssues: (scope) => ipcRenderer.invoke('github:issues', scope),
  githubSearchIssues: (query) => ipcRenderer.invoke('github:search-issues', query),
  retroPlan: () => ipcRenderer.invoke('retro:plan'),
  retroRun: (model) => ipcRenderer.invoke('retro:run', model),
  retroState: () => ipcRenderer.invoke('retro:state'),
  retroCancel: () => ipcRenderer.invoke('retro:cancel'),
  retroSave: (ids) => ipcRenderer.invoke('retro:save', ids),
  githubClone: (repo) => ipcRenderer.invoke('github:clone', repo),
  sharedQueues: () => ipcRenderer.invoke('queues:list'),
  sharedQueueSave: (teamId, draft, folder, consent) => ipcRenderer.invoke('queues:save', teamId, draft, folder, consent),
  sharedQueueRemove: (teamId, id) => ipcRenderer.invoke('queues:remove', teamId, id),
  sharedQueueApprove: (teamId, id, hash, folder, consent) => ipcRenderer.invoke('queues:approve', teamId, id, hash, folder, consent),
  sharedQueueDecline: (teamId, id) => ipcRenderer.invoke('queues:decline', teamId, id),
  sharedQueueSupervise: (teamId, id, config) => ipcRenderer.invoke('queues:supervise', teamId, id, config),
  sharedQueueSuggest: (tasks, people) => ipcRenderer.invoke('queues:suggest', tasks, people),
  queueApprove: (id) => ipcRenderer.invoke('queue:approve', id),
  queueRemove: (id) => ipcRenderer.invoke('queue:remove', id),
  queuePause: (paused) => ipcRenderer.invoke('queue:pause', paused),
  recheck: (id) => ipcRenderer.invoke('sessions:recheck', id),
  environment: () => ipcRenderer.invoke('environment'),
  reportError: (text) => ipcRenderer.send('error:report', text),
  openLogs: () => ipcRenderer.send('logs:open'),
  setRemoteControl: (id, on) => ipcRenderer.invoke('sessions:remoteControl', id, on),
  dismissNews: (id) => ipcRenderer.invoke('sessions:dismissNews', id),
  cancelNews: (id) => ipcRenderer.invoke('sessions:cancelNews', id),
  createSession: (input) => ipcRenderer.invoke('sessions:create', input),
  pickRepo: () => ipcRenderer.invoke('repo:pick'),
  listBranches: (repo) => ipcRenderer.invoke('repo:branches', repo),
  write: (id, data) => ipcRenderer.send('sessions:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('sessions:resize', id, cols, rows),
  restart: (id) => ipcRenderer.invoke('sessions:restart', id),
  backlog: (id) => ipcRenderer.invoke('sessions:backlog', id),
  diff: (id) => ipcRenderer.invoke('sessions:diff', id),
  commit: (id, message, files) => ipcRenderer.invoke('sessions:commit', id, message, files),
  archive: (id, deleteBranch) => ipcRenderer.invoke('sessions:archive', id, deleteBranch),
  recovery: () => ipcRenderer.invoke('recovery:list'),
  recoverSessions: () => ipcRenderer.invoke('recovery:sessions'),
  restoreArchived: (id) => ipcRenderer.invoke('recovery:restore', id),
  addLearning: (id, text) => ipcRenderer.invoke('sessions:learning', id, text),
  sessionMetrics: (id) => ipcRenderer.invoke('sessions:metrics', id),
  skills: () => ipcRenderer.invoke('skills:list'),
  contexts: () => ipcRenderer.invoke('context:list'),
  saveContext: (teamId, scope, set) => ipcRenderer.invoke('context:save', teamId, scope, set),
  removeContext: (teamId, id) => ipcRenderer.invoke('context:remove', teamId, id),
  decideContext: (teamId, id, approve) => ipcRenderer.invoke('context:decide', teamId, id, approve),
  previewContext: (teamId, repo) => ipcRenderer.invoke('context:preview', teamId, repo),
  activity: () => ipcRenderer.invoke('activity:list'),
  updateStatus: () => ipcRenderer.invoke('updates:status'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdate: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, s: UpdateStatus) => cb(s)
    ipcRenderer.on('updates:status', h)
    return () => ipcRenderer.off('updates:status', h)
  },
  teamTools: () => ipcRenderer.invoke('tools:team'),
  shareTool: (teamId, toolId) => ipcRenderer.invoke('tools:share', teamId, toolId),
  decideTool: (teamId, id, approve) => ipcRenderer.invoke('tools:decide', teamId, id, approve),
  retireTool: (teamId, id) => ipcRenderer.invoke('tools:retire', teamId, id),
  trustTool: (id, sha256, on) => ipcRenderer.invoke('tools:trust', id, sha256, on),
  importSkills: (file, picks) => ipcRenderer.invoke('skills:import', file, picks),
  shareSkill: (teamId, dir) => ipcRenderer.invoke('skills:share', teamId, dir),
  decideSkill: (teamId, id, approve) => ipcRenderer.invoke('skills:decide', teamId, id, approve),
  removeSkill: (teamId, id) => ipcRenderer.invoke('skills:remove', teamId, id),
  askArchive: (id) => ipcRenderer.invoke('sessions:askArchive', id),
  sessionMenu: (id) => ipcRenderer.send('sessions:menu', id),
  sessionShown: (id, split) => ipcRenderer.send('sessions:shown', id, split),
  searchSessions: (query) => ipcRenderer.invoke('sessions:search', query),
  openPr: (id) => ipcRenderer.invoke('sessions:pr', id),
  refreshBranch: (id) => ipcRenderer.invoke('sessions:branch', id),
  runNext: (id) => ipcRenderer.invoke('sessions:next', id),
  resolve: (id, resolved) => ipcRenderer.invoke('sessions:resolve', id, resolved),
  handoff: (id, force) => ipcRenderer.invoke('sessions:handoff', id, force === true),
  renameSession: (id, title) => ipcRenderer.invoke('sessions:rename', id, title),
  openInEditor: (id) => ipcRenderer.invoke('sessions:open', id),
  onData: (cb) => {
    const fn = (_e: unknown, id: string, data: string) => cb(id, data)
    ipcRenderer.on('session:data', fn)
    return () => ipcRenderer.removeListener('session:data', fn)
  },
  exportLessons: () => ipcRenderer.invoke('lessons:export'),
  openBackup: () => ipcRenderer.invoke('lessons:open'),
  reviewImport: (file, mapping) => ipcRenderer.invoke('lessons:review', file, mapping),
  applyImport: (file, mapping, choices) => ipcRenderer.invoke('lessons:apply', file, mapping, choices),
  backupStatus: () => ipcRenderer.invoke('backup:status'),
  backupNow: () => ipcRenderer.invoke('backup:now'),
  chooseBackupDir: () => ipcRenderer.invoke('backup:dir'),
  knowledgeStatus: () => ipcRenderer.invoke('knowledge:status'),
  chooseKnowledgeDir: () => ipcRenderer.invoke('knowledge:dir'),
  knowledgeSync: () => ipcRenderer.invoke('knowledge:sync'),
  knowledgeOpen: () => ipcRenderer.invoke('knowledge:open'),
  knowledgeSearch: (q) => ipcRenderer.invoke('knowledge:search', q),
  knowledgeReview: () => ipcRenderer.invoke('knowledge:review'),
  knowledgeResolve: (name, action) => ipcRenderer.invoke('knowledge:resolve', name, action),
  knowledgeOpenNote: (path) => ipcRenderer.invoke('knowledge:open-note', path),
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),
  diagnostics: () => ipcRenderer.invoke('diagnostics:text'),
  settings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  tools: () => ipcRenderer.invoke('tools:list'),
  reviewToolImport: (file) => ipcRenderer.invoke('tools:reviewImport', file),
  applyToolImport: (file, choices) => ipcRenderer.invoke('tools:applyImport', file, choices),
  scanTools: () => ipcRenderer.invoke('tools:scan'),
  acceptTool: (id, draft) => ipcRenderer.invoke('tools:accept', id, draft),
  dismissTool: (id) => ipcRenderer.invoke('tools:dismiss', id),
  removeTool: (id) => ipcRenderer.invoke('tools:remove', id),
  savers: () => ipcRenderer.invoke('savers:view'),
  setSaver: (repoKey, id, on) => ipcRenderer.invoke('savers:set', repoKey, id, on),
  setTeamSaver: (teamId, id, on) => ipcRenderer.invoke('savers:team', teamId, id, on),
  optOutSaver: (id, off) => ipcRenderer.invoke('savers:optout', id, off),
  saverSource: (id) => ipcRenderer.invoke('savers:source', id),
  linearStatus: () => ipcRenderer.invoke('linear:status'),
  linearConnect: (key) => ipcRenderer.invoke('linear:connect', key),
  linearDisconnect: () => ipcRenderer.invoke('linear:disconnect'),
  linearSearch: (query) => ipcRenderer.invoke('linear:search', query),
  linearList: (scope) => ipcRenderer.invoke('linear:list', scope),
  setupRemoteServer: (target, teamName, user) => ipcRenderer.invoke('team:setupRemote', target, teamName, user),
  onSetupProgress: (cb) => {
    const fn = (_e: unknown, line: string) => cb(line)
    ipcRenderer.on('setup:progress', fn)
    return () => ipcRenderer.removeListener('setup:progress', fn)
  },
  onSettings: (cb) => {
    const fn = (_e: unknown, s: Settings) => cb(s)
    ipcRenderer.on('settings', fn)
    return () => ipcRenderer.removeListener('settings', fn)
  },
  notices: () => ipcRenderer.invoke('notices:list'),
  noticeRead: (id) => ipcRenderer.invoke('notices:read', id),
  noticeDismiss: (id) => ipcRenderer.invoke('notices:dismiss', id),
  onNotices: (cb) => {
    const fn = (_e: unknown, items: Parameters<typeof cb>[0]) => cb(items)
    ipcRenderer.on('notices', fn)
    return () => ipcRenderer.removeListener('notices', fn)
  },
  onCommand: (cb) => {
    const fn = (_e: unknown, c: AppCommand) => cb(c)
    ipcRenderer.on('command', fn)
    return () => ipcRenderer.removeListener('command', fn)
  },
  onSessions: (cb) => {
    const fn = (_e: unknown, list: Session[]) => cb(list)
    ipcRenderer.on('sessions', fn)
    return () => ipcRenderer.removeListener('sessions', fn)
  }
}

contextBridge.exposeInMainWorld('api', api)

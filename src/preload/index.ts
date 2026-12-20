import { contextBridge, ipcRenderer } from 'electron'
import type { Api, Session } from '../shared/types'

const api: Api = {
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  agents: () => ipcRenderer.invoke('agents'),
  getTeamConfig: () => ipcRenderer.invoke('team:config'),
  setTeamConfig: (config) => ipcRenderer.invoke('team:setConfig', config),
  teamStatus: () => ipcRenderer.invoke('team:status'),
  joinTeam: (code, user) => ipcRenderer.invoke('team:join', code, user),
  teamInfo: () => ipcRenderer.invoke('team:info'),
  members: () => ipcRenderer.invoke('team:members'),
  inviteMember: (name) => ipcRenderer.invoke('team:invite', name),
  revokeMember: (id) => ipcRenderer.invoke('team:revoke', id),
  shareCode: () => ipcRenderer.invoke('team:shareCode'),
  prerequisites: () => ipcRenderer.invoke('team:prereqs'),
  setupLocalServer: (teamName, user) => ipcRenderer.invoke('team:setupLocal', teamName, user),
  projectDir: () => ipcRenderer.invoke('app:projectDir'),
  teamPresence: () => ipcRenderer.invoke('team:presence'),
  learnings: (id) => ipcRenderer.invoke('sessions:learnings', id),
  createSession: (input) => ipcRenderer.invoke('sessions:create', input),
  pickRepo: () => ipcRenderer.invoke('repo:pick'),
  listBranches: (repo) => ipcRenderer.invoke('repo:branches', repo),
  write: (id, data) => ipcRenderer.send('sessions:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('sessions:resize', id, cols, rows),
  restart: (id) => ipcRenderer.invoke('sessions:restart', id),
  backlog: (id) => ipcRenderer.invoke('sessions:backlog', id),
  diff: (id) => ipcRenderer.invoke('sessions:diff', id),
  commit: (id, message) => ipcRenderer.invoke('sessions:commit', id, message),
  archive: (id, deleteBranch) => ipcRenderer.invoke('sessions:archive', id, deleteBranch),
  addLearning: (id, text) => ipcRenderer.invoke('sessions:learning', id, text),
  openInEditor: (id) => ipcRenderer.invoke('sessions:open', id),
  onData: (cb) => {
    const fn = (_e: unknown, id: string, data: string) => cb(id, data)
    ipcRenderer.on('session:data', fn)
    return () => ipcRenderer.removeListener('session:data', fn)
  },
  onSessions: (cb) => {
    const fn = (_e: unknown, list: Session[]) => cb(list)
    ipcRenderer.on('sessions', fn)
    return () => ipcRenderer.removeListener('sessions', fn)
  }
}

contextBridge.exposeInMainWorld('api', api)

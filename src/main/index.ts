import { join } from 'node:path'
import { BrowserWindow, Notification, app, dialog, ipcMain, shell, nativeTheme } from 'electron'
import { agentAvailability } from './agents'
import { listBranches } from './git'
import { SessionManager } from './sessions'
import { HOME } from './store'
import { Teams } from './team/registry'
import { iconPath, kitDir } from './kit'
import { prerequisites, startLocalServer } from './team/setup'

// Call the app AgentDeck everywhere (menu, About, notifications, taskbar), not "Electron", and keep the data folder
// it has always used so nothing moves.
const userData = app.getPath('userData')
app.setName('AgentDeck')
app.setPath('userData', userData)
if (process.platform === 'win32') app.setAppUserModelId('dev.agentdeck.app')
app.setAboutPanelOptions({ applicationName: 'AgentDeck', copyright: 'MIT License', website: 'https://github.com/AmitNakash95/agentdeck' })

let win: BrowserWindow | null = null
const teams = new Teams(HOME)
const sessions = new SessionManager(teams)

function createWindow(): void {
  // AgentDeck is a dark app: keep native controls (scrollbars, menus, dialogs) dark even in light mode.
  nativeTheme.themeSource = 'dark'
  // The packaged app gets its icon from build/icon.png; in development, show it in the Dock too.
  if (!app.isPackaged && process.platform === 'darwin') app.dock?.setIcon(iconPath())
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 560,
    title: 'AgentDeck',
    // macOS: content under the traffic lights. Windows and Linux: the system's own title bar.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : { icon: iconPath(), autoHideMenuBar: true }),
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  win.on('closed', () => (win = null))
  // The UI never opens other windows or leaves its own page: links go to the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })

  // Dev aid: AGENTDECK_SCREENSHOT=/path.png captures the window after load and quits.
  const shotPath = process.env.AGENTDECK_SCREENSHOT
  if (shotPath) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (process.env.AGENTDECK_SCREENSHOT_JS) {
          await win!.webContents.executeJavaScript(process.env.AGENTDECK_SCREENSHOT_JS).catch(console.error)
          await new Promise((r) => setTimeout(r, 2500))
        }
        const img = await win!.webContents.capturePage()
        const { writeFileSync } = await import('node:fs')
        writeFileSync(shotPath, img.toPNG())
        app.quit()
      }, Number(process.env.AGENTDECK_SCREENSHOT_DELAY ?? 2500))
    })
  }
}

const send = (channel: string, ...args: unknown[]) => win?.webContents.send(channel, ...args)
sessions.on('data', (id: string, data: string) => send('session:data', id, data))
sessions.on('sessions', (list) => send('sessions', list))
sessions.on('attention', (s: { title: string }, why: 'waiting' | 'exited') => {
  if (win?.isFocused() || !Notification.isSupported()) return
  new Notification({
    title: s.title,
    body: why === 'waiting' ? 'Waiting for you' : 'Agent exited'
  }).show()
})

ipcMain.handle('sessions:list', () => sessions.list())
ipcMain.handle('agents', () => agentAvailability())
/** After any change to the set of teams: sync, and rebuild every session's LEARNINGS.md. */
async function teamsChanged() {
  sessions.reassignOrphans()
  await sessions.syncTeam()
  await sessions.refreshAllLearnings()
  return teams.view()
}
ipcMain.handle('sessions:insights', () => sessions.insights())
ipcMain.handle('team:list', () => teams.view())
ipcMain.handle('team:add', async (_e, config) => (await teams.add(config), teamsChanged()))
ipcMain.handle('team:join', async (_e, code: string, user: string) => (await teams.join(code, user), teamsChanged()))
ipcMain.handle('team:leave', (_e, id: string) => (teams.leave(id), teamsChanged()))
ipcMain.handle('team:info', (_e, id: string) => teams.get(id).info().catch(() => null))
ipcMain.handle('team:members', (_e, id: string) => teams.get(id).members())
ipcMain.handle('team:invite', (_e, id: string, name: string) => teams.get(id).invite(name))
ipcMain.handle('team:revoke', (_e, id: string, memberId: string) => teams.get(id).revoke(memberId))
ipcMain.handle('team:mcp', (_e, id: string) => teams.get(id).mcpEndpoint())
ipcMain.handle('team:shareCode', (_e, id: string) => teams.get(id).shareCode())
ipcMain.handle('team:prereqs', () => prerequisites())
ipcMain.handle('app:projectDir', () => kitDir())
ipcMain.handle('team:setupLocal', async (_e, teamName: string, user: string) => {
  const { url, token } = await startLocalServer(kitDir(), teamName)
  await teams.add({ backend: 'selfhosted', url, token, user, team: teamName })
  return teamsChanged()
})
ipcMain.handle('team:presence', () => sessions.teamPresence())
ipcMain.handle('sessions:learnings', (_e, id: string) => sessions.learnings(id))
ipcMain.handle('sessions:create', (_e, input) => sessions.create(input))
ipcMain.handle('sessions:restart', (_e, id: string) => sessions.restart(id))
ipcMain.handle('sessions:backlog', (_e, id: string) => sessions.backlog(id))
ipcMain.handle('sessions:diff', (_e, id: string) => sessions.diff(id))
ipcMain.handle('sessions:commit', (_e, id: string, message: string) => sessions.commit(id, message))
ipcMain.handle('sessions:archive', (_e, id: string, deleteBranch: boolean) => sessions.archive(id, deleteBranch))
ipcMain.handle('sessions:learning', (_e, id: string, text: string) => sessions.addLearning(id, text))
ipcMain.handle('sessions:open', (_e, id: string) => shell.openPath(sessions.worktreeOf(id)))
ipcMain.on('sessions:write', (_e, id: string, data: string) => sessions.write(id, data))
ipcMain.on('sessions:resize', (_e, id: string, cols: number, rows: number) => sessions.resize(id, cols, rows))
ipcMain.handle('repo:branches', (_e, repo: string) => listBranches(repo))
ipcMain.handle('repo:pick', async () => {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory'], title: 'Choose a git repository' })
  return res.canceled ? null : res.filePaths[0]
})

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow())
})
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())
app.on('before-quit', () => {
  // Withdraw this machine's sessions from the team view right away instead of waiting for them to go stale.
  for (const s of sessions.list()) s.status = 'exited'
  void teams.publish(sessions.list())
  sessions.dispose()
})

import { Menu, app, shell, type MenuItemConstructorOptions } from 'electron'
import type { AppCommand, Settings } from '../shared/types'
import { menuIcon } from './menu-icons'

const SIZES: Settings['textSize'][] = ['small', 'default', 'large', 'larger']

export interface MenuHooks {
  command(c: AppCommand): void
  textSize(next: (cur: Settings['textSize']) => Settings['textSize']): void
  /** The actions for the session on screen; null when none is. */
  sessionItems(): MenuItemConstructorOptions[] | null
  /** How many sessions there are, for moving between them. */
  sessionCount(): number
  checkForUpdates(): void
  openLogs(): void
  copyDiagnostics(): void
}

/**
 * The app menu. Replaces Electron's default so ⌘0 opens the Overview (not "actual size") and ⌘+ / ⌘− change the
 * Text size setting instead of a zoom level the settings don't know about. On Windows and Linux the bar is hidden
 * (Alt shows it) but the shortcuts work the same with Ctrl. Called again when the Session menu has to change.
 */
export function installMenu({ command, textSize, sessionItems, sessionCount, checkForUpdates, openLogs, copyDiagnostics }: MenuHooks): void {
  const mac = process.platform === 'darwin'
  const step = (by: number) => textSize((cur) => SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(cur) + by))])
  const settingsItem: MenuItemConstructorOptions = { label: 'Settings…', icon: menuIcon('gear'), accelerator: 'CmdOrCtrl+,', click: () => command({ type: 'settings' }) }
  const updatesItem: MenuItemConstructorOptions = { label: 'Check for Updates…', icon: menuIcon('refresh'), click: () => checkForUpdates() }
  const several = sessionCount() > 1
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              updatesItem,
              { type: 'separator' },
              settingsItem,
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' }
            ] as MenuItemConstructorOptions[]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Session…', icon: menuIcon('plus'), accelerator: 'CmdOrCtrl+N', click: () => command({ type: 'new-session' }) },
        { label: 'New Session from Ticket…', icon: menuIcon('ticket'), accelerator: 'CmdOrCtrl+Shift+N', click: () => command({ type: 'tickets' }) },
        { label: 'Add Tasks to the Queue…', icon: menuIcon('list'), accelerator: 'CmdOrCtrl+Shift+A', click: () => command({ type: 'add-tasks' }) },
        { type: 'separator' },
        { label: 'Your Teams…', icon: menuIcon('users'), click: () => command({ type: 'teams' }) },
        ...(mac ? [] : [settingsItem]),
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Sessions', icon: menuIcon('terminal'), accelerator: 'CmdOrCtrl+Shift+S', click: () => command({ type: 'sessions' }) },
        { label: 'Show or Hide Overview', icon: menuIcon('overview'), accelerator: 'CmdOrCtrl+0', click: () => command({ type: 'toggle-overview' }) },
        { label: 'Tools', icon: menuIcon('tools'), accelerator: 'CmdOrCtrl+Shift+T', click: () => command({ type: 'tools' }) },
        { type: 'separator' },
        { label: 'Search Sessions', icon: menuIcon('search'), accelerator: 'CmdOrCtrl+K', click: () => command({ type: 'search' }) },
        { label: 'Notifications', icon: menuIcon('bell'), accelerator: 'CmdOrCtrl+Shift+B', click: () => command({ type: 'notifications' }) },
        { type: 'separator' },
        { label: 'Larger Text', icon: menuIcon('textLarger'), accelerator: 'CmdOrCtrl+Plus', click: () => step(1) },
        { label: 'Larger Text', accelerator: 'CmdOrCtrl+=', click: () => step(1), visible: false, acceleratorWorksWhenHidden: true },
        { label: 'Smaller Text', icon: menuIcon('textSmaller'), accelerator: 'CmdOrCtrl+-', click: () => step(-1) },
        { label: 'Default Text Size', icon: menuIcon('textSize'), click: () => textSize(() => 'default') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    {
      label: 'Session',
      submenu: [
        ...(sessionItems() ?? [{ label: 'No Session on Screen', enabled: false }]),
        { type: 'separator' },
        { label: 'Next Session', accelerator: 'CmdOrCtrl+Shift+]', enabled: several, click: () => command({ type: 'step-session', by: 1 }) },
        { label: 'Previous Session', accelerator: 'CmdOrCtrl+Shift+[', enabled: several, click: () => command({ type: 'step-session', by: -1 }) }
      ]
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'AgentDeck on GitHub', icon: menuIcon('popout'), click: () => void shell.openExternal('https://github.com/AmitNakash95/agentdeck') },
        { type: 'separator' },
        ...(mac ? [] : [updatesItem]),
        { label: 'Copy Diagnostics', icon: menuIcon('copy'), click: () => copyDiagnostics() },
        { label: 'Open Log Folder', icon: menuIcon('folder'), click: () => openLogs() }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

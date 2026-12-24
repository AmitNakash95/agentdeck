import { Menu, app, shell, type MenuItemConstructorOptions } from 'electron'
import type { AppCommand, Settings } from '../shared/types'
import { menuIcon } from './menu-icons'

const SIZES: Settings['textSize'][] = ['small', 'default', 'large', 'larger']

/**
 * The app menu. Replaces Electron's default so ⌘0 opens the Overview (not "actual size") and ⌘+ / ⌘− change the
 * Text size setting instead of a zoom level the settings don't know about. On Windows and Linux the bar is hidden
 * (Alt shows it) but the shortcuts work the same with Ctrl.
 */
export function installMenu(command: (c: AppCommand) => void, textSize: (next: (cur: Settings['textSize']) => Settings['textSize']) => void): void {
  const mac = process.platform === 'darwin'
  const step = (by: number) => textSize((cur) => SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(cur) + by))])
  const settingsItem: MenuItemConstructorOptions = { label: 'Settings…', icon: menuIcon('gear'), accelerator: 'CmdOrCtrl+,', click: () => command({ type: 'settings' }) }
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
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
        ...(mac ? [] : [settingsItem]),
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Sessions', icon: menuIcon('terminal'), click: () => command({ type: 'sessions' }) },
        { label: 'Show or Hide Overview', icon: menuIcon('overview'), accelerator: 'CmdOrCtrl+0', click: () => command({ type: 'toggle-overview' }) },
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
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [{ label: 'AgentDeck on GitHub', icon: menuIcon('popout'), click: () => void shell.openExternal('https://github.com/AmitNakash95/agentdeck') }]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

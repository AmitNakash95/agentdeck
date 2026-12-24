import { Menu, Tray, app, nativeImage, type MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'
import { menuIcon } from './menu-icons'
import { AGENTS, needsYou, type AppCommand, type Session } from '../shared/types'

/** Where the tray images live: build/ in development, the app's resources when installed. */
const imageDir = () => (app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build'))

/**
 * The menu bar (macOS) or tray (Windows, Linux) icon: how many sessions wait for you, a click to any of them, and a
 * way back to the window. On macOS the count sits next to the glyph; elsewhere it is in the tooltip and menu.
 */
export class AppTray {
  private tray: Tray | null = null
  private last = ''

  constructor(
    private readonly show: () => void,
    private readonly command: (c: AppCommand) => void
  ) {}

  enable(): void {
    if (this.tray) return
    const mac = process.platform === 'darwin'
    // macOS: a template image, tinted by the system for light and dark menu bars. Elsewhere: the color icon.
    const image = nativeImage.createFromPath(join(imageDir(), mac ? 'trayTemplate.png' : 'tray.png'))
    if (mac) image.setTemplateImage(true)
    this.tray = new Tray(image)
    this.tray.setToolTip('AgentDeck')
    // Windows and Linux: a click on the icon brings the window back; the menu is on right-click.
    if (!mac) this.tray.on('click', () => this.show())
    this.last = ''
  }

  disable(): void {
    this.tray?.destroy()
    this.tray = null
  }

  get enabled(): boolean {
    return this.tray !== null
  }

  update(sessions: Session[]): void {
    if (!this.tray) return
    const waiting = sessions.filter(needsYou)
    const running = sessions.filter((s) => s.status === 'running')
    // Only rebuild when something visible changed (sessions emit often while agents print).
    const key = JSON.stringify([waiting.map((s) => [s.id, s.title]), running.length])
    if (key === this.last) return
    this.last = key

    const summary =
      waiting.length > 0
        ? `${waiting.length} need${waiting.length === 1 ? 's' : ''} you`
        : running.length > 0
          ? `${running.length} working, none waiting`
          : 'No sessions running'
    this.tray.setToolTip(`AgentDeck · ${summary}`)
    if (process.platform === 'darwin') this.tray.setTitle(waiting.length ? ` ${waiting.length}` : '', { fontType: 'monospacedDigit' })

    const items: MenuItemConstructorOptions[] = [{ label: summary, icon: menuIcon('bell'), enabled: false }]
    for (const s of waiting.slice(0, 12)) {
      items.push({ label: `${s.title}  ·  ${AGENTS[s.agent]?.label ?? s.agent}`, icon: menuIcon('clock'), click: () => this.command({ type: 'open-session', id: s.id }) })
    }
    items.push(
      { type: 'separator' },
      { label: 'New session…', icon: menuIcon('plus'), click: () => this.command({ type: 'new-session' }) },
      { label: 'Overview', icon: menuIcon('overview'), click: () => this.command({ type: 'overview' }) },
      { label: 'Show AgentDeck', icon: menuIcon('popout'), click: () => this.show() },
      { type: 'separator' },
      { label: 'Settings…', icon: menuIcon('gear'), click: () => this.command({ type: 'settings' }) },
      { label: 'Quit AgentDeck', icon: menuIcon('leave'), role: 'quit' }
    )
    this.tray.setContextMenu(Menu.buildFromTemplate(items))
  }
}

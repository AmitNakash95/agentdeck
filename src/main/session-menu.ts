import type { MenuItemConstructorOptions } from 'electron'
import { menuIcon } from './menu-icons'
import type { Session } from '../shared/types'

/**
 * A session's actions, in one order everywhere they appear: the sidebar's right-click menu, the header's More button and
 * the Session menu in the menu bar. Groups: look at it · about it · the agent · its branch · archive.
 */
export interface SessionMenuState {
  /** The agent's process is running. */
  live: boolean
  /** Shared with a team (so it can be hidden from teammates). */
  team: boolean
  /** Where it is on screen: `beside` is the right half of a split view, `shown` is the only or left one. */
  where: 'beside' | 'shown' | 'away'
  /** Your agents that can work on this session's project. */
  agents?: { id: string; title: string }[]
}

export interface SessionMenuActions {
  open(): void
  split(): void
  rename(): void
  resolve(resolved: boolean): void
  learning(): void
  callAgent(agentId: string): void
  /** The list of your agents, as its own menu (for the shortcut). */
  agentMenu(): void
  /** Between the terminal and the changes. */
  changes(): void
  manageAgents(): void
  remote(on: boolean): void
  hidden(on: boolean): void
  resume(): void
  restart(): void
  stop(): void
  handoff(): void
  next(): void
  pr(): void
  ticket(): void
  copyBranch(): void
  refresh(): void
  folder(): void
  archive(): void
}

/** Your agents, then the place to make them. Also the menu behind the session header's Agent button. */
export function agentItems(agents: { id: string; title: string }[], act: Pick<SessionMenuActions, 'callAgent' | 'manageAgents'>): MenuItemConstructorOptions[] {
  return [
    // An ampersand would be read as a keyboard mnemonic.
    ...agents.map((a) => ({ label: a.title.replace(/&/g, '&&'), click: () => act.callAgent(a.id) })),
    ...(agents.length ? [{ type: 'separator' as const }] : []),
    { label: agents.length ? 'Manage Agents…' : 'Create an Agent…', click: () => act.manageAgents() }
  ]
}

/**
 * `bar`: for the menu bar, where the session on screen is the subject (no Open) and the shortcuts work. In the right-click
 * menu the same shortcuts are only shown.
 */
export function sessionItems(s: Session, state: SessionMenuState, act: SessionMenuActions, bar = false): MenuItemConstructorOptions[] {
  const key = (accelerator: string): Partial<MenuItemConstructorOptions> => ({ accelerator, registerAccelerator: bar })
  const next = s.branchState?.next
  const groups: MenuItemConstructorOptions[][] = [
    [
      ...(bar ? [] : [{ label: 'Open', icon: menuIcon('terminal'), click: () => act.open() }]),
      state.where === 'beside'
        ? { label: 'Close Split View', icon: menuIcon('split'), ...key('CmdOrCtrl+Shift+\\'), click: () => act.split() }
        : {
            label: 'Open in Split View',
            icon: menuIcon('split'),
            ...key('CmdOrCtrl+Shift+\\'),
            enabled: state.where !== 'shown',
            toolTip: state.where === 'shown' ? 'It is already on screen: choose another session to put beside it' : 'Show it beside the session on screen',
            click: () => act.split()
          }
    ],
    [
      { label: 'Rename…', icon: menuIcon('pencil'), ...key('CmdOrCtrl+Shift+R'), click: () => act.rename() },
      { label: 'Show Changes or Terminal', icon: menuIcon('changes'), ...key('CmdOrCtrl+Shift+D'), click: () => act.changes() },
      s.resolved
        ? { label: 'Reopen', icon: menuIcon('restart'), click: () => act.resolve(false) }
        : { label: 'Mark Resolved', icon: menuIcon('check'), toolTip: 'Done with it: it moves to the end of its project', click: () => act.resolve(true) },
      ...(s.agent === 'shell'
        ? []
        : [
            { label: 'Call an Agent', icon: menuIcon('agent'), submenu: agentItems(state.agents ?? [], act) },
            // A submenu cannot take a shortcut, so the menu bar carries it on an item of its own.
            ...(bar ? [{ label: 'Call an Agent…', visible: false, acceleratorWorksWhenHidden: true, ...key('CmdOrCtrl+Shift+E'), click: () => act.agentMenu() }] : [])
          ]),
      { label: 'Save Learning…', icon: menuIcon('bulb'), ...key('CmdOrCtrl+Shift+L'), click: () => act.learning() },
      ...(s.agent === 'claude'
        ? [{ label: 'Remote Control', icon: menuIcon('phone'), type: 'checkbox' as const, checked: !!s.remoteControl, ...key('CmdOrCtrl+Shift+M'), click: () => act.remote(!s.remoteControl) }]
        : []),
      ...(state.team
        ? [{ label: 'Hidden from Teammates', icon: menuIcon('eyeOff'), type: 'checkbox' as const, checked: !!s.hidden, click: () => act.hidden(!s.hidden) }]
        : [])
    ],
    [
      ...(state.live
        ? [
            { label: 'Restart', icon: menuIcon('restart'), toolTip: 'Start the agent again and resume the conversation', ...key('CmdOrCtrl+Shift+Enter'), click: () => act.restart() },
            { label: 'Stop', icon: menuIcon('stop'), toolTip: 'Stop the agent; Resume continues it', ...key('CmdOrCtrl+.'), click: () => act.stop() }
          ]
        : [{ label: s.ran ? 'Resume' : 'Start', icon: menuIcon('play'), ...key('CmdOrCtrl+Shift+Enter'), click: () => act.resume() }]),
      ...(s.agent === 'shell' ? [] : [{ label: 'Hand Off to a Fresh Conversation…', icon: menuIcon('repeat'), ...key('CmdOrCtrl+Shift+H'), click: () => act.handoff() }])
    ],
    [
      // Opening and viewing the pull request have their own item below.
      ...(next && next.kind !== 'open-pr' && next.kind !== 'closed'
        ? [{ label: next.label, icon: menuIcon(next.kind === 'push' ? 'upload' : next.kind === 'merged' ? 'check' : 'pr'), toolTip: next.hint, click: () => act.next() }]
        : []),
      { label: s.pr ? 'View Pull Request' : 'Open Pull Request', icon: menuIcon('pr'), ...key('CmdOrCtrl+Shift+P'), click: () => act.pr() },
      ...(s.ticket?.url
        ? [{ label: `Open ${s.ticket.identifier} ${s.ticket.url.startsWith('https://github.com/') ? 'on GitHub' : 'in Linear'}`, icon: menuIcon('ticket'), click: () => act.ticket() }]
        : []),
      { label: 'Copy Branch Name', icon: menuIcon('copy'), click: () => act.copyBranch() },
      { label: 'Refresh Branch and Pull Request', icon: menuIcon('refresh'), click: () => act.refresh() },
      { label: 'Open Folder', icon: menuIcon('folder'), ...key('CmdOrCtrl+Shift+O'), click: () => act.folder() }
    ],
    [{ label: 'Archive…', icon: menuIcon('archive'), ...key('CmdOrCtrl+Shift+Backspace'), click: () => act.archive() }]
  ]
  return groups.filter((g) => g.length).flatMap((g, i) => (i ? [{ type: 'separator' as const }, ...g] : g))
}

/** What the Session menu depends on: it is rebuilt only when this changes (sessions emit often while agents print). */
export const sessionMenuKey = (s: Session | undefined, state: SessionMenuState | null, count: number): string =>
  JSON.stringify([count, s && state && [s.id, s.agent, s.resolved, s.remoteControl, s.hidden, s.ran, s.pr, s.ticket?.url, s.branchState?.next, state]])

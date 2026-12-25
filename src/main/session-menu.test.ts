import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import type { Session } from '../shared/types'

vi.mock('./menu-icons', () => ({ menuIcon: (n: string) => n }))
const { sessionItems, sessionMenuKey } = await import('./session-menu')

const session = (patch: Partial<Session> = {}) => ({ id: 's1', title: 'Fix login', agent: 'claude', ...patch }) as Session
const names = ['open', 'split', 'rename', 'resolve', 'learning', 'remote', 'hidden', 'resume', 'restart', 'stop', 'handoff', 'next', 'pr', 'ticket', 'copyBranch', 'refresh', 'folder', 'archive', 'callAgent', 'manageAgents'] as const
const actions = () => Object.fromEntries(names.map((n) => [n, vi.fn<(...args: unknown[]) => void>()])) as Record<(typeof names)[number], ReturnType<typeof vi.fn<(...args: unknown[]) => void>>>
const text = (items: MenuItemConstructorOptions[]) => items.map((i) => (i.type === 'separator' ? '—' : i.label))
const press = (items: MenuItemConstructorOptions[]) => items.forEach((i) => (i.click as (() => void) | undefined)?.())

describe('a session’s menu', () => {
  it('groups a running team session: look, about, agent, branch, archive; every item does its thing', () => {
    const act = actions()
    const s = session({
      remoteControl: true,
      pr: 'https://github.com/a/b/pull/1',
      ticket: { identifier: 'ENG-1', title: 't', url: 'https://linear.app/x/ENG-1' },
      branchState: { next: { kind: 'push', label: 'Push 1 commit', hint: 'h' } }
    } as Partial<Session>)
    const items = sessionItems(s, { live: true, team: true, where: 'away' }, act)
    expect(text(items)).toEqual([
      'Open', 'Open in Split View', '—',
      'Rename…', 'Mark Resolved', 'Call an Agent', 'Save Learning…', 'Remote Control', 'Hidden from Teammates', '—',
      'Restart', 'Stop', 'Hand Off to a Fresh Conversation…', '—',
      'Push 1 commit', 'View Pull Request', 'Open ENG-1 in Linear', 'Copy Branch Name', 'Refresh Branch and Pull Request', 'Open Folder', '—',
      'Archive…'
    ])
    press(items)
    for (const n of names) if (!['resume', 'callAgent', 'manageAgents'].includes(n)) expect(act[n], n).toHaveBeenCalledTimes(1)
    expect(act.resolve).toHaveBeenCalledWith(true)
    expect(act.remote).toHaveBeenCalledWith(false)
    expect(act.hidden).toHaveBeenCalledWith(true)
    // Shortcuts are shown here but only the menu bar answers to them.
    expect(items.filter((i) => i.accelerator).map((i) => i.registerAccelerator)).toEqual([false, false, false, false])
  })

  it('offers what fits a stopped shell session in the menu bar, and will not split a session with itself', () => {
    const act = actions()
    const s = session({ agent: 'shell', resolved: true, ran: true, ticket: { identifier: '#3', title: 't', url: 'https://github.com/a/b/issues/3' } } as Partial<Session>)
    const items = sessionItems(s, { live: false, team: false, where: 'shown' }, act, true)
    expect(text(items)).toEqual(['Open in Split View', '—', 'Rename…', 'Reopen', 'Save Learning…', '—', 'Resume', '—', 'Open Pull Request', 'Open #3 on GitHub', 'Copy Branch Name', 'Refresh Branch and Pull Request', 'Open Folder', '—', 'Archive…'])
    expect(items[0].enabled).toBe(false)
    expect(items[0].toolTip).toContain('already on screen')
    expect(items.filter((i) => i.accelerator).every((i) => i.registerAccelerator)).toBe(true)
    press(items.filter((i) => i.label === 'Reopen' || i.label === 'Resume'))
    expect(act.resolve).toHaveBeenCalledWith(false)
    expect(act.resume).toHaveBeenCalled()
  })

  it('closes the split from the session beside, and says Start before the first run', () => {
    const act = actions()
    const s = session({ branchState: { next: { kind: 'merged', label: 'Archive', hint: 'h' } } } as Partial<Session>)
    const items = sessionItems(s, { live: false, team: false, where: 'beside' }, act)
    expect(text(items)).toContain('Close Split View')
    expect(text(items)).toContain('Start')
    press(items.filter((i) => i.label === 'Close Split View'))
    expect(act.split).toHaveBeenCalled()
  })

  it('lists your agents under Call an Agent, then where to manage them', () => {
    const act = actions()
    const sub = (agents?: { id: string; title: string }[]) => sessionItems(session(), { live: true, team: false, where: 'away', agents }, act).find((i) => i.label === 'Call an Agent')!.submenu as MenuItemConstructorOptions[]
    expect(text(sub())).toEqual(['Create an Agent…'])
    const items = sub([{ id: 'a1', title: 'Q & A' }])
    expect(text(items)).toEqual(['Q && A', '—', 'Manage Agents…'])
    press(items)
    expect(act.callAgent).toHaveBeenCalledWith('a1')
    expect(act.manageAgents).toHaveBeenCalled()
  })

  it('changes its key only when something the menu shows changes', () => {
    const state = { live: true, team: false, where: 'shown' as const }
    expect(sessionMenuKey(session(), state, 1)).toBe(sessionMenuKey(session({ title: 'Other' }), state, 1))
    expect(sessionMenuKey(session(), state, 1)).not.toBe(sessionMenuKey(session({ resolved: true }), state, 1))
    expect(sessionMenuKey(undefined, null, 0)).not.toBe(sessionMenuKey(undefined, null, 2))
  })
})

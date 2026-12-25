import { useDialog } from './dialog'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Notice, NoticeKind } from '../../shared/types'
import { Icon, type IconName } from './Icon'

const LOOK: Record<NoticeKind, [IconName, string]> = {
  waiting: ['alert', 'Open'],
  done: ['check', 'Review'],
  invite: ['invite', 'See the plan'],
  team: ['users', 'Open'],
  lesson: ['bulb', 'Review'],
  tool: ['tools', 'See it'],
  pr: ['commit', 'Open'],
  update: ['restart', 'Open']
}

const ago = (at: number) => {
  const min = Math.floor((Date.now() - at) / 60_000)
  return min < 1 ? 'now' : min < 60 ? `${min}m` : min < 1440 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / 1440)}d`
}

/** The bell: what happened while you were not looking, with one button to deal with each. */
export function Notifications({ onOpen }: { onOpen: (n: Notice) => void }) {
  const [items, setItems] = useState<Notice[]>([])
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void window.api.notices()?.then(setItems, () => undefined)
    return window.api.onNotices(setItems)
  }, [])
  const panel = useDialog(() => setOpen(false))
  // The menu bar's Notifications item (and its shortcut).
  useEffect(() => {
    const toggle = () => setOpen((o) => !o)
    window.addEventListener('agentdeck:notifications', toggle)
    return () => window.removeEventListener('agentdeck:notifications', toggle)
  }, [])

  const unread = items.filter((n) => !n.read).length
  // The ones waiting on you stand out from the ones that only tell you something.
  const urgent = items.some((n) => !n.read && (n.kind === 'waiting' || n.kind === 'invite'))
  const label = unread ? `Notifications, ${unread} new` : 'Notifications'
  const act = (n: Notice) => {
    void window.api.noticeRead(n.id)
    setOpen(false)
    onOpen(n)
  }

  return (
    <>
      <button ref={root} type="button" className={`icon-button bell ${urgent ? 'urgent' : ''}`} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bell" size={16} />
        {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open &&
        createPortal(
          <div className="bell-back" onClick={() => setOpen(false)}>
            <div ref={panel} className="bell-panel" role="dialog" aria-label="Notifications" onClick={(e) => e.stopPropagation()}>
              <div className="bell-head">
                <h2>Notifications</h2>
                {unread > 0 && <button type="button" className="link" onClick={() => void window.api.noticeRead()}>Mark all read</button>}
                {items.length > 0 && <button type="button" className="link" onClick={() => void window.api.noticeDismiss()}>Clear all</button>}
              </div>
              {!items.length && <p className="bell-empty">Nothing needs you right now.</p>}
              <ul>
                {items.map((n) => (
                  <li key={n.id} className={`${n.read ? '' : 'new'} ${n.kind}`}>
                    <span className="bell-icon"><Icon name={LOOK[n.kind][0]} size={16} /></span>
                    <div>
                      <strong>{n.title}</strong>
                      <span className="muted small">{n.body} · {ago(n.at)}</span>
                    </div>
                    <button type="button" onClick={() => act(n)}>{LOOK[n.kind][1]}</button>
                    <button type="button" className="ghost" aria-label={`Dismiss ${n.title}`} onClick={() => void window.api.noticeDismiss(n.id)}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          </div>,
          document.body
        )}
    </>
  )
}

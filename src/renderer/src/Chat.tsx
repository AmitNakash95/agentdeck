import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatItem, Session } from '../../shared/types'
import { Markdown } from './Markdown'

/** What you typed and did not send yet, kept while you look elsewhere. */
const drafts = new Map<string, string>()

/** The session as a conversation. The agent still runs in the terminal: this reads its transcript and types into it. */
export function Chat({ session, onTerminal, onResume }: { session: Session; onTerminal: () => void; onResume: () => void }) {
  const [items, setItems] = useState<ChatItem[] | null>()
  const [draft, setDraft] = useState(drafts.get(session.id) ?? '')
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  // Follow new messages, unless you scrolled up to read.
  const following = useRef(true)
  useEffect(() => {
    let live = true
    const load = () => void window.api.chat(session.id).then((next) => live && setItems((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next)), () => {})
    load()
    const t = setInterval(load, 2000)
    return () => ((live = false), clearInterval(t))
  }, [session.id])
  useLayoutEffect(() => {
    if (following.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [items])

  const stopped = session.status === 'exited'
  // A permission prompt or a menu: typed text would answer it blindly.
  const asking = session.status === 'waiting' && session.attention === 'input'
  const type = (text: string) => (drafts.set(session.id, text), setDraft(text))
  const send = () => {
    // No control characters: they would be keystrokes, or would end the paste early.
    const text = draft.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()
    if (!text || stopped || asking || sending) return
    setSending(true)
    // Pasted as one block, so its line breaks do not send it in pieces; Enter follows once the agent has taken it.
    window.api.write(session.id, `\x1b[200~${text}\x1b[201~`)
    setTimeout(() => (window.api.write(session.id, '\r'), setSending(false)), 250)
    following.current = true
    type('')
  }

  return (
    <div className="chat">
      <div className="chat-list" ref={list} role="log" aria-label="Conversation" onScroll={(e) => (following.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 40)}>
        {items === null && <p className="empty-note">This agent has no chat view. Use the terminal.</p>}
        {items?.length === 0 && <p className="empty-note">Nothing yet. Send a message, or open the terminal to see the agent start.</p>}
        {items?.map((m, i) =>
          m.kind === 'tool' ? (
            <p key={i} className={`chat-tool ${m.failed ? 'warn' : ''}`} title={m.text}>{m.text}{m.failed && ' · failed'}</p>
          ) : (
            <div key={i} className={`chat-message ${m.kind}`} dir="auto">
              {m.kind === 'agent' ? <Markdown text={m.text} /> : m.text}
            </div>
          )
        )}
      </div>
      {asking && (
        <div className="chat-banner" role="status">
          <span>The agent is asking you something.</span>
          <button type="button" onClick={onTerminal}>Answer in the terminal</button>
        </div>
      )}
      {stopped ? (
        <div className="chat-banner">
          <span>This session is stopped.</span>
          <button type="button" className="primary" onClick={onResume}>Resume</button>
        </div>
      ) : (
        <form className="chat-input" onSubmit={(e) => (e.preventDefault(), send())}>
          <textarea
            aria-label="Message the agent"
            placeholder="Message the agent…"
            rows={2}
            dir="auto"
            value={draft}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), send())
            }}
          />
          <button type="submit" className="primary" disabled={!draft.trim() || asking || sending}>Send</button>
        </form>
      )}
    </div>
  )
}

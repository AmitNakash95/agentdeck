import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatItem, ChatLive, Session } from '../../shared/types'
import { Markdown } from './Markdown'

/** What you typed and did not send yet, kept while you look elsewhere. */
const drafts = new Map<string, string>()

type Ask = NonNullable<ChatLive['ask']>

/** A tool waiting for your permission, or the agent's question with its choices. */
function Question({ session, ask }: { session: string; ask: Ask }) {
  const [picked, setPicked] = useState<Record<string, string>>({})
  const answer = (allow: boolean, answers?: Record<string, string>) => window.api.chatAnswer(session, ask.id, allow, answers)
  if (ask.questions)
    return (
      <div className="chat-ask" role="group" aria-label="The agent asks">
        {ask.questions.map((q) => (
          <div key={q.question}>
            <p>{q.question}</p>
            <div className="row">
              {q.options.map((o) => (
                <button
                  key={o}
                  type="button"
                  aria-pressed={picked[q.question] === o}
                  className={picked[q.question] === o ? 'primary' : ''}
                  onClick={() => {
                    const next = { ...picked, [q.question]: o }
                    setPicked(next)
                    if (Object.keys(next).length === ask.questions!.length) answer(true, next)
                  }}
                >
                  {o}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    )
  return (
    <div className="chat-ask" role="group" aria-label="Permission needed">
      <strong>Allow this?</strong>
      <pre>{ask.title + '\n\n' + ask.detail}</pre>
      <div className="row">
        <button type="button" className="primary" onClick={() => answer(true)}>Allow</button>
        <button type="button" onClick={() => answer(false)}>Deny</button>
      </div>
    </div>
  )
}

/** The session as a conversation: the agent runs for this view, and its transcript holds what was said. */
export function Chat({ session, onResume }: { session: Session; onResume: () => void }) {
  const [chat, setChat] = useState<{ items: ChatItem[]; live?: ChatLive } | null>()
  const [draft, setDraft] = useState(drafts.get(session.id) ?? '')
  const list = useRef<HTMLDivElement>(null)
  // Follow new messages, unless you scrolled up to read.
  const following = useRef(true)
  useEffect(() => {
    let live = true
    const load = () => void window.api.chat(session.id).then((next) => live && setChat((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next)), () => {})
    load()
    // Often enough that a reply appears as it is written.
    const t = setInterval(load, 300)
    return () => ((live = false), clearInterval(t))
  }, [session.id])
  useLayoutEffect(() => {
    if (following.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [chat])

  const items = chat?.items
  const now = chat?.live
  const stopped = session.status === 'exited'
  const type = (text: string) => (drafts.set(session.id, text), setDraft(text))
  const send = () => {
    const text = draft.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()
    if (!text || stopped || now?.busy) return
    window.api.write(session.id, text)
    window.api.write(session.id, '\r')
    following.current = true
    type('')
  }

  return (
    <div className="chat">
      <div className="chat-list" ref={list} role="log" aria-label="Conversation" onScroll={(e) => (following.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 40)}>
        {chat === null && <p className="empty-note">This agent has no chat view. Use the terminal.</p>}
        {items?.length === 0 && !now?.busy && <p className="empty-note">Nothing yet. Send a message to start.</p>}
        {items?.map((m, i) =>
          m.kind === 'tool' ? (
            <p key={i} className={`chat-tool ${m.failed ? 'warn' : ''}`} title={m.text}>{m.text}{m.failed && ' · failed'}</p>
          ) : (
            <div key={i} className={`chat-message ${m.kind}`} dir="auto">
              {m.kind === 'agent' ? <Markdown text={m.text} /> : m.text}
            </div>
          )
        )}
        {now?.text && <div className="chat-message agent" dir="auto"><Markdown text={now.text} /></div>}
        {now?.busy && !now.text && !now.ask && <p className="chat-tool" role="status">Working…</p>}
      </div>
      {now?.ask && <Question key={now.ask.id} session={session.id} ask={now.ask} />}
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
          {now?.busy ? (
            <button type="button" onClick={() => window.api.chatStop(session.id)}>Stop</button>
          ) : (
            <button type="submit" className="primary" disabled={!draft.trim()}>Send</button>
          )}
        </form>
      )}
    </div>
  )
}

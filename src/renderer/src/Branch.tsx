import { useState } from 'react'
import type { PrInfo, Session } from '../../shared/types'
import { Icon, type IconName } from './Icon'

const STATE: Record<PrInfo['state'], string> = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' }
const CHECKS: Record<PrInfo['checks'], string> = { pass: 'checks passed', fail: 'checks failed', pending: 'checks running', none: '' }

/** The session's pull request in the header: number, state, checks, review. */
export function PrChip({ session }: { session: Session }) {
  const pr = session.branchState?.pr
  if (!pr) {
    const up = session.branchState?.upstream
    return up === null && session.branchState ? <span className="pr-chip muted" title="Not pushed to origin yet">local</span> : null
  }
  const review = pr.review === 'approved' ? 'approved' : pr.review === 'changes' ? 'changes requested' : ''
  const detail = [STATE[pr.state], CHECKS[pr.checks], review, pr.conflicts ? 'conflicts' : ''].filter(Boolean).join(' · ')
  return (
    <a className={`pr-chip ${pr.state} checks-${pr.checks}`} href={pr.url} target="_blank" rel="noreferrer" title={`${pr.title}\n${detail}`}>
      <Icon name="upload" size={11} />#{pr.number}
      <span className="pr-state">{STATE[pr.state]}</span>
      {pr.checks !== 'none' && <span className={`pr-dot ${pr.checks}`} aria-label={CHECKS[pr.checks]} />}
    </a>
  )
}

const NEXT_ICON: Record<string, IconName> = {
  push: 'upload',
  'open-pr': 'upload',
  checks: 'wrench',
  conflicts: 'repeat',
  review: 'pencil',
  merged: 'archive',
  closed: 'link'
}

/** The one step the branch's state calls for, with its button. Nothing when there is nothing to do. */
export function NextStep({ session, onError }: { session: Session; onError: (e: string) => void }) {
  const [busy, setBusy] = useState(false)
  const next = session.branchState?.next
  if (!next || next.kind === 'open-pr') return null // the Changes tab offers that one
  return (
    <div className={`next-step ${next.kind}`} role="status">
      <Icon name={NEXT_ICON[next.kind] ?? 'bolt'} size={14} />
      <span className="next-hint">
        {next.hint}
        {next.prompt && <span className="muted"> The agent can do it.</span>}
      </span>
      <button
        className={next.kind === 'merged' ? '' : 'primary'}
        disabled={busy}
        title={next.prompt}
        onClick={() => {
          setBusy(true)
          window.api
            .runNext(session.id)
            .catch((e: Error) => onError(e.message))
            .finally(() => setBusy(false))
        }}
      >
        {busy ? 'Working…' : next.prompt ? `Ask the agent: ${next.label.toLowerCase()}` : next.label}
      </button>
    </div>
  )
}

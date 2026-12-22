import type { Session } from '../../shared/types'

/** Above the terminal: other sessions on the same files, and how the repository's check went. */
export function WorkNotices({ session }: { session: Session }) {
  const { check, overlaps } = session
  return (
    <>
      {overlaps?.map((o) => (
        <div key={o.sessionId} className="work-notice warn-notice" title={o.files.join('\n')}>
          “{o.title}” also changed {o.files[0]}
          {o.files.length > 1 && ` and ${o.files.length - 1} more`}
        </div>
      ))}
      {check && (
        <div className={`work-notice ${check.state === 'passed' ? 'ok-notice' : check.state === 'running' ? '' : 'warn-notice'}`} role="status">
          {check.state === 'running' && 'Running the check…'}
          {check.state === 'passed' && 'Check passed'}
          {check.state === 'failed' && `Check failed (attempt ${check.attempts}); the agent was told. Output: .agentdeck-check.log`}
          {check.state === 'gave-up' && (
            <>
              Check still fails after {check.attempts} attempts. Output: .agentdeck-check.log{' '}
              <button onClick={() => void window.api.recheck(session.id)}>Try again</button>
            </>
          )}
        </div>
      )}
    </>
  )
}

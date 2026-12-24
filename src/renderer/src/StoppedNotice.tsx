import type { Session } from '../../shared/types'
import { Icon } from './Icon'

/** Over the terminal of a session whose agent is not running: nobody should take a quiet screen for a working one. */
export function StoppedNotice({ session, onResume }: { session: Pick<Session, 'status' | 'exitCode'>; onResume: () => void }) {
  if (session.status !== 'exited') return null
  const finished = session.exitCode === 0
  return (
    <div className={`stopped-notice ${finished ? 'finished' : ''}`} role="status">
      <div className="stopped-card">
        <span className="stopped-mark"><Icon name={finished ? 'check' : 'pause'} size={30} /></span>
        <h2>{finished ? 'Agent finished' : 'Session stopped'}</h2>
        <p>Nothing is running here. Your work and the conversation are kept.</p>
        <button type="button" className="primary" onClick={onResume}><Icon name="play" size={14} /> Resume</button>
      </div>
    </div>
  )
}

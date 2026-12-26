import { useDialog } from './dialog'
import { Icon, type IconName } from './Icon'
import { useEffect, useState } from 'react'
import { teamSetupPrompt } from './prompts'
import { ConfirmDialog } from './Confirm'
import type { Member, Prerequisites, TeamConfig, TeamInfo, OldVersion, TeamSummary, TeamsView } from '../../shared/types'

type Where = 'local' | 'remote' | 'gcp' | 'aws' | 'railway' | 'cloud'
type Screen = { name: 'home' } | { name: 'add' } | { name: 'team'; id: string } | { name: 'join' } | { name: 'create'; where?: Where } | { name: 'manual' }

const cleanError = (e: unknown) =>
  (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Your teams: see each one, add more (join with an invite code or create one), invite and remove people. */
export function TeamDialog({ onClose, initial }: { onClose: () => void; initial?: Screen }) {
  const [view, setView] = useState<TeamsView | null>(null)
  const [screen, setScreen] = useState<Screen>(initial ?? { name: 'home' })
  const reload = () => void window.api.teams().then(setView)
  useEffect(reload, [])
  // Escape goes back a screen first, then closes.
  const dialog = useDialog(() => (screen.name === 'home' ? onClose() : setScreen(screen.name === 'team' || screen.name === 'add' ? { name: 'home' } : { name: 'add' })))
  if (!view) return null
  const done = () => {
    reload()
    setScreen({ name: 'home' })
  }
  const team = screen.name === 'team' ? view.teams.find((t) => t.id === screen.id) : undefined
  const back: Screen | null =
    screen.name === 'home' ? null : screen.name === 'team' || screen.name === 'add' ? { name: 'home' } : { name: 'add' }

  return (
    <div className="modal-bg" onClick={onClose}>
      <div ref={dialog} className="modal wide" role="dialog" aria-modal="true" aria-label="Teams" onClick={(e) => e.stopPropagation()}>
        {back && <button className="link back" onClick={() => setScreen(back)}>← Back</button>}
        {screen.name === 'home' && <TeamList view={view} onPick={setScreen} />}
        {screen.name === 'add' && <Start onPick={setScreen} />}
        {screen.name === 'team' && team && <Connected team={team} onLeave={done} />}
        {screen.name === 'join' && <Join user={view.user} onJoined={done} />}
        {screen.name === 'create' && <Create user={view.user} where={screen.where} onPick={(w) => setScreen({ name: 'create', where: w })} onDone={done} />}
        {screen.name === 'manual' && <Manual config={{ backend: 'selfhosted', user: view.user }} onSaved={done} />}
        <div className="row end">
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

function TeamList({ view, onPick }: { view: TeamsView; onPick: (s: Screen) => void }) {
  return (
    <>
      <h2>Your teams</h2>
      <p className="muted">Each session belongs to one team. Its lessons and live status are shared only with that team.</p>
      <div className="team-list">
        {view.teams.map((t) => (
          <button key={t.id} className="team-row" onClick={() => onPick({ name: 'team', id: t.id })} disabled={t.id === 'personal'}>
            <span className={`dot ${t.ok ? 'running static' : 'waiting'}`} />
            <span className="team-row-name">
              <strong>{t.name}</strong>
              <span className="muted">
                {t.id === 'personal' ? 'Only on this computer' : `${KIND_LABEL[t.backend]} · you are ${t.user}`}
                {!t.ok && ` · offline: ${t.error}`}
                {!!t.pending && ` · ${t.pending} waiting to upload${t.pendingReason ? ` (${t.pendingReason})` : ''}`}
              </span>
            </span>
            {t.id !== 'personal' && <span className="chev">›</span>}
          </button>
        ))}
      </div>
      <button className="primary add-team" onClick={() => onPick({ name: 'add' })}>+ Add a team</button>
    </>
  )
}

function Start({ onPick }: { onPick: (s: Screen) => void }) {
  return (
    <>
      <h2>Add a team</h2>
      <p className="muted">
        Share what agents learn and see who is working on what. You can be in as many teams as you like. Your code
        never leaves your computer and git.
      </p>
      <div className="cards">
        <button className="card" onClick={() => onPick({ name: 'join' })}>
          <Icon name="link" size={20} className="card-icon" />
          <strong>Join a team</strong>
          <span className="muted">Someone sent you an invite code</span>
        </button>
        <button className="card" onClick={() => onPick({ name: 'create' })}>
          <Icon name="plus" size={20} className="card-icon" />
          <strong>Create a team</strong>
          <span className="muted">Set up a server for your team, then invite people</span>
        </button>
      </div>
      <button className="link" onClick={() => onPick({ name: 'manual' })}>Connect with a URL and token instead</button>
    </>
  )
}

function Join({ user, onJoined }: { user: string; onJoined: () => void }) {
  const [code, setCode] = useState('')
  const [name, setName] = useState(user)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const join = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.joinTeam(code, name)
      onJoined()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void join())}>
      <h2>Join a team</h2>
      <label>Invite code</label>
      <textarea autoFocus rows={3} value={code} onChange={(e) => setCode(e.target.value)} placeholder="adk1_…" />
      <label>Your name, as teammates will see it</label>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button className="primary" disabled={busy || !code.trim() || !name.trim()}>{busy ? 'Joining…' : 'Join'}</button>
      </div>
    </form>
  )
}

const WHERE_ICON: Record<Where, IconName> = { local: 'laptop', remote: 'server', gcp: 'cloud', aws: 'cloud', railway: 'train', cloud: 'database' }

const WHERE: Record<Where, { title: string; blurb: string }> = {
  local: { title: 'This computer', blurb: 'One click with Docker. Teammates on the same network can join if you allow it. Best for trying it out.' },
  remote: { title: 'Your remote computer', blurb: 'A Mac or Linux machine you reach over SSH, with Docker. Everything is stored there; AgentDeck connects through an encrypted tunnel.' },
  gcp: { title: 'Google Cloud', blurb: 'Cloud Run + Cloud SQL in your project. HTTPS, reachable from anywhere. A few dollars a month.' },
  aws: { title: 'AWS', blurb: 'ECS + RDS behind CloudFront in your account. HTTPS, reachable from anywhere. Around $30 a month.' },
  railway: { title: 'Railway', blurb: 'Server + Postgres in a Railway project, HTTPS. Fastest cloud setup; usage-based, about $5 a month.' },
  cloud: { title: 'Supabase', blurb: 'Free tier. No servers to run; everyone shares one project key.' }
}

function Create({ user, where, onPick, onDone }: { user: string; where?: Where; onPick: (w: Where) => void; onDone: () => void }) {
  const [pre, setPre] = useState<Prerequisites | null>(null)
  const [dir, setDir] = useState('')
  useEffect(() => {
    void window.api.prerequisites().then(setPre)
    void window.api.projectDir().then(setDir)
  }, [])
  if (!where) {
    return (
      <>
        <h2>Create a team</h2>
        <p className="muted">Where should the team's shared data live? You can move later.</p>
        <div className="cards four">
          {(Object.keys(WHERE) as Where[]).map((w) => (
            <button key={w} className="card" onClick={() => onPick(w)}>
              <Icon name={WHERE_ICON[w]} size={20} className="card-icon" />
              <strong>{WHERE[w].title}</strong>
              <span className="muted">{WHERE[w].blurb}</span>
            </button>
          ))}
        </div>
        <AskAssistant prompt={teamSetupPrompt(dir, user, window.api.platform)} />
      </>
    )
  }
  return (
    <>
      <h2>Create a team: {WHERE[where].title}</h2>
      {where === 'local' && <CreateLocal user={user} pre={pre} onDone={onDone} />}
      {where === 'remote' && <CreateRemote user={user} onDone={onDone} />}
      {(where === 'gcp' || where === 'aws' || where === 'railway') && <CreateCloud where={where} pre={pre} dir={dir} user={user} onDone={onDone} />}
      {where === 'cloud' && <CreateSupabase dir={dir} user={user} onDone={onDone} />}
    </>
  )
}

function Check({ ok, label, fix }: { ok: boolean | undefined; label: string; fix: string }) {
  return (
    <div className="check">
      <span className={ok === undefined ? 'muted' : ok ? 'ok' : 'bad'}>{ok === undefined ? '…' : ok ? '✓' : '✗'}</span>
      <span>{label}</span>
      {ok === false && <span className="muted">{fix}</span>}
    </div>
  )
}

function CreateRemote({ user, onDone }: { user: string; onDone: () => void }) {
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [team, setTeam] = useState('My team')
  const [name, setName] = useState(user)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  useEffect(() => window.api.onSetupProgress(setStep), [])
  const start = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.setupRemoteServer({ host: host.trim(), port: port.trim() ? Number(port) : undefined }, team, name)
      onDone()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
      setStep('')
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void start())}>
      <p className="muted">
        AgentDeck copies the team server to <code>~/agentdeck-server</code> on that computer, runs it with Docker, and keeps it
        listening only there. This app, and teammates with their own SSH login to it, connect through SSH, so everything is
        encrypted and nothing is opened to the network. Your SSH key (or ssh-agent) is used; check first that{' '}
        <code>ssh {host.trim() || 'user@host'}</code> works in a terminal without a password.
      </p>
      <label>SSH host</label>
      <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="me@studio.local, or a Host from ~/.ssh/config" autoFocus />
      <label>SSH port (optional)</label>
      <input value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} placeholder="22" inputMode="numeric" />
      <label>Team name</label>
      <input value={team} onChange={(e) => setTeam(e.target.value)} />
      <label>Your name</label>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      {busy && step && (
        <p className="muted" role="status">
          {step}…
        </p>
      )}
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button className="primary" disabled={busy || !host.trim() || !team.trim() || !name.trim()}>
          {busy ? 'Setting up…' : 'Set up on that computer'}
        </button>
      </div>
    </form>
  )
}

function CreateLocal({ user, pre, onDone }: { user: string; pre: Prerequisites | null; onDone: () => void }) {
  const [team, setTeam] = useState('My team')
  const [name, setName] = useState(user)
  const [lan, setLan] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const start = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.setupLocalServer(team, name, lan)
      onDone()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void start())}>
      <Check ok={pre?.docker} label="Docker installed" fix="Install Docker Desktop from docker.com, then open it" />
      <Check ok={pre?.dockerRunning} label="Docker running" fix="Open Docker Desktop and wait until it is running" />
      <label>Team name</label>
      <input value={team} onChange={(e) => setTeam(e.target.value)} />
      <label>Your name</label>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      <label className="check-row">
        <input type="checkbox" checked={lan} onChange={(e) => setLan(e.target.checked)} />
        <span>
          Let teammates on this network join
          <span className="muted"> · Unencrypted, so only on a network you trust (office, home). Off: only this computer.</span>
        </span>
      </label>
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button type="button" onClick={() => void window.api.prerequisites()}>Check again</button>
        <button className="primary" disabled={busy || !pre?.dockerRunning || !team.trim() || !name.trim()}>
          {busy ? 'Starting the server (about a minute the first time)…' : 'Start team server'}
        </button>
      </div>
    </form>
  )
}

/** One click copies a prompt that lets an AI coding assistant do the whole setup with you. */
function AskAssistant({ prompt }: { prompt: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="ask-ai">
      <div>
        <strong>Rather have your AI assistant do it?</strong>
        <span className="muted">Copy a prompt for Claude Code, Codex or Cursor. It checks your tools, asks where to host, and asks before anything costs money.</span>
      </div>
      <button
        type="button"
        onClick={() => {
          void window.api.copy(prompt)
          setCopied(true)
          setTimeout(() => setCopied(false), 1800)
        }}
      >
        {copied ? 'Copied ✓' : 'Copy prompt'}
      </button>
    </div>
  )
}

/** True for an invite to a server over plain HTTP on another machine (tokens would cross the network unencrypted). */
function plainHttp(code: string): boolean {
  try {
    const j = JSON.parse(atob(code.slice(5).replace(/-/g, '+').replace(/_/g, '/'))) as { u?: string }
    const u = new URL(j.u ?? '')
    return u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  } catch {
    return false
  }
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="copy">
      <code>{text}</code>
      <button
        type="button"
        onClick={() => {
          void window.api.copy(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

function CreateCloud({ where, pre, dir, user, onDone }: { where: 'gcp' | 'aws' | 'railway'; pre: Prerequisites | null; dir: string; user: string; onDone: () => void }) {
  const [project, setProject] = useState('')
  const cmd =
    where === 'gcp' ? `"${dir}/deploy/gcp/deploy.sh" ${project || '<project-id>'}` : `"${dir}/deploy/${where}/deploy.sh"`
  return (
    <>
      <p className="muted">
        Three steps. {where === 'railway' ? 'The deploy takes a few minutes.' : 'The deploy takes about 10 minutes and asks before it creates anything.'}
      </p>
      <h3><Icon name="tools" size={15} />1. Tools</h3>
      {where !== 'railway' && <Check ok={pre?.terraform} label="Terraform" fix="brew install terraform" />}
      {where === 'railway' ? (
        <Check ok={pre?.railway} label="Railway CLI" fix="brew install railway, then railway login" />
      ) : where === 'gcp' ? (
        <Check ok={pre?.gcloud} label="Google Cloud CLI" fix="brew install --cask google-cloud-sdk, then gcloud auth login" />
      ) : (
        <>
          <Check ok={pre?.aws} label="AWS CLI" fix="brew install awscli, then aws configure" />
          <Check ok={pre?.dockerRunning} label="Docker running" fix="Open Docker Desktop" />
        </>
      )}
      <Check ok={pre?.node} label="Node.js" fix="brew install node" />
      <h3>2. Deploy: paste this in a terminal</h3>
      {where === 'gcp' && (
        <>
          <label>Google Cloud project id (with billing on)</label>
          <input value={project} onChange={(e) => setProject(e.target.value.trim())} placeholder="my-project-123" />
        </>
      )}
      <Copy text={cmd} />
      <h3>3. Paste the invite code it prints at the end</h3>
      <Join user={user} onJoined={onDone} />
    </>
  )
}

function CreateSupabase({ dir, user, onDone }: { dir: string; user: string; onDone: () => void }) {
  return (
    <>
      <ol className="steps">
        <li>
          Create a free project at <code>supabase.com/dashboard</code>.
        </li>
        <li>
          In its <strong>SQL Editor</strong>, run the contents of this file:
          <Copy text={`${dir}/supabase/schema.sql`} />
        </li>
        <li>
          In <strong>Project Settings → API</strong>, copy the project URL and the <code>anon</code> key, and enter them
          below. Then use "Share invite code" to bring people in.
        </li>
      </ol>
      <Manual config={{ backend: 'cloud', user }} onSaved={onDone} fixed />
    </>
  )
}

const KIND_LABEL: Record<TeamConfig['backend'], string> = {
  local: 'Local only',
  selfhosted: 'Team server',
  gcp: 'Google Cloud',
  aws: 'AWS',
  railway: 'Railway',
  cloud: 'Supabase'
}

function Manual({ config: initial, onSaved, fixed }: { config: TeamConfig; onSaved: () => void; fixed?: boolean }) {
  const [config, setConfig] = useState<TeamConfig>(initial.backend === 'local' ? { ...initial, backend: 'selfhosted' } : initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (p: Partial<TeamConfig>) => setConfig({ ...config, ...p })
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.addTeam(config)
      onSaved()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void save())}>
      {!fixed && (
        <>
          <h2>Connect manually</h2>
          <div className="row">
            {(['selfhosted', 'gcp', 'aws', 'railway', 'cloud'] as const).map((b) => (
              <button type="button" key={b} className={config.backend === b ? 'on' : ''} onClick={() => set({ backend: b })}>
                {KIND_LABEL[b]}
              </button>
            ))}
          </div>
        </>
      )}
      <label>Your name</label>
      <input value={config.user} onChange={(e) => set({ user: e.target.value })} />
      <label>{config.backend === 'cloud' ? 'Project URL' : 'Server URL'}</label>
      <input value={config.url ?? ''} onChange={(e) => set({ url: e.target.value.trim() })} placeholder={config.backend === 'cloud' ? 'https://xyz.supabase.co' : 'https://…'} />
      <label>{config.backend === 'cloud' ? 'anon key' : 'Token'}</label>
      <input type="password" value={config.token ?? ''} onChange={(e) => set({ token: e.target.value.trim() })} />
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button className="primary" disabled={busy || !config.user.trim() || !config.url || !config.token}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </form>
  )
}

/** The team board in the browser, and whether your token counts go to it. */
function Board({ teamId }: { teamId: string }) {
  const [share, setShare] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => void window.api.settings().then((s) => setShare(s.settings.shareTokens)), [])
  return (
    <section aria-label="Team board">
      <h3>Team board</h3>
      <p className="muted">Who is on which ticket, pull requests and history, in your browser.</p>
      <button type="button" onClick={() => (setError(''), void window.api.openBoard(teamId).catch((e) => setError(cleanError(e))))}>
        Open team board
      </button>
      <label className="check-row">
        <input
          type="checkbox"
          checked={share}
          onChange={(e) => (setShare(e.target.checked), void window.api.setSettings({ shareTokens: e.target.checked }))}
        />
        Share my token counts from ticket sessions
      </label>
      <p className="muted">Only you see yours per ticket. Others see totals for 5 or more tickets from 3 or more people. Turning this off removes what you shared. Applies to all your team servers.</p>
      {error && <p className="warn" role="alert">{error}</p>}
    </section>
  )
}

function Connected({ team, onLeave }: { team: TeamSummary; onLeave: () => void }) {
  const [info, setInfo] = useState<TeamInfo | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [invitee, setInvitee] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  /** What is waiting for a yes: leaving the team, a role change or removing someone. */
  const [asking, setAsking] = useState<{ kind: 'leave' } | { kind: 'role'; m: Member } | { kind: 'remove'; m: Member } | null>(null)
  const load = () => {
    void window.api.teamInfo(team.id).then((i) => {
      setInfo(i)
      if (i?.role === 'admin') void window.api.members(team.id).then(setMembers)
    })
  }
  useEffect(load, [team.id])
  const invite = async () => {
    setError('')
    try {
      setCode(await window.api.inviteMember(team.id, invitee.trim()))
      setInvitee('')
      load()
    } catch (e) {
      setError(cleanError(e))
    }
  }
  const leave = async () => {
    await window.api.leaveTeam(team.id)
    onLeave()
  }
  const isSupabase = team.backend === 'cloud'

  return (
    <>
      <h2>{info?.team ?? team.name}</h2>
      <p className="muted">
        {KIND_LABEL[team.backend]} · you are <strong>{team.user}</strong>
        {info?.role === 'admin' && (info.owner ? ' (creator and admin)' : ' (admin)')} ·{' '}
        {team.ok ? 'connected' : <span className="warn">offline: {team.error}</span>}
        {!!team.pending && ` · ${team.pending} lesson(s) waiting to upload${team.pendingReason ? ` (${team.pendingReason})` : ''}`}
      </p>

      {info?.role === 'admin' && (
        <>
          <h3>
            <Icon name="invite" size={15} />
            Invite someone
          </h3>
          <form className="row" onSubmit={(e) => (e.preventDefault(), void invite())}>
            <input value={invitee} onChange={(e) => setInvitee(e.target.value)} placeholder="Their name" />
            <button className="primary" disabled={!invitee.trim()}>Create invite</button>
          </form>
          {code && (
            <div className="invite">
              <p>Send this code to them privately (it works as their password). In AgentDeck they choose Team → Add a team → Join a team.</p>
              <Copy text={code} />
              {plainHttp(code) && (
                <p className="warn">
                  This team server uses plain HTTP, so the code and everything your team shares cross the network unencrypted. Share it
                  only on a network you trust; for anything else, use a cloud option (HTTPS).
                </p>
              )}
            </div>
          )}
          {error && <div className="error">{error}</div>}
          <h3>
            <Icon name="users" size={15} />
            Members
          </h3>
          {members.every((m) => m.revoked) && <p className="muted">Nobody yet. Invite your first teammate above.</p>}
          {members.filter((m) => !m.revoked).map((m) => (
            <div key={m.id} className="member">
              <span>
                {m.name}
                {m.role === 'admin' && <span className="badge">Admin</span>}
              </span>
              <span className="muted">since {m.createdAt.slice(0, 10)}</span>
              {info.owner && (
                <button
                  title={m.role === 'admin' ? `${m.name} goes back to being a member` : `${m.name} can then invite and remove members and approve what the team shares`}
                  onClick={() => setAsking({ kind: 'role', m })}
                >
                  {m.role === 'admin' ? 'Remove admin' : 'Make admin'}
                </button>
              )}
              {(info.owner || m.role !== 'admin') && (
                <button
                  className="danger"
                  onClick={() => setAsking({ kind: 'remove', m })}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </>
      )}

      {isSupabase && (
        <>
          <h3>
            <Icon name="invite" size={15} />
            Invite someone
          </h3>
          <p className="muted">Supabase teams share one key, so everyone gets the same code. To remove someone, rotate the key in Supabase.</p>
          {code ? <Copy text={code} /> : <button onClick={() => void window.api.shareCode(team.id).then(setCode)}>Show invite code</button>}
        </>
      )}

      {info?.role === 'member' && <p className="muted">Ask your team admin to invite more people.</p>}

      {info?.features?.includes('board') && <Board teamId={team.id} />}
      {info?.features?.includes('claims') && !info.features.includes('board') && <p className="muted">Update the team server to get the team board.</p>}

      {info && !isSupabase && team.backend !== 'local' && <RepoLock teamId={team.id} admin={info.role === 'admin'} />}

      {info && !isSupabase && team.backend !== 'local' && <ReviewPolicy teamId={team.id} owner={!!info.owner} current={info.reviewBy ?? 'admin'} second={info.secondPerson} />}

      {info && !isSupabase && team.backend !== 'local' && !info.features?.includes('claims') && (
        <p className="warn" role="status">This team's server is older than the app: ticket claims, work history and old versions need it updated. Re-run its setup or deploy script.</p>
      )}

      {info?.role === 'admin' && info.features?.includes('versions') && <OldVersions teamId={team.id} />}

      <ConnectAgent teamId={team.id} />

      <div className="row danger-zone">
        <button className="danger" onClick={() => setAsking({ kind: 'leave' })}><Icon name="leave" size={14} />Leave team</button>
      </div>

      {asking?.kind === 'leave' && (
        <ConfirmDialog
          title={`Leave ${team.name}?`}
          confirmLabel="Leave team"
          danger
          typeToConfirm={team.name}
          onConfirm={leave}
          onCancel={() => setAsking(null)}
        >
          <p>
            You stop seeing this team's lessons, tools, skills and sessions on this computer. Your sessions keep working and become Personal. You can join again
            with an invite code.
          </p>
        </ConfirmDialog>
      )}
      {asking?.kind === 'role' && (
        <ConfirmDialog
          title={asking.m.role === 'admin' ? `Remove ${asking.m.name} as admin?` : `Make ${asking.m.name} an admin?`}
          confirmLabel={asking.m.role === 'admin' ? 'Remove admin' : 'Make admin'}
          onConfirm={async () => {
            const m = asking.m
            setAsking(null)
            await window.api.setMemberRole(team.id, m.id, m.role === 'admin' ? 'member' : 'admin').catch((e) => setError(cleanError(e)))
            load()
          }}
          onCancel={() => setAsking(null)}
        >
          {asking.m.role === 'admin' ? (
            <p>{asking.m.name} goes back to being a member: they can no longer invite or remove people or approve what the team shares.</p>
          ) : (
            <p>
              {asking.m.name} will be able to invite and remove members and approve the tools, skills and context the team shares. Only you, as the creator, can
              make or remove admins.
            </p>
          )}
        </ConfirmDialog>
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove ${asking.m.name}?`}
          confirmLabel="Remove"
          danger
          onConfirm={async () => {
            const m = asking.m
            setAsking(null)
            await window.api.revokeMember(team.id, m.id).catch((e) => setError(cleanError(e)))
            load()
          }}
          onCancel={() => setAsking(null)}
        >
          <p>Their invite code and everything signed in with it stop working at once.</p>
        </ConfirmDialog>
      )}
    </>
  )
}

/** Commands that connect any MCP-capable agent (cloud sessions, CI, other machines) to this team's memory. */
/**
 * The repositories a team accepts. Once the admin lists one, the team server refuses sessions, lessons and tools from
 * any other, so a private repository cannot reach this team by a wrong click.
 */
/** What newer approvals replaced, to read or bring back. */
function OldVersions({ teamId }: { teamId: string }) {
  const [versions, setVersions] = useState<OldVersion[]>([])
  const [error, setError] = useState('')
  const load = () => void window.api.oldVersions(teamId).then(setVersions, (e) => setError(cleanError(e)))
  useEffect(load, [teamId])
  if (!versions.length && !error) return null
  return (
    <details className="more-options">
      <summary>Previous versions <span className="optional">skills, tools and initial context that were replaced</span></summary>
      <div className="more-body">
        {error && <div className="warn" role="alert">{error}</div>}
        {versions.map((v) => (
          <details key={v.id}>
            <summary>{v.name} <span className="queue-meta">{v.author} · {new Date(v.createdAt).toLocaleDateString()}</span></summary>
            <pre className="old-version">{v.preview}</pre>
            <button type="button" onClick={() => (setError(''), void window.api.restoreVersion(teamId, v.kind, v.id).then(load, (e) => setError(cleanError(e))))}>Restore</button>
          </details>
        ))}
      </div>
    </details>
  )
}

function RepoLock({ teamId, admin }: { teamId: string; admin: boolean }) {
  const [rules, setRules] = useState<string[] | null>(null)
  const [pattern, setPattern] = useState('')
  const [error, setError] = useState('')
  useEffect(() => void window.api.repoRules(teamId).then(setRules), [teamId])
  const run = async (fn: () => Promise<string[]>) => {
    setError('')
    try {
      setRules(await fn())
      setPattern('')
    } catch (e) {
      setError(cleanError(e))
    }
  }
  if (!rules) return null
  return (
    <>
      <h3>
        <Icon name="shield" size={15} />
        Repositories
      </h3>
      <p className="muted">
        {rules.length
          ? 'This team accepts only these repositories. Sessions, lessons and tools from any other are refused, by the team server too.'
          : admin
            ? 'This team accepts any repository. List the ones it should have, and everything else is refused, so a private repository never lands here by mistake.'
            : 'This team accepts any repository. Your admin can limit it to the team’s own.'}
      </p>
      {rules.map((r) => (
        <div key={r} className="member">
          <code>{r}</code>
          <span className="muted">{r.endsWith('/*') ? 'every repository of this owner' : ''}</span>
          {admin && (
            <button
              className="danger"
              onClick={() =>
                (rules.length > 1 || confirm('Remove the last one? Then the team accepts any repository again.')) &&
                void run(() => window.api.removeRepoRule(teamId, r))
              }
            >
              Remove
            </button>
          )}
        </div>
      ))}
      {admin && (
        <form className="row" onSubmit={(e) => (e.preventDefault(), void run(() => window.api.addRepoRule(teamId, pattern.trim())))}>
          <input
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            placeholder="github.com/acme/shop, a remote URL, or github.com/acme/* for all of acme"
            aria-label="Repository to accept"
          />
          <button className="primary" disabled={!pattern.trim()}>Accept</button>
        </form>
      )}
      {error && <div className="error">{error}</div>}
    </>
  )
}

/**
 * Who approves the lessons AI agents suggest: the team's admins (the default) or every member. Only the creator changes it,
 * like making someone an admin. Decisions stay in the project's history with the name of whoever made them.
 */
function ReviewPolicy({ teamId, owner, current, second }: { teamId: string; owner: boolean; current: 'admin' | 'members'; second: boolean | undefined }) {
  const [who, setWho] = useState(current)
  const [two, setTwo] = useState(!!second)
  const [error, setError] = useState('')
  const change = async (value: 'admin' | 'members') => {
    setError('')
    try {
      await window.api.setReviewBy(teamId, value)
      setWho(value)
    } catch (e) {
      setError(cleanError(e))
    }
  }
  return (
    <>
      <h3>
        <Icon name="bulb" size={15} />
        Approving lessons
      </h3>
      <p className="muted">
        A lesson an AI agent writes waits as a suggestion until a person approves it. {who === 'members' ? 'Every member of this team can approve, edit or reject suggestions.' : 'Only the admins and the creator can approve, edit or reject suggestions.'}
      </p>
      {owner ? (
        <select aria-label="Who approves suggested lessons" value={who} onChange={(e) => void change(e.target.value as 'admin' | 'members')}>
          <option value="admin">Only admins and the creator</option>
          <option value="members">Every member</option>
        </select>
      ) : (
        <p className="muted">Only the team’s creator can change this.</p>
      )}
      {second !== undefined && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={two}
            disabled={!owner}
            onChange={(e) => {
              const on = e.target.checked
              setError('')
              window.api.setSecondPerson(teamId, on).then(
                () => setTwo(on),
                (err) => setError(cleanError(err))
              )
            }}
          />
          <span>A lesson a person saves also waits, and somebody else approves it</span>
        </label>
      )}
      {error && <div className="error">{error}</div>}
    </>
  )
}

function ConnectAgent({ teamId }: { teamId: string }) {
  const [ep, setEp] = useState<{ url: string; token: string } | null>(null)
  const [shown, setShown] = useState<{ token: string; own: boolean } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => void window.api.mcpEndpoint(teamId).then(setEp), [teamId])
  if (!ep) return null
  // An older server makes no agent tokens: the command then carries your own, and says so.
  const show = () => (setError(''), void window.api.agentToken(teamId).then((t) => setShown({ token: t ?? ep.token, own: !t }), (e) => setError(cleanError(e))))
  const auth = `Authorization: Bearer ${shown?.token}`
  const claude = `claude mcp add --transport http agentdeck ${ep.url} --header "${auth}"`
  const json = JSON.stringify({ mcpServers: { agentdeck: { type: 'http', url: ep.url, headers: { Authorization: `Bearer ${shown?.token}` } } } })
  return (
    <>
      <h3>
        <Icon name="link" size={15} />
        Connect a remote agent (MCP)
      </h3>
      <p className="muted">
        Agents outside AgentDeck (a cloud session, a CI job, another machine) can read and save team lessons and show what they
        are working on. The command carries a token of its own: the agent shows under your name, can only suggest lessons, and
        has none of your rights.
      </p>
      {shown ? (
        <>
          {shown.own && <p className="error">This team server is older than the app, so the command contains your own token. Update the server first.</p>}
          <label>Claude Code</label>
          <Copy text={claude} />
          <label>Other MCP clients (JSON config)</label>
          <Copy text={json} />
        </>
      ) : (
        <button type="button" className="fit" onClick={show}>Show connection commands</button>
      )}
      {error && <div className="error" role="alert">{error}</div>}
    </>
  )
}

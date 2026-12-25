import { useEffect, useState } from 'react'
import type { ImportPreview, LoginSupport, Settings, UpdateStatus } from '../../shared/types'
import { ImportFlow, LessonsSection } from './Lessons'
import { Icon } from './Icon'
import { GithubSection } from './GithubSection'
import { RecoverySection } from './Recovery'
import { KnowledgeSection } from './Knowledge'
import { LinearSection } from './Linear'

const isMac = window.api.platform === 'darwin'
const MOD = isMac ? '⌘' : 'Ctrl+'

type TabId = 'general' | 'notifications' | 'connections' | 'data' | 'appearance' | 'accessibility'
const TABS: { id: TabId; label: string; icon: 'gear' | 'bell' | 'link' | 'archive' | 'appearance' | 'accessibility' }[] = [
  { id: 'general', label: 'General', icon: 'gear' },
  { id: 'notifications', label: 'Notifications', icon: 'bell' },
  { id: 'connections', label: 'Connections', icon: 'link' },
  { id: 'data', label: 'Backup', icon: 'archive' },
  { id: 'appearance', label: 'Appearance', icon: 'appearance' },
  { id: 'accessibility', label: 'Accessibility', icon: 'accessibility' }
]

/** Settings: General (login, menu bar / tray), Appearance (theme, text size) and Accessibility, each its own tab. Changes apply at once. */
export function SettingsDialog({ settings, initialTab, onClose }: { settings: Settings; initialTab?: TabId; onClose: () => void }) {
  const [login, setLogin] = useState<LoginSupport | null>(null)
  const [importing, setImporting] = useState<ImportPreview | null>(null)
  const [tab, setTab] = useState<TabId>(initialTab ?? 'general')
  useEffect(() => void window.api.settings().then((r) => setLogin(r.login)), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const set = (patch: Partial<Settings>) => void window.api.setSettings(patch)
  const trayName = isMac ? 'menu bar' : 'tray'

  return (
    <div className="modal-bg" onClick={onClose}>
      <div
        className="modal wide settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        {importing ? (
          <ImportFlow preview={importing} onDone={() => setImporting(null)} />
        ) : (
          <>
            <h2 id="settings-title">Settings</h2>
            <div className="settings-shell">
              <nav className="settings-nav" role="tablist" aria-orientation="vertical" aria-label="Settings categories">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    id={`tab-${t.id}`}
                    aria-selected={tab === t.id}
                    aria-controls="settings-pane"
                    className={tab === t.id ? 'on' : ''}
                    onClick={() => setTab(t.id)}
                  >
                    <Icon name={t.icon} size={15} />
                    {t.label}
                  </button>
                ))}
              </nav>
              <div className="settings-pane" id="settings-pane" role="tabpanel" aria-labelledby={`tab-${tab}`}>
                {tab === 'general' && (
                  <>
                    <section aria-label="General">
                      <Toggle
                        label="Open at login"
                        hint={
                          login && !login.supported
                            ? login.reason
                            : settings.tray
                              ? `Starts quietly in the ${trayName}.`
                              : 'Opens the AgentDeck window when you log in.'
                        }
                        checked={settings.openAtLogin}
                        disabled={!login?.supported}
                        onChange={(v) => set({ openAtLogin: v })}
                      />
                      <Toggle
                        label={`Show in the ${trayName}`}
                        hint={`Shows how many sessions wait for you. Closing the window keeps sessions running; quit from the ${trayName} or with ${MOD}Q.`}
                        checked={settings.tray}
                        onChange={(v) => set({ tray: v })}
                      />
                    </section>
                    <RecoverySection />
                    <section aria-label="Claude Code">
                      <Toggle
                        label="Remote control for every new session"
                        hint="New Claude Code sessions can be steered from claude.ai and the Claude app. Needs a claude.ai sign-in (not an API key). Sessions already open keep their own switch."
                        checked={settings.remoteControlDefault}
                        onChange={(v) => set({ remoteControlDefault: v })}
                      />
                    </section>
                    <UpdatesSection settings={settings} set={set} />
                  </>
                )}

                {tab === 'notifications' && (
                  <section aria-label="Notifications">
                    <p className="setting-hint section-hint">Sent while AgentDeck is in the background. Click one to jump to it. Focus and Do Not Disturb still apply.</p>
                    <Toggle label="A session needs you" hint="An agent asks a question or waits for a permission." checked={settings.notifyWaiting} onChange={(v) => set({ notifyWaiting: v })} />
                    <Toggle
                      label="A session finished"
                      hint="Its changes are ready to review. Pull requests that merge, fail checks or get a review notify here too."
                      checked={settings.notifyDone}
                      onChange={(v) => set({ notifyDone: v })}
                    />
                    <Toggle
                      label="Team activity and invitations"
                      hint="A teammate invites you to a work plan, or someone begins where you have a live session, so you can avoid doing the same work twice."
                      checked={settings.notifyTeam}
                      onChange={(v) => set({ notifyTeam: v })}
                    />
                    <Toggle label="New team lessons" hint="A teammate saves a lesson on one of your projects (silent)." checked={settings.notifyLessons} onChange={(v) => set({ notifyLessons: v })} />
                    <Toggle label="Tool ideas" hint="AgentDeck spots work your agents keep repeating and suggests a tool (see Tools)." checked={settings.notifyTools} onChange={(v) => set({ notifyTools: v })} />
                  </section>
                )}

                {tab === 'connections' && (
                  <>
                    <GithubSection />
                    <LinearSection />
                    <KnowledgeSection settings={settings} set={set} />
                  </>
                )}

                {tab === 'data' && <LessonsSection settings={settings} set={set} onImport={setImporting} />}

                {tab === 'appearance' && (
                  <section aria-label="Appearance">
                    <Choice
                      label="Theme"
                      value={settings.theme}
                      options={[
                        ['system', 'System'],
                        ['light', 'Light'],
                        ['dark', 'Dark']
                      ]}
                      onChange={(v) => set({ theme: v })}
                    />
                    <Choice
                      label="Style"
                      hint="Glass is translucent. The others are solid, quiet colors with no blur or gradients, in light and dark."
                      value={settings.look}
                      options={[
                        ['glass', 'Glass'],
                        ['graphite', 'Graphite'],
                        ['slate', 'Slate'],
                        ['sage', 'Sage'],
                        ['sand', 'Sand']
                      ]}
                      onChange={(v) => set({ look: v })}
                    />
                    <Choice
                      label="Text size"
                      hint={`The whole window, terminals included. ${MOD}+ and ${MOD}− change it too.`}
                      value={settings.textSize}
                      options={[
                        ['small', 'Small'],
                        ['default', 'Default'],
                        ['large', 'Large'],
                        ['larger', 'Larger']
                      ]}
                      onChange={(v) => set({ textSize: v })}
                    />
                  </section>
                )}

                {tab === 'accessibility' && (
                  <section aria-label="Accessibility">
                    <Toggle label="Reduce motion" hint="Gentle fades instead of slides and springs. Off follows your system." checked={settings.reduceMotion === 'on'} onChange={(v) => set({ reduceMotion: v ? 'on' : 'system' })} />
                    <Toggle label="Increase contrast" hint="Stronger borders and secondary text. Off follows your system." checked={settings.contrast === 'more'} onChange={(v) => set({ contrast: v ? 'more' : 'system' })} />
                    <Toggle label="Always show focus rings" hint="Also after a click, not only while using the keyboard." checked={settings.focusRings} onChange={(v) => set({ focusRings: v })} />
                  </section>
                )}
              </div>
            </div>
            <div className="row end settings-foot">
              <button className="primary" onClick={onClose} autoFocus>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Toggle(props: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`setting ${props.disabled ? 'disabled' : ''}`}>
      <span className="setting-text">
        <span className="setting-label">{props.label}</span>
        {props.hint && <span className="setting-hint">{props.hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
    </label>
  )
}

function Choice<T extends string>(props: { label: string; hint?: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="setting">
      <span className="setting-text">
        <span className="setting-label">{props.label}</span>
        {props.hint && <span className="setting-hint">{props.hint}</span>}
      </span>
      <div className="tabs" role="radiogroup" aria-label={props.label}>
        {props.options.map(([v, text]) => (
          <button
            key={v}
            role="radio"
            aria-checked={props.value === v}
            className={props.value === v ? 'on' : ''}
            onClick={() => props.onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Settings → Updates: the version, whether it updates itself, and the one button that fits. */
function UpdatesSection({ settings, set }: { settings: Settings; set: (p: Partial<Settings>) => void }) {
  const [u, setU] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    void window.api.updateStatus().then(setU)
    return window.api.onUpdate(setU)
  }, [])
  if (!u) return null
  const line =
    u.mode === 'off'
      ? 'Development build: updates are off.'
      : u.state === 'checking'
        ? 'Checking…'
        : u.state === 'downloading'
          ? `Downloading ${u.version ?? ''}${u.percent ? ` (${u.percent}%)` : ''}…`
          : u.state === 'ready'
            ? `${u.version} is downloaded and checked. Restart to use it.`
            : u.state === 'available'
              ? u.mode === 'auto'
                ? `${u.version} is out. Update downloads it (checked against its checksum); then restart to use it.`
                : `${u.version} is out. ${navigator.platform.startsWith('Mac') ? 'This copy is not signed, so macOS needs you to install it: download it, then replace the app.' : 'Download it from the release page.'}`
              : u.state === 'none'
                ? 'You have the latest version.'
                : u.state === 'error'
                  ? u.error
                  : u.mode === 'auto' && settings.autoUpdate
                    ? 'New versions download by themselves, checked against their checksum, ready to install when you restart.'
                    : 'You are told when there is a new version; nothing is installed until you say so.'
  return (
    <section aria-labelledby="s-updates">
      <h3 id="s-updates">
        <Icon name="download" size={15} />
        Updates
      </h3>
      <div className="setting">
        <span className="setting-text">
          <span className="setting-label">AgentDeck {u.current}</span>
          <span className="setting-hint" role="status">
            {line}
          </span>
        </span>
        <span className="row">
          {u.state === 'ready' || u.state === 'available' ? (
            <button className="primary" onClick={() => void window.api.installUpdate()}>
              {u.state === 'ready' ? 'Restart to update' : u.mode === 'auto' ? 'Update and restart' : 'Download'}
            </button>
          ) : (
            <button disabled={u.mode === 'off' || u.state === 'checking' || u.state === 'downloading'} onClick={() => void window.api.checkForUpdates().then(setU)}>
              Check now
            </button>
          )}
        </span>
      </div>
      <Toggle
        label="Check for updates"
        hint="Every 6 hours, from AgentDeck's GitHub releases, and tell you when there is a new version. Nothing about you or your sessions is sent."
        checked={settings.checkUpdates}
        disabled={u.mode === 'off'}
        onChange={(v) => set({ checkUpdates: v })}
      />
      <Toggle
        label="Download and install updates by themselves"
        hint={
          u.mode === 'manual'
            ? 'This copy cannot update itself (an unsigned macOS app, or a .deb): you are told and given the download.'
            : 'Off: AgentDeck tells you about a new version and waits for your click. On: it downloads in the background and installs when you restart.'
        }
        checked={settings.autoUpdate && u.mode === 'auto'}
        disabled={u.mode !== 'auto' || !settings.checkUpdates}
        onChange={(v) => set({ autoUpdate: v })}
      />
      <DiagnosticsRow />
    </section>
  )
}

/** Copies versions, installed tools and team and update state for a bug report. Nothing personal is in it. */
function DiagnosticsRow() {
  const [done, setDone] = useState(false)
  const copy = async () => {
    await window.api.copy(await window.api.diagnostics())
    setDone(true)
    setTimeout(() => setDone(false), 2500)
  }
  return (
    <div className="setting">
      <span className="setting-text">
        <span className="setting-label">Report a problem</span>
        <span className="setting-hint" role="status">
          {done ? 'Copied. Paste it into your issue.' : 'Copies your version, system and which tools are installed, with no names, paths, addresses or keys, to paste into an issue.'}
        </span>
      </span>
      <button onClick={() => window.api.openLogs()}>Open log folder</button>
      <button onClick={() => void copy()}>Copy diagnostics</button>
    </div>
  )
}

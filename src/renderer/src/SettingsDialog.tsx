import { useEffect, useState } from 'react'
import type { ImportPreview, LoginSupport, Settings } from '../../shared/types'
import { ImportFlow, LessonsSection } from './Lessons'
import { Icon } from './Icon'
import { LinearSection } from './Linear'

const isMac = window.api.platform === 'darwin'
const MOD = isMac ? '⌘' : 'Ctrl+'

/** Settings: General (login, menu bar / tray), Appearance (theme, text size) and Accessibility. Changes apply at once. */
export function SettingsDialog({ settings, onClose }: { settings: Settings; onClose: () => void }) {
  const [login, setLogin] = useState<LoginSupport | null>(null)
  const [importing, setImporting] = useState<ImportPreview | null>(null)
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

            <section aria-labelledby="s-general">
              <h3 id="s-general">
                <Icon name="gear" size={15} />
                General
              </h3>
              <Toggle
                label="Open at login"
                hint={
                  login && !login.supported
                    ? login.reason
                    : settings.tray
                      ? `Starts quietly in the ${trayName}, so agents you start are one click away.`
                      : 'Opens the AgentDeck window when you log in.'
                }
                checked={settings.openAtLogin}
                disabled={!login?.supported}
                onChange={(v) => set({ openAtLogin: v })}
              />
              <Toggle
                label={`Show in the ${trayName}`}
                hint={`How many sessions wait for you, a click to any of them. Closing the window keeps sessions running; quit from the ${trayName} or with ${MOD}Q.`}
                checked={settings.tray}
                onChange={(v) => set({ tray: v })}
              />
            </section>

            <section aria-labelledby="s-notify">
              <h3 id="s-notify">
                <Icon name="bell" size={15} />
                Notifications
              </h3>
              <p className="setting-hint section-hint">
                Sent while AgentDeck is in the background. Click one to jump to it. Focus and Do Not Disturb still apply.
              </p>
              <Toggle
                label="A session needs you"
                hint="An agent is waiting for your input."
                checked={settings.notifyWaiting}
                onChange={(v) => set({ notifyWaiting: v })}
              />
              <Toggle
                label="A session finished"
                hint="Its changes are ready to review."
                checked={settings.notifyDone}
                onChange={(v) => set({ notifyDone: v })}
              />
              <Toggle
                label="Someone starts on your project"
                hint="A teammate or remote agent begins work where you have a live session, so you can avoid doing the same work twice."
                checked={settings.notifyTeam}
                onChange={(v) => set({ notifyTeam: v })}
              />
              <Toggle
                label="New team lessons"
                hint="A teammate saves a lesson on one of your projects (silent)."
                checked={settings.notifyLessons}
                onChange={(v) => set({ notifyLessons: v })}
              />
              <Toggle
                label="Tool ideas"
                hint="AgentDeck spots work your agents keep repeating and suggests a tool for it (see Tools)."
                checked={settings.notifyTools}
                onChange={(v) => set({ notifyTools: v })}
              />
            </section>

            <LinearSection />

            <LessonsSection settings={settings} set={set} onImport={setImporting} />

            <section aria-labelledby="s-appearance">
              <h3 id="s-appearance">
                <Icon name="appearance" size={15} />
                Appearance
              </h3>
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

            <section aria-labelledby="s-a11y">
              <h3 id="s-a11y">
                <Icon name="accessibility" size={15} />
                Accessibility
              </h3>
              <Toggle
                label="Reduce motion"
                hint="Gentle fades instead of slides and springs. Off follows your system setting."
                checked={settings.reduceMotion === 'on'}
                onChange={(v) => set({ reduceMotion: v ? 'on' : 'system' })}
              />
              <Toggle
                label="Increase contrast"
                hint="Stronger borders and secondary text. Off follows your system setting."
                checked={settings.contrast === 'more'}
                onChange={(v) => set({ contrast: v ? 'more' : 'system' })}
              />
              <Toggle
                label="Always show focus rings"
                hint="Outline whatever has focus, also after a click, not only while using the keyboard."
                checked={settings.focusRings}
                onChange={(v) => set({ focusRings: v })}
              />
            </section>

            <div className="row end">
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

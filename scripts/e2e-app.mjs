// Launch smoke test of the real Electron app: builds it, starts it with a throwaway AGENTDECK_HOME, drives the UI
// through AGENTDECK_SCREENSHOT_JS (open Settings, walk every tab, pick a style, leave Settings) and checks what the
// app wrote to disk. Run with `npm run smoke:app`. Needs a display (any desktop; on a headless Linux box use xvfb-run).
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'

const root = new URL('..', import.meta.url).pathname
let failed = 0
const check = (cond, msg) => {
  console.log(cond ? 'ok  ' : 'FAIL', msg)
  if (!cond) failed++
}

if (!process.env.SKIP_BUILD) execFileSync('npx', ['electron-vite', 'build'], { cwd: root, stdio: 'ignore' })

const home = mkdtempSync(join(tmpdir(), 'agentdeck-e2e-'))
const shot = join(home, 'launch.png')

// Runs inside the window. Throws (so the app logs it) the moment something is not as it should be.
const driver = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, what, tries = 60) => { for (let i = 0; i < tries; i++) { const v = fn(); if (v) return v; await wait(100) } throw new Error('E2E-FAIL: ' + what) }
  const $ = (sel) => document.querySelector(sel)
  const byText = (sel, text) => [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === text)
  await until(() => $('button[aria-label="Settings"]'), 'the main window did not render')
  // The page cannot make the app read a file the user never chose in the file picker.
  const refused = await window.api.importSkills('/etc/hosts', []).then(() => 'read it', (e) => e.message)
  if (!refused.includes('Choose the backup file again')) throw new Error('E2E-FAIL: skills import took an unpicked file: ' + refused)
  console.log('E2E-OK import-needs-picker')
  $('button[aria-label="Settings"]').click()
  await until(() => $('[role=dialog][aria-labelledby=settings-title]'), 'Settings did not open')
  const tabs = ['General', 'Notifications', 'Connections', 'Backup & recovery', 'Appearance', 'Accessibility']
  const seen = []
  for (const t of tabs) {
    const b = await until(() => byText('[role=tab]', t), 'settings tab ' + t + ' is missing')
    b.click()
    await until(() => b.getAttribute('aria-selected') === 'true' && $('#settings-pane').textContent.length > 20, 'tab ' + t + ' shows nothing')
    seen.push(t)
  }
  byText('[role=tab]', 'General').click()
  await until(() => byText('[role=tab]', 'General').getAttribute('aria-selected') === 'true', 'General did not select again: ' + [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent + ':' + t.getAttribute('aria-selected')).join(' '))
  const diag = await until(() => byText('button', 'Copy diagnostics'), 'Copy diagnostics is missing: ' + $('#settings-pane').textContent.slice(0, 300), 300) // the Updates row waits for the main process, which can take several seconds right after launch
  diag.click()
  await until(() => $('#settings-pane').textContent.includes('Copied. Paste it into your issue'), 'Copy diagnostics did not copy')
  console.log('E2E-OK diagnostics')
  byText('[role=tab]', 'Appearance').click()
  const sage = await until(() => byText('[role=radio], button', 'Sage'), 'the Sage style is missing')
  sage.click()
  await until(() => document.documentElement.dataset.look === 'sage', 'choosing Sage did not change the look')
  console.log('E2E-OK tabs=' + seen.join(',') + ' look=' + document.documentElement.dataset.look)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await until(() => !$('[role=dialog][aria-labelledby=settings-title]'), 'Escape did not close Settings')
  console.log('E2E-OK closed')
  const fresh = await until(() => [...document.querySelectorAll('button.primary')].find((b) => b.textContent.includes('New session')), 'the New session button is missing')
  fresh.click()
  await until(() => byText('h2', 'New session') && $('#ns-task'), 'New session did not open its dialog')
  console.log('E2E-OK new-session-dialog')
  $('.modal-bg').click()
  await until(() => !byText('h2', 'New session'), 'clicking outside did not close New session')
  console.log('E2E-OK new-session-closed')
  byText('.view-switch button', 'Tools').click()
  const savers = await until(() => byText('[role=tab]', 'Token savers'), 'the Token savers tab is missing')
  savers.click()
  await until(() => byText('h2', 'Token savers'), 'the Token savers screen did not open')
  const catalog = await until(() => [...document.querySelectorAll('.panel-body')].map((e) => e.textContent).join(' ').includes('Commands: ad-pr'), 'the saver catalog is not listed', 100)
  const on = [...document.querySelectorAll('input[role=switch]')].filter((i) => i.checked).length
  console.log('E2E-OK savers catalog=' + !!catalog + ' switchedOn=' + on)
  // An agent saved through the real window and main process.
  await window.api.saveAgent({ title: 'QA agent', when: 'Before done', checklist: ['Tests cover it'], instructions: 'Read the diff first.', model: '', tools: ['Read'], project: null })
  ;(await until(() => byText('[role=tab]', 'Agents'), 'the Agents tab is missing')).click()
  await until(() => byText('h2', 'QA agent'), 'the saved agent is not listed')
  console.log('E2E-OK agent-listed')
})()`

const out = []
const child = spawn(electron, ['.'], {
  cwd: root,
  env: { ...process.env, AGENTDECK_HOME: home, AGENTDECK_SCREENSHOT: shot, AGENTDECK_SCREENSHOT_JS: driver, AGENTDECK_SCREENSHOT_DELAY: '1500', ELECTRON_ENABLE_LOGGING: '1', ELECTRON_RUN_AS_NODE: '' },
  stdio: ['ignore', 'pipe', 'pipe']
})
child.stdout.on('data', (d) => out.push(String(d)))
child.stderr.on('data', (d) => out.push(String(d)))
const timer = setTimeout(() => child.kill('SIGKILL'), 90_000)
const code = await new Promise((r) => child.on('exit', r))
clearTimeout(timer)
const log = out.join('')

check(code === 0, `the app starts and exits cleanly after the screenshot (exit ${code})`)
const image = existsSync(shot) ? readFileSync(shot) : Buffer.alloc(0)
check(image.length > 10_000 && image.subarray(1, 4).toString() === 'PNG', 'the window rendered a screenshot')
check(/E2E-OK tabs=General,Notifications,Connections,Backup & recovery,Appearance,Accessibility look=sage/.test(log), 'Settings opens, shows all six tabs and applies the Sage style')
check(/E2E-OK closed/.test(log), 'Escape closes Settings')
check(/E2E-OK diagnostics/.test(log), 'Settings copies diagnostics (the whole path through the main process)')
check(/E2E-OK new-session-dialog/.test(log) && /E2E-OK new-session-closed/.test(log), 'New session opens its dialog and closes again')
check(/E2E-OK savers catalog=true switchedOn=0/.test(log), 'Tools → Token savers lists the savers, all off on a fresh install')
check(/E2E-OK agent-listed/.test(log) && existsSync(join(home, 'agents.json')), 'Tools → Agents lists an agent saved through the real app')
check(!/E2E-FAIL/.test(log), 'no step of the walkthrough failed')
const saved = existsSync(join(home, 'settings.json')) ? JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) : {}
check(saved.look === 'sage', 'the chosen style is saved to settings.json')
check(!/Uncaught|UnhandledPromiseRejection|Error: Cannot find module/.test(log), 'no uncaught errors in the main process or the page')
if (failed) console.log('\n--- app output ---\n' + log.split('\n').slice(-40).join('\n'))
console.log(failed ? `\n${failed} check(s) failed` : '\nall launch checks passed')
process.exit(failed ? 1 : 0)

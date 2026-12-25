// Disaster recovery in the real app: builds it, breaks things in a throwaway AGENTDECK_HOME, and gets them back through
// Settings → Backup & recovery, clicking what a person clicks. Run with `npm run e2e:recovery` (needs a display).
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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

const base = mkdtempSync(join(tmpdir(), 'agentdeck-recovery-'))
const home = join(base, 'home')
const repo = join(base, 'my app')
const sh = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()
execFileSync('git', ['init', '-q', '-b', 'main', repo])
for (const [k, v] of [['user.name', 'e2e'], ['user.email', 'e2e@example.com'], ['commit.gpgsign', 'false']]) sh(repo, 'config', k, v)
writeFileSync(join(repo, 'a.txt'), 'start\n')
sh(repo, 'add', '-A')
sh(repo, 'commit', '-qm', 'start')
// A worktree no session knows about, and a settings file cut off part-way with its last good copy beside it.
sh(repo, 'worktree', 'add', '-q', '-b', 'agent/fix-login-0a1b2c3d', join(home, 'worktrees', 'my-app', 'fix-login-0a1b2c3d'))
writeFileSync(join(home, 'settings.json'), '{"look": "sa')
writeFileSync(join(home, 'settings.json.bak'), '{"look": "sage"}')

// A value written into the page's code: JSON, with the characters JSON leaves alone that code must not see escaped too.
const literal = (value) => JSON.stringify(value).replace(/[<>/\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)

const helpers = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, what, tries = 100) => { for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await wait(150) } throw new Error('E2E-FAIL: ' + what) }
  const $ = (sel) => document.querySelector(sel)
  const button = (text, at = document) => [...at.querySelectorAll('button')].find((e) => e.textContent.trim() === text)
  const section = () => $('section[aria-labelledby=s-recovery]')
  const says = () => section()?.querySelector('[role=status]')?.textContent ?? ''
  const openSettings = async () => {
    await until(() => $('button[aria-label="Settings"]'), 'the main window did not render')
    $('button[aria-label="Settings"]').click()
    const tab = await until(() => $('#tab-data'), 'Settings did not open')
    tab.click()
    await until(() => section(), 'Settings has no Recovery section')
  }
  const show = () => section().scrollIntoView({ block: 'center' })
`

const first = `(async () => { ${helpers}
  await until(() => $('button[aria-label="Settings"]'), 'the main window did not render')
  const make = (title) => window.api.createSession({ repo: ${literal(repo)}, agent: 'shell', title, baseBranch: 'main', setup: 'echo kept > kept.txt' })
  const gone = await make('Archive me')
  await make('Keep me')
  await until(async () => (await window.api.diff(gone.id)).files.some((f) => f.path === 'kept.txt'), 'the session did not write its file', 200)
  await window.api.archive(gone.id, true)
  console.log('E2E-OK archived')
  await openSettings()
  await until(() => section().textContent.includes('1 lost session found'), 'the lost worktree was not found: ' + section().textContent)
  button('Bring back', section()).click()
  await until(() => says().includes('Brought back 1'), 'Bring back said: ' + says())
  await until(() => section().textContent.includes('No lost sessions') && button('Bring back', section()).disabled, 'the list did not refresh')
  await until(async () => (await window.api.listSessions()).some((s) => s.title === 'fix login'), 'the session did not appear')
  console.log('E2E-OK brought-back')
  await until(() => section().textContent.includes('Archive me') && section().textContent.includes('1 uncommitted file'), 'the archived work is not listed: ' + section().textContent)
  button('Restore', section()).click()
  await until(() => says().includes('recovered/'), 'Restore said: ' + says())
  button('Restore', section()).click()
  await until(() => says().includes('recovered/'), 'a second Restore said: ' + says())
  console.log('E2E-OK restored')
  await until(async () => (await window.api.notices()).some((n) => n.title === 'AgentDeck found damaged files' && n.body.includes('settings.json')), 'nothing said the settings file was damaged')
  console.log('E2E-OK told')
  show()
})()`

const second = `(async () => { ${helpers}
  await openSettings()
  await until(() => section().textContent.includes('2 lost sessions found'), 'the sessions were not found: ' + section().textContent)
  button('Bring back', section()).click()
  await until(() => says().includes('Brought back 2'), 'Bring back said: ' + says())
  const list = await window.api.listSessions()
  console.log('E2E-OK rebuilt ' + list.map((s) => s.title + ':' + s.agent).sort().join(','))
  const shell = list.find((s) => s.title === 'Keep me')
  await window.api.restart(shell.id)
  await until(async () => (await window.api.listSessions()).find((s) => s.id === shell.id).status !== 'exited', 'the rebuilt session did not start')
  console.log('E2E-OK resumed')
  // And the work restored before is a branch a new session can start from.
  const s = await window.api.createSession({ repo: ${literal(repo)}, agent: 'shell', title: 'from recovered', from: (await window.api.listBranches(${literal(repo)})).find((b) => b.startsWith('recovered/')) })
  console.log('E2E-OK reopened ' + s.branch)
  show()
})()`

async function launch(driver, shot) {
  const out = []
  const child = spawn(electron, ['.'], {
    cwd: root,
    env: { ...process.env, AGENTDECK_HOME: home, AGENTDECK_SCREENSHOT: shot, AGENTDECK_SCREENSHOT_JS: driver, AGENTDECK_SCREENSHOT_DELAY: '1500', ELECTRON_ENABLE_LOGGING: '1', ELECTRON_RUN_AS_NODE: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stdout.on('data', (d) => out.push(String(d)))
  child.stderr.on('data', (d) => out.push(String(d)))
  const timer = setTimeout(() => child.kill('SIGKILL'), 120_000)
  const code = await new Promise((r) => child.on('exit', r))
  clearTimeout(timer)
  const log = out.join('')
  check(code === 0 && existsSync(shot), `the app starts and exits cleanly (exit ${code})`)
  check(!/E2E-FAIL|Uncaught|UnhandledPromiseRejection/.test(log), 'no step failed and nothing was left uncaught')
  if (!/E2E-OK/.test(log) || /E2E-FAIL|Uncaught/.test(log) || code !== 0) console.log(log.split('\n').filter((l) => /E2E|rror/.test(l)).slice(-20).join('\n'))
  return log
}

const shots = join(base, 'shots')
mkdirSync(shots)
let log = await launch(first, join(shots, '1-recovered.png'))
check(/E2E-OK brought-back/.test(log), 'a lost worktree is brought back as a session')
check(/E2E-OK restored/.test(log), 'archived work is restored from Settings')
check(/E2E-OK told/.test(log), 'the damaged settings file is reported behind the bell')
check(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')).look === 'sage', 'settings came back from the last good copy')
check(readdirSync(home).some((f) => f.startsWith('settings.json.unreadable-')), 'the damaged file was kept')
const branch = sh(repo, 'branch', '--list', 'recovered/*', '--format=%(refname:short)').trim()
check(!!branch && sh(repo, 'show', `${branch}:kept.txt`).trim() === 'kept', 'the restored branch holds the uncommitted file')

// The whole session list, and its last good copy, gone.
rmSync(join(home, 'state.json'))
rmSync(join(home, 'state.json.bak'), { force: true })
log = await launch(second, join(shots, '2-rebuilt.png'))
check(/E2E-OK rebuilt Keep me:shell,fix login:claude/.test(log), 'a lost session list is rebuilt with each session’s name and agent')
check(/E2E-OK resumed/.test(log), 'a rebuilt session starts again')
check(/E2E-OK reopened recovered\//.test(log), 'a new session opens on the restored branch')

console.log(failed ? `\n${failed} check(s) failed` : `\nall recovery checks passed (screenshots: ${shots})`)
process.exit(failed ? 1 : 0)

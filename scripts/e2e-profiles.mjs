// Profiles in the real app, clicking what a person clicks, with a stand-in `claude` that records how it was started.
// Run with `npm run e2e:profiles` (needs a display). Nothing of yours is used: its own home, data folder and repository.
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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

const base = mkdtempSync(join(tmpdir(), 'agentdeck-profiles-'))
const home = join(base, 'home')
const bin = join(base, 'bin')
const repo = join(base, 'app')
const shots = process.env.SHOTS || base
const log = join(base, 'claude.jsonl')
for (const d of [home, bin, shots]) mkdirSync(d, { recursive: true })
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' })
execFileSync('git', ['init', '-q', '-b', 'main', repo])
for (const [k, v] of [['user.name', 'e2e'], ['user.email', 'e2e@example.com'], ['commit.gpgsign', 'false']]) git('config', k, v)
writeFileSync(join(repo, 'a.txt'), 'start\n')
git('add', '-A')
git('commit', '-qm', 'start')

// A shell that reads no profile of yours, so the PATH below is what the app sees.
const shell = join(bin, 'shell')
writeFileSync(shell, '#!/bin/sh\nfor last; do :; done\nexec /bin/sh -c "$last"\n')
chmodSync(shell, 0o755)

// The stand-in: records its arguments and what is typed to it, changes a file once, then waits like an idle agent.
writeFileSync(
  join(bin, 'claude'),
  `#!${process.execPath}
const fs = require('fs')
const say = (o) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), ...o }) + '\\n')
if (process.argv.includes('--version')) { console.log('2.0.0 (Claude Code)'); process.exit(0) }
say({ args: process.argv.slice(2), env: process.env.NODE_ENV, path: process.env.PATH })
fs.writeFileSync('changed.txt', 'work ' + Date.now())
process.stdout.write('Done. I changed one file.\\r\\n> ')
process.stdin.on('data', (d) => say({ typed: String(d) }))
setInterval(() => {}, 1000)
`
)
chmodSync(join(bin, 'claude'), 0o755)

// A backup from "another computer", holding a profile to restore.
const imported = { id: 'imported-1', title: 'From a backup', instructions: 'x', model: '', agents: [], reviewer: '', mcp: '', strictMcp: false, skills: [], savers: [], allow: [], deny: [], hooks: '', env: {}, setup: '', check: 'make everything', updatedAt: '2026-01-01T00:00:00.000Z' }
const backup = join(base, 'backup.md')
writeFileSync(backup, ['---', 'format: agentdeck-lessons', 'version: 1', '---', '', '# AgentDeck lessons backup', '', '## Profiles <!-- profiles -->', '', `<!-- profile ${JSON.stringify(imported)} -->`, ''].join('\n'))

const helpers = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, what, tries = 200) => { for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await wait(150) } throw new Error('E2E-FAIL: ' + what + ' :: ' + document.body.innerText.slice(0, 600).replace(/\\n/g, ' | ')) }
  const $ = (s) => document.querySelector(s)
  const button = (t, at = document) => [...at.querySelectorAll('button')].find((e) => e.textContent.trim().replace(/\\s+/g, ' ').startsWith(t))
  const click = async (t, at) => (await until(() => button(t, at || document), 'no button ' + t)).click()
  const fill = async (sel, v) => { const el = await until(() => $(sel), 'no field ' + sel); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) }
  const tab = async (t) => (await until(() => [...document.querySelectorAll('[role=tab]')].find((e) => e.textContent.trim().startsWith(t)), 'no tab ' + t)).click()
  const dialog = () => $('[role=dialog], [role=alertdialog]')
  const openProfiles = async () => { await click('Tools'); await tab('Profiles') }
  const shot = async (name) => { console.log('E2E-SHOT ' + name); await wait(900) }
`

const first = `(async () => { ${helpers}
  await until(() => $('button[aria-label="Settings"]'), 'the window did not render')
  await openProfiles()
  await until(() => document.body.innerText.includes('No profiles yet'), 'no empty state')
  await shot('1-empty')
  await click('New profile')
  await fill('#pf-title', 'Backend')
  await fill('#pf-how', 'Write a failing test before a fix.')
  await shot('2-instructions')
  await tab('Tools')
  await click('Add a server')
  await fill('input[aria-label="Server 1 name"]', 'docs')
  await fill('input[aria-label="Server 1 command or address"]', 'npx -y docs-server')
  await shot('3-tools')
  await tab('Guardrails')
  await click('Force push')
  await click('Web access')
  await fill('#pf-check', 'test -f never-there')
  await fill('#pf-setup', 'echo ready > setup.txt')
  await fill('#pf-env', 'NODE_ENV=from-profile')
  await shot('4-guardrails')
  await click('Save profile')
  await until(() => !dialog() && $('article[aria-label="Backend"]'), 'the profile was not saved')
  await shot('5-list')
  console.log('E2E-OK created')

  // Unsaved changes are not thrown away by accident.
  await click('Edit')
  await fill('#pf-title', 'Changed')
  await click('Cancel')
  await until(() => document.body.innerText.includes('has not been saved'), 'no warning before discarding')
  await click('Discard')
  await until(() => !dialog() && $('article[aria-label="Backend"]'), 'discard did not keep the old profile')
  console.log('E2E-OK discard')

  localStorage.setItem('agentdeck.recentRepos', ${JSON.stringify(JSON.stringify([repo]))})
  await click('New session')
  localStorage.setItem('agentdeck.agent', 'claude')
  await fill('#ns-agent', 'claude')
  const view = await window.api.profiles()
  await fill('#ns-profile', view.profiles[0].id)
  await until(() => dialog().innerText.includes('Adds: instructions'), 'the picker does not say what the profile adds')
  await wait(1500)
  await shot('6-new-session')
  await wait(1500)
  await click('Start session', dialog())
  const s = await until(async () => (await window.api.listSessions())[0], 'no session')
  await until(() => document.body.innerText.includes('Profile: Backend'), 'the header does not name the profile')
  console.log('E2E-OK started ' + s.id)
  await until(async () => (await window.api.listSessions())[0].check?.state, 'the check of the profile did not run', 400)
  console.log('E2E-OK checked')
  await shot('7-session')
  // Changed afterwards: the next start uses it.
  await window.api.saveProfile({ ...view.profiles[0], instructions: 'Second version.' })
  await window.api.restart(s.id)
  await wait(3000)
  console.log('E2E-OK restarted')
})()`

const second = `(async () => { ${helpers}
  await until(() => $('button[aria-label="Settings"]'), 'the window did not render')
  const [s] = await window.api.listSessions()
  // Deleted: the session starts without it and says so.
  await openProfiles()
  await click('Delete')
  await click('Delete', await until(dialog, 'no confirmation'))
  await until(() => document.body.innerText.includes('No profiles yet'), 'it was not deleted')
  await window.api.restart(s.id)
  await until(async () => (await window.api.backlog(s.id)).includes('was deleted'), 'the session did not say its profile is gone')
  // Give the stand-in time to record how it was started before it is archived.
  await wait(3000)
  console.log('E2E-OK deleted')
  // Restored from a backup file, after reading what it runs.
  const preview = await window.api.openBackup()
  if (preview.profiles[0].commands.join() !== 'Check: make everything') throw new Error('E2E-FAIL: commands not listed ' + JSON.stringify(preview.profiles))
  await window.api.importProfiles(preview.file, ['imported-1'])
  if (!(await window.api.profiles()).profiles.some((p) => p.title === 'From a backup')) throw new Error('E2E-FAIL: not imported')
  console.log('E2E-OK imported')
  await window.api.archive(s.id, true)
  console.log('E2E-OK archived')
})()`

// The stand-in comes first on a bare PATH, so your own CLIs and shell settings are not used.
const env = { ...process.env, SHELL: shell, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, AGENTDECK_HOME: home, AGENTDECK_IMPORT_FILE: backup, AGENTDECK_SCREENSHOT_DELAY: '1500', ELECTRON_ENABLE_LOGGING: '1', ELECTRON_RUN_AS_NODE: '' }

async function launch(driver, name) {
  const out = []
  const shot = join(shots, `${name}-end.png`)
  // A throwaway data folder, and a pretend keychain so macOS never asks about yours.
  const args = ['.', `--user-data-dir=${join(base, 'electron')}`, '--use-mock-keychain', ...(process.env.SHOTS ? ['--remote-debugging-port=9339'] : [])]
  const child = spawn(electron, args, { cwd: root, env: { ...env, AGENTDECK_SCREENSHOT: shot, AGENTDECK_SCREENSHOT_JS: driver }, stdio: ['ignore', 'pipe', 'pipe'] })
  const seen = async (d) => {
    out.push(String(d))
    const m = /E2E-SHOT ([\w-]+)/.exec(String(d))
    if (m && process.env.SHOTS) await capture(join(shots, `${m[1]}.png`)).catch((e) => console.log('no screenshot:', e.message))
  }
  child.stdout.on('data', seen)
  child.stderr.on('data', seen)
  const timer = setTimeout(() => child.kill('SIGKILL'), 150_000)
  const code = await new Promise((r) => child.on('exit', r))
  clearTimeout(timer)
  const text = out.join('')
  check(code === 0, `the app starts and exits cleanly (exit ${code})`)
  const bad = /E2E-FAIL|Uncaught|UnhandledPromiseRejection/.test(text)
  check(!bad, 'no step failed and nothing was left uncaught')
  if (process.env.VERBOSE) console.log(text.split("\n").filter((l) => /E2E|rror/.test(l)).join("\n").slice(-1500))
  if (bad) console.log(text.split('\n').filter((l) => /E2E|rror/.test(l)).slice(-8).join('\n'))
  return text
}

/** A picture of the window as it is now, through the debugging port (only when SHOTS is set). */
async function capture(file) {
  const pages = await (await fetch('http://127.0.0.1:9339/json')).json()
  const ws = new WebSocket(pages.find((p) => p.type === 'page' && !p.url.includes('overview')).webSocketDebuggerUrl)
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
  const data = await new Promise((r) => {
    ws.onmessage = (e) => r(JSON.parse(e.data).result.data)
    ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot' }))
  })
  writeFileSync(file, Buffer.from(data, 'base64'))
  ws.close()
}

const starts = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
// The project is offered by New session, as after you picked it once.
writeFileSync(join(home, 'projects.json'), JSON.stringify([repo]))

const a = await launch(first, 'first')
for (const step of ['created', 'discard', 'started', 'checked', 'restarted']) check(a.includes(`E2E-OK ${step}`), step)
const runs = starts().filter((l) => l.args)
const flags = runs[0]?.args ?? []
for (const f of ['--mcp-config', '--settings', '--append-system-prompt-file']) check(flags.includes(f), `claude was started with ${f}`)
check(runs[0]?.env === 'from-profile', 'the profile’s variable reached the agent')
const run = (name) => readFileSync(join(home, 'profile-runs', readdirSync(join(home, 'profile-runs'))[0], name), 'utf8')
const settings = JSON.parse(run('settings.json'))
check(settings.permissions.deny.includes('Bash(git push --force:*)') && settings.permissions.deny.includes('WebFetch'), 'the blocked rules are in the settings file')
check(JSON.parse(run('mcp.json')).mcpServers.docs.command === 'npx', 'the MCP server is in its file')
check(run('instructions.md').includes('Second version.'), 'a restart uses the profile as it is now')
check(runs.length >= 2, 'the agent was started again')
check(existsSync(join(runs[0].cwd, 'setup.txt')), 'the profile’s setup command ran')
check(starts().some((l) => l.typed?.includes('check your profile requires failed')), 'the failing check went back to the agent')
check(execFileSync('git', ['-C', runs[0].cwd, 'status', '--porcelain']).toString().split('\n').every((l) => !/profile|settings\.json|mcp\.json/.test(l)), 'nothing of the profile is in the repository')

const before = starts().filter((l) => l.args).length
const b = await launch(second, 'second')
for (const step of ['deleted', 'imported', 'archived']) check(b.includes(`E2E-OK ${step}`), step)
const last = starts().filter((l) => l.args).slice(before).at(-1)
check(last && !last.args.includes('--settings'), 'without its profile the agent starts with no profile settings')
check(!existsSync(join(home, 'profile-runs')) || !readdirSync(join(home, 'profile-runs')).length, 'archiving removes what was written for the session')

console.log(failed ? `\n${failed} check(s) failed` : '\nall profile checks passed')
process.exit(failed ? 1 : 0)

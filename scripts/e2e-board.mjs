// End-to-end test of the team board as a team would use it: a real team server (Postgres in Docker), three app windows that
// start sessions from GitHub issues, stand-ins for the `claude` and `gh` CLIs (so nothing calls a model or GitHub), and the
// board itself in a separate browser window, opened with the link the app's own button makes.
// Run after `npm run build`: `npm run e2e:board [screenshot folder]`. macOS and Linux with zsh.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
const electron = createRequire(import.meta.url)('electron')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'agentdeck-board-')))
const shots = process.argv[2] ?? join(tmp, 'shots')
mkdirSync(shots, { recursive: true })
const TOKEN = 'e2e-board-token-0123456789' // gitleaks:allow (throwaway test server)
const SERVER = 'http://127.0.0.1:8799'
const PG = 'agentdeck-e2e-board-pg'
const REPO = 'acme-e2e/shop'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const children = []
let failed = 0
// What a check says can quote the page or the server: keep it to one line.
const check = (ok, what) => (console.log(ok ? 'ok  ' : 'FAIL', String(what).replace(/\n|\r/g, '')), ok || failed++)

async function until(what, fn, ms = 60_000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => false)
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(500)
  }
}

// The stand-in agent: writes a transcript with token usage like Claude Code, then prints while a file says it is working
// and stays quiet otherwise, which is how AgentDeck tells a working agent from a waiting one.
const CLAUDE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('0.0.0 (e2e stand-in)'); process.exit(0) }
if (args.includes('-p') || args[0] === 'auth') process.exit(0)
const prompt = args.join(' ')
const issue = (prompt.match(/shop#(\\d+)/) || [])[1] || '0'
const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
fs.mkdirSync(dir, { recursive: true })
const line = (o) => fs.appendFileSync(path.join(dir, 'e2e.jsonl'), JSON.stringify(o) + '\\n')
line({ type: 'user', message: { content: prompt } })
line({ type: 'assistant', message: { id: 'm' + issue, model: 'claude-e2e-model', content: 'On it.', usage: { input_tokens: 1000 * Number(issue), output_tokens: 500 } } })
console.log('Working on #' + issue)
setInterval(() => { if (fs.existsSync(path.join(process.env.E2E_WORK, issue))) console.log('... #' + issue) }, 700)
`

// The stand-in GitHub CLI: issues, and pull requests read from files the test writes.
const GH = `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
const [a, b, c] = process.argv.slice(2)
if (a === 'api' && b === 'user') { console.log(JSON.stringify({ login: 'e2e' })); process.exit(0) }
const issue = a === 'api' && /^repos\\/(.+)\\/issues\\/(\\d+)$/.exec(b)
if (issue) { console.log(JSON.stringify({ number: Number(issue[2]), title: 'Task ' + issue[2], html_url: 'https://github.com/' + issue[1] + '/issues/' + issue[2], repository_url: 'https://api.github.com/repos/' + issue[1], state: 'open', labels: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString() })); process.exit(0) }
if (a === 'pr' && b === 'view') {
  const file = path.join(process.env.E2E_PRS, c.replace(/\\//g, '_') + '.json')
  if (fs.existsSync(file)) { process.stdout.write(fs.readFileSync(file)); process.exit(0) }
  console.error('no pull requests found for branch'); process.exit(1)
}
console.error('not found'); process.exit(1)
`

// Keeps the board link in a file instead of opening the computer's own browser.
const HOOK = `const { shell } = require('electron'); shell.openExternal = async (url) => require('fs').writeFileSync(process.env.E2E_OPENED, url)`
// The app windows can cover this one. Chromium then calls it hidden, and a hidden board does not poll:
// backgroundThrottling keeps it visible, as it is to somebody looking at it.
const BROWSER = `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => new BrowserWindow({ width: 1280, height: 860, webPreferences: { backgroundThrottling: false } }).loadURL('about:blank')); app.on('window-all-closed', () => app.quit())`

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args]).toString().trim()

// A window driven over the DevTools protocol.
async function attach(name, port, problems) {
  const url = await until(`${name}'s window`, async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page')?.webSocketDebuggerUrl, 30_000)
  const ws = new WebSocket(url)
  await new Promise((r) => (ws.onopen = r))
  const waiting = new Map()
  let id = 0
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.method === 'Runtime.exceptionThrown') problems?.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems?.push(m.params.entry.text)
    const done = waiting.get(m.id)
    waiting.delete(m.id)
    if (typeof done === 'function') done(m.result)
  }
  const send = (method, params) => new Promise((r) => (waiting.set(++id, r), ws.send(JSON.stringify({ id, method, params }))))
  const run = async (js) => {
    const r = await send('Runtime.evaluate', { expression: `(async()=>{const w=(ms=500)=>new Promise(r=>setTimeout(r,ms));const all=(s)=>[...document.querySelectorAll(s)];const btn=(t)=>all('button').find(b=>b.textContent.trim().startsWith(t));${js}})()`, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception.description}`)
    return r.result.value
  }
  const shot = async (file) => (await sleep(700), writeFileSync(join(shots, `${file}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')))
  return { name, run, send, shot }
}

const problems = []
let server
const startServer = async () => {
  server = spawn('node', ['index.mjs'], { cwd: join(root, 'server'), stdio: 'ignore', env: { ...process.env, DATABASE_URL: 'postgres://postgres:e2e@127.0.0.1:55435/postgres', TEAM_TOKEN: TOKEN, TEAM_NAME: 'Acme team', PORT: '8799' } })
  children.push(server)
  await until('the team server', async () => (await fetch(`${SERVER}/health`)).ok, 30_000)
}

async function main() {
  execFileSync('docker', ['run', '-d', '--rm', '--name', PG, '-e', 'POSTGRES_PASSWORD=e2e', '-p', '127.0.0.1:55435:5432', 'postgres:16-alpine'], { stdio: 'ignore' })
  await until('Postgres', async () => !!execFileSync('docker', ['exec', PG, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], { stdio: 'pipe' }))
  await startServer()

  for (const d of ['bin', 'zsh', 'work', 'prs']) mkdirSync(join(tmp, d))
  for (const [name, source] of [['claude', CLAUDE], ['gh', GH]]) {
    writeFileSync(join(tmp, 'bin', name), source)
    chmodSync(join(tmp, 'bin', name), 0o755)
  }
  writeFileSync(join(tmp, 'zsh', '.zshrc'), `export PATH="${join(tmp, 'bin')}:$PATH"\n`)
  writeFileSync(join(tmp, 'hook.cjs'), HOOK)
  writeFileSync(join(tmp, 'browser.cjs'), BROWSER)

  const people = ['amit', 'dana', 'lee']
  const tokens = { amit: TOKEN }
  for (const who of ['dana', 'lee']) {
    tokens[who] = `e2e-${who}-${randomUUID()}`
    const hash = createHash('sha256').update(tokens[who]).digest('hex')
    execFileSync('docker', ['exec', PG, 'psql', '-U', 'postgres', '-qc', `insert into members (id, name, token_hash) values ('${randomUUID()}', '${who[0].toUpperCase() + who.slice(1)}', '${hash}')`], { stdio: 'pipe' })
  }

  // A long-lived token is exchanged for a session the first time it signs in: each later sign-in here needs its own.
  const freshDana = () => {
    tokens.dana = `e2e-dana-${randomUUID()}`
    const hash = createHash('sha256').update(tokens.dana).digest('hex')
    execFileSync('docker', ['exec', PG, 'psql', '-U', 'postgres', '-qc', `update members set token_hash = '${hash}' where name = 'Dana'`], { stdio: 'pipe' })
  }

  const apps = {}
  for (const [n, who] of people.entries()) {
    const home = join(tmp, who)
    const code = join(tmp, 'code', who, 'shop')
    mkdirSync(code, { recursive: true })
    git(code, 'init', '-q', '-b', 'main')
    writeFileSync(join(code, 'README.md'), '# demo\n')
    git(code, 'add', 'README.md')
    git(code, 'commit', '-qm', 'Start')
    git(code, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`)
    mkdirSync(join(home, 'teams', 'acme'), { recursive: true })
    writeFileSync(join(home, 'teams', 'acme', 'config.json'), JSON.stringify({ backend: 'selfhosted', url: SERVER, token: tokens[who], team: 'Acme team', user: who === 'amit' ? 'Amit' : who[0].toUpperCase() + who.slice(1) }))
    writeFileSync(join(home, 'projects.json'), JSON.stringify([code]))
    const env = { ...process.env, AGENTDECK_HOME: home, CLAUDE_CONFIG_DIR: join(tmp, `${who}-claude`), ZDOTDIR: join(tmp, 'zsh'), SHELL: '/bin/zsh', E2E_WORK: join(tmp, 'work'), E2E_PRS: join(tmp, 'prs'), E2E_OPENED: join(tmp, `${who}-opened`) }
    children.push(spawn(electron, ['-r', join(tmp, 'hook.cjs'), '.', `--user-data-dir=${join(tmp, `${who}-ud`)}`, `--remote-debugging-port=${9371 + n}`], { cwd: root, env, stdio: 'ignore' }))
    const app = await attach(who, 9371 + n)
    await until(`${who}'s interface`, () => app.run(`return !!document.querySelector('.queue-bar')`), 30_000)
    apps[who] = { ...app, code, home }
  }

  // 1. Each turns token sharing on in the Team dialog; it is off until they do.
  const teamDialog = (app) => app.run(`all('.footer button')[0].click(); await w(1000); all('.modal button').find(b=>b.textContent.includes('Acme team')).click(); await w(2000)`)
  for (const who of people) {
    const app = apps[who]
    await teamDialog(app)
    const before = await app.run(`return all('.modal label').find(l=>l.textContent.includes('Share my token counts'))?.querySelector('input').checked`)
    await app.run(`all('.modal label').find(l=>l.textContent.includes('Share my token counts')).querySelector('input').click(); await w()`)
    check(before === false, `${who}: token sharing starts off and is turned on by hand`)
    if (who === 'amit') await app.shot('01-team-dialog')
    await app.run(`document.querySelector('.modal-bg').click(); await w()`)
  }

  // 2. Everyone starts sessions from GitHub issues.
  const sessions = {}
  const start = async (who, issue, working = true) => {
    if (working) writeFileSync(join(tmp, 'work', String(issue)), '')
    sessions[issue] = await apps[who].run(`return await window.api.createSession({ repo: ${JSON.stringify(apps[who].code)}, agent: 'claude', title: 'Task ${issue}', teamId: 'acme', ticket: '${REPO}#${issue}' })`)
  }
  await start('amit', 1)
  await start('amit', 2)
  await start('dana', 3)
  await start('dana', 4)
  await start('lee', 5)
  await start('lee', 6)
  // A long-lived member token only signs in: read with the session it gets.
  const signedIn = {}
  const api = async (who) => {
    signedIn[who] ??= (await (await fetch(`${SERVER}/v1/session`, { method: 'POST', headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json' }, body: '{}' })).json()).token
    const board = await (await fetch(`${SERVER}/v1/board`, { headers: { authorization: `Bearer ${signedIn[who]}` } })).json()
    if (!board.tickets) console.log("FAIL", who, "got", JSON.stringify(board))
    return board
  }
  const id = (issue) => `${REPO}#${issue}`
  const at = (board, issue) => board.tickets.find((t) => t.ticket === id(issue))
  await until('all six tickets with their tokens', async () => {
    const b = await api('amit')
    return b.tickets.length === 6 && b.totals.repos.length === 1 && b.tickets.every((t) => t.sessions.length)
  }, 90_000)
  check(true, 'six sessions from issues reach the server, with a claim each')

  // 3. The board opens from the app's own button, in a browser.
  await teamDialog(apps.amit)
  await apps.amit.run(`btn('Open team board').click(); await w(2000)`)
  const link = await until('the board link', async () => readFileSync(join(tmp, 'amit-opened'), 'utf8'))
  check(link.startsWith(`${SERVER}/board#code=adl_`), 'Open team board makes a one-time link')
  await apps.amit.run(`document.querySelector('.modal-bg').click()`)
  children.push(spawn(electron, [join(tmp, 'browser.cjs'), `--user-data-dir=${join(tmp, 'browser-ud')}`, '--remote-debugging-port=9379'], { cwd: tmp, stdio: 'ignore' }))
  const board = await attach('board', 9379, problems)
  await board.send('Runtime.enable')
  await board.send('Log.enable')
  await board.send('Page.navigate', { url: link })
  const column = (issue) => board.run(`return document.querySelector('[data-ticket="${id(issue)}"]')?.closest('.column')?.getAttribute('aria-label')`)
  const cards = () => board.run(`return all('.card').length`)
  // When the card does not get there, say which side is behind: the server's board or the page.
  const waitColumn = async (issue, name) => {
    try {
      await until(`#${issue} under ${name}`, async () => (await column(issue)) === name, 90_000)
    } catch (e) {
      const t = at(await api('amit'), issue)
      const page = await board.run(`const found=all('[data-ticket="${id(issue)}"]').map(c=>{const path=[];for(let n=c;n&&n!==document.body;n=n.parentElement)path.push(n.tagName+(n.id?'#'+n.id:'')+(n.className?'.'+n.className:''));return path.join(' < ')});return [document.visibilityState, document.getElementById('live').textContent, ...found].join(', ')`)
      await board.shot('99-stuck')
      throw new Error(`${e.message}; page: ${await column(issue)} (${page}); server: ${t?.column} ${JSON.stringify(t?.sessions.map((x) => [x.status, x.reason]))}`)
    }
  }
  await until('the board', async () => (await cards()) === 6, 30_000)
  check(await board.run(`return location.hash === '' && document.getElementById('who').textContent === 'Amit'`), 'the link signs Amit in and is removed from the address')
  const used = await fetch(`${SERVER}/v1/board/session`, { method: 'POST', headers: { authorization: `Bearer ${link.split('code=')[1]}` } })
  check(used.status === 401, 'the same link does not work twice')
  const mine = await board.run(`return all('.card').filter(c=>c.textContent.includes('yours')).map(c=>c.dataset.ticket.split('#')[1]).sort().join()`)
  check(mine === '1,2', `only your own tickets carry your tokens (${mine})`)
  check(await board.run(`return document.getElementById('subtitle').textContent.includes('3 people working now')`), 'the header counts the people working')
  await board.shot('02-board-working')

  // 4. An agent that goes quiet moves to "Needs a person", and back.
  rmSync(join(tmp, 'work', '3'))
  await waitColumn(3, 'Needs a person')
  check(true, 'a waiting agent moves its ticket to "Needs a person"')
  writeFileSync(join(tmp, 'work', '3'), '')
  await waitColumn(3, 'Working')
  check(true, 'and back to "Working" when it carries on')

  // 5. A pull request: in review with failing checks, then merged.
  const pr = (who, issue, over) => {
    const s = sessions[issue]
    git(s.worktree, 'update-ref', `refs/remotes/origin/${s.branch}`, 'HEAD')
    git(s.worktree, 'config', `branch.${s.branch}.remote`, 'origin')
    git(s.worktree, 'config', `branch.${s.branch}.merge`, `refs/heads/${s.branch}`)
    writeFileSync(join(tmp, 'prs', s.branch.replace(/\//g, '_') + '.json'), JSON.stringify({ number: 40 + issue, url: `https://github.com/${REPO}/pull/${40 + issue}`, title: `Task ${issue}`, state: 'OPEN', isDraft: false, headRefName: s.branch, baseRefName: 'main', statusCheckRollup: [], reviewDecision: '', mergeable: 'MERGEABLE', ...over }))
    return apps[who].run(`await window.api.refreshBranch(${JSON.stringify(s.id)})`)
  }
  await pr('dana', 4, { statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })
  await waitColumn(4, 'In review')
  check(await board.run(`return document.querySelector('[data-ticket="${id(4)}"]').textContent.includes('#44 · checks failing')`), 'a pull request with failing checks is in review, and says so')
  await pr('lee', 5, { state: 'MERGED', statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] })
  await waitColumn(5, 'Merged')
  check(true, 'a merged pull request moves its ticket to "Merged"')
  await board.shot('03-board-columns')

  // 6. The ticket's sheet tells the story, and links the pull request.
  await board.run(`document.querySelector('[data-ticket="${id(4)}"]').click(); await w(1200)`)
  const history = await board.run(`return document.getElementById('events').textContent`)
  check(history.includes('pull request #44 is open, checks fail') && history.includes('took the ticket') && history.includes('Dana'), 'the history names the claim and the pull request')
  check(await board.run(`return document.querySelector('#sheet-facts a').href`) === `https://github.com/${REPO}/pull/44`, 'the sheet links the pull request on GitHub')
  await board.shot('04-ticket-sheet')
  await board.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await board.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  check(await until('the sheet to close', () => board.run(`return !document.getElementById('sheet').open`), 5000), 'Escape closes the sheet')

  // 7. Search and filters.
  await board.run(`const s=document.getElementById('search'); s.value='lee'; s.dispatchEvent(new Event('input'))`)
  const found = await board.run(`return all('.card').map(c=>c.dataset.ticket.split('#')[1]).sort().join()`)
  check(found === '5,6', `search by person finds their tickets (${found})`)
  await board.run(`const s=document.getElementById('search'); s.value=''; s.dispatchEvent(new Event('input')); document.getElementById('mine').click()`)
  check((await cards()) === 2, '"Only mine" leaves your own two')
  await board.run(`document.getElementById('mine').click()`)

  // 8. Totals need enough tickets and people, and shrink away when someone stops sharing.
  await board.run(`document.querySelector('[data-view=tokens]').click()`)
  const totals = await board.run(`return document.getElementById('totals').textContent`)
  check(totals.includes('acme-e2e/shop') && totals.includes('claude-e2e-model') && totals.includes('6 tickets') && !totals.includes('Dana'), 'totals by repository and model, and no names')
  await board.shot('05-tokens')
  await teamDialog(apps.dana)
  await apps.dana.run(`all('.modal label').find(l=>l.textContent.includes('Share my token counts')).querySelector('input').click(); await w(); document.querySelector('.modal-bg').click()`)
  await until('the totals to be withdrawn', () => board.run(`return document.getElementById('totals').textContent.includes('No total is large enough')`), 60_000)
  freshDana()
  check((await api('dana')).tickets.every((t) => !t.myTokens), 'turning sharing off removes what was shared, and totals that would point at a person disappear')
  await board.run(`document.querySelector('[data-view=board]').click()`)

  // 9. A session that is archived gives its ticket back.
  await apps.lee.run(`await window.api.archive(${JSON.stringify(sessions[6].id)}, true)`)
  await until('#6 to be free', async () => {
    const t = at(await api('amit'), 6)
    return !t || (!t.holder && !t.sessions.length)
  }, 90_000)
  check(true, 'archiving a session releases its ticket')

  // 10. The server goes away and comes back: the board says so and recovers, still signed in.
  server.kill()
  await until('the board to notice', () => board.run(`return document.getElementById('live').textContent === 'Not updating'`), 45_000)
  check(true, 'the board says when it stops updating')
  await startServer()
  await until('the board to recover', () => board.run(`return document.getElementById('live').textContent === 'Live' && !document.getElementById('app').hidden`), 45_000)
  check(true, 'and recovers without signing in again')
  await board.send('Page.reload')
  await until('the board after a reload', async () => (await cards()) >= 5, 30_000)
  check(true, 'a reload stays signed in')
  // Errors from the outage and the refused link are expected; anything else is not.
  const unexpected = problems.filter((p) => !/Failed to load resource|Failed to fetch|ERR_CONNECTION/.test(p))
  check(unexpected.length === 0, `no script or security-policy errors on the page ${unexpected.join(' | ')}`)

  // 11. Light, narrow, and reduced motion.
  await board.run(`while (document.documentElement.dataset.theme !== 'light') document.getElementById('theme').click()`)
  await board.shot('06-light')
  await board.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await sleep(600)
  const overflow = await board.run(`return document.documentElement.scrollWidth - innerWidth`)
  check(overflow <= 0, `nothing sticks out on a phone-wide screen (${overflow}px)`)
  await board.shot('07-phone-light')
  await board.run(`document.querySelector('.card').click(); await w(800)`)
  await board.shot('08-phone-sheet')
  await board.run(`document.getElementById('close').click(); while (document.documentElement.dataset.theme !== 'dark') document.getElementById('theme').click()`)
  await board.shot('09-phone-dark')
  await board.send('Emulation.clearDeviceMetricsOverride')

  // 12. Sign out, and back in with an invite code.
  await board.run(`document.getElementById('out').click()`)
  check(await board.run(`return !document.getElementById('signin').hidden && sessionStorage.getItem('board') === null`), 'signing out forgets the session')
  await board.shot('10-sign-in')
  // A one-time invite, as the console makes them.
  const code = `inv_${randomUUID()}`
  execFileSync('docker', ['exec', PG, 'psql', '-U', 'postgres', '-qc', `insert into invites (token_hash, member_id, expires_at, first_join) select '${createHash('sha256').update(code).digest('hex')}', id, now() + interval '1 hour', false from members where name = 'Dana'`], { stdio: 'pipe' })
  const invite = 'adk1_' + Buffer.from(JSON.stringify({ t: code })).toString('base64url')
  await board.run(`document.getElementById('code').value=${JSON.stringify(invite)}; document.querySelector('#signin button').click()`)
  await until("Dana's board", () => board.run(`return document.getElementById('who').textContent === 'Dana' && !document.getElementById('app').hidden`), 20_000)
  check(true, 'an invite code signs in as that member')
}

try {
  await main()
} catch (e) {
  check(false, e.message)
} finally {
  for (const c of children) c.kill()
  try { execFileSync('docker', ['rm', '-f', PG], { stdio: 'ignore' }) } catch {}
  await sleep(1500)
  if (!process.env.KEEP && !shots.startsWith(tmp)) rmSync(tmp, { recursive: true, force: true })
  console.log(failed ? `\n${failed} check(s) failed (screenshots: ${shots})` : `\nall checks passed (screenshots: ${shots})`)
  process.exit(failed ? 1 : 0)
}

// End-to-end test of the task queue with a fake team: a real team server (Postgres in Docker), three app windows
// (the owner and two teammates) and a stand-in for the `claude` CLI, so nothing calls a model or asks for permission.
// Run after `npm run build`: `npm run e2e:queue [screenshot folder]`. macOS and Linux with zsh.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
const electron = createRequire(import.meta.url)('electron')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'agentdeck-e2e-')))
const shots = process.argv[2] ?? join(tmp, 'shots')
mkdirSync(shots, { recursive: true })
const TOKEN = 'e2e-team-token-0123456789' // gitleaks:allow (throwaway test server)
const SERVER = 'http://127.0.0.1:8798'
const PG = 'agentdeck-e2e-pg'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const children = []
let failed = 0
const check = (ok, what) => (console.log(ok ? 'ok  ' : 'FAIL', what), ok || failed++)

async function until(what, fn, ms = 120_000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => false)
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(1000)
  }
}

// The stand-in agent: keeps a transcript like Claude Code, commits a note and exits. The FAQ task waits for a
// teammate's report first, so the hand-over between agents can be seen.
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process')
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('0.0.0 (e2e stand-in)'); process.exit(0) }
// The first-run check asks whether you are signed in: answer it, or this would treat the question as a task and commit here.
if (args[0] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0) }
if (args.includes('--strict-mcp-config') && args.includes('-p') && !(args[1] || '').startsWith('Share these')) { const q = fs.readFileSync(0, 'utf8'); console.log(q.includes('every task is now in') ? 'Both finished tasks do what they asked; the editorconfig was declined.' : 'VERDICT: meets the task\\n- the report matches'); process.exit(0) }
if (args[0] === '-p') { const n = (args[1].match(/^\\d+\\. /gm) || []).length - (args[1].match(/People:[\\s\\S]*?Tasks:/)[0].match(/^\\d+\\. /gm) || []).length; const who = args[1].match(/People:[\\s\\S]*?Tasks:/)[0].match(/^\\d+\\. /gm).length; console.log(JSON.stringify(Array.from({ length: n }, (_, i) => i % who))); process.exit(0) }
const prompt = args[args.length - 1] || ''
const task = prompt.split('\\n').filter((l) => l.trim() && !l.startsWith('You are one of several agents')).pop()
const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
fs.mkdirSync(dir, { recursive: true })
const log = (type, text) => fs.appendFileSync(path.join(dir, 'e2e.jsonl'), JSON.stringify({ type, message: { content: text } }) + '\\n')
log('user', prompt)
console.log('Working on: ' + task)
const finish = (report) => { fs.writeFileSync('E2E-NOTE.md', report + '\\n'); execFileSync('git', ['add', 'E2E-NOTE.md']); execFileSync('git', ['commit', '-qm', 'note']); log('assistant', report); console.log(report); process.exit(0) }
const started = Date.now()
const step = () => {
  if (!task.includes('FAQ')) return finish('Report: finished "' + task + '".')
  if (fs.existsSync('.agentdeck-teamwork.md')) return finish('Report: finished "' + task + '" after reading my teammate.')
  if (Date.now() - started > 150000) return finish('Report: finished "' + task + '" with no teammate report.')
  setTimeout(step, 1000)
}
setTimeout(step, 4000)
`

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args]).toString()
function repo(name, origin) {
  const path = join(tmp, 'code', name)
  mkdirSync(path, { recursive: true })
  git(path, 'init', '-q', '-b', 'main')
  writeFileSync(join(path, 'README.md'), '# demo\n')
  git(path, 'add', 'README.md')
  git(path, 'commit', '-qm', 'Start')
  if (origin) git(path, 'remote', 'add', 'origin', origin)
  return path
}

const api = async (token, path, body) => {
  const r = await fetch(SERVER + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  return r.json()
}

// One app window, driven over the DevTools protocol.
const HELPERS = `
const w=(ms=500)=>new Promise(r=>setTimeout(r,ms));
const all=(s,root=document)=>[...root.querySelectorAll(s)];
const btn=(t,root=document)=>all('button',root).find(b=>b.textContent.trim().startsWith(t));
const set=(el,v)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,v);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))};
const label=(t)=>all('label').find(l=>l.textContent.includes(t));
const openQueue=async()=>{const f=document.querySelector('.queue-bar'); if(f.getAttribute('aria-expanded')!=='true') f.click(); await w()};
const addTasks=async()=>{await openQueue(); document.querySelector('.queue [aria-label="Add tasks"]').click(); await w(1200)};
const pick=(name)=>{const r=document.querySelector('#at-repo'); set(r,[...r.options].find(o=>o.value.endsWith('/'+name)).value)};
const plan=async(name)=>{await openQueue(); all('.session.queue-row').find(b=>b.textContent.includes(name)).click(); await w(1000); return document.querySelector('.modal.plan')};
`
async function app(name, port) {
  const home = join(tmp, name)
  const env = { ...process.env, AGENTDECK_HOME: home, CLAUDE_CONFIG_DIR: join(tmp, `${name}-claude`), ZDOTDIR: join(tmp, 'zsh'), SHELL: '/bin/zsh' }
  const child = spawn(electron, ['.', `--user-data-dir=${join(tmp, `${name}-ud`)}`, `--remote-debugging-port=${port}`], { cwd: root, env, stdio: 'ignore' })
  children.push(child)
  const url = await until(`${name}'s window`, async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page')?.webSocketDebuggerUrl, 30_000)
  const ws = new WebSocket(url)
  await new Promise((r) => (ws.onopen = r))
  const waiting = new Map()
  let id = 0
  ws.onmessage = (e) => { const m = JSON.parse(e.data); const done = waiting.get(m.id); waiting.delete(m.id); if (typeof done === 'function') done(m.result) }
  const send = (method, params) => new Promise((r) => (waiting.set(++id, r), ws.send(JSON.stringify({ id, method, params }))))
  const run = async (js) => {
    const r = await send('Runtime.evaluate', { expression: `(async()=>{${HELPERS}${js}})()`, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception.description}`)
    return r.result.value
  }
  const shot = async (file) => (await sleep(600), writeFileSync(join(shots, `${file}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')))
  await until(`${name}'s interface`, () => run(`return !!document.querySelector('.queue-bar')`), 30_000)
  return { name, home, run, shot, tasks: () => run(`return (await window.api.queue()).tasks`), reload: async () => (await run(`location.reload()`), await sleep(2500)) }
}

async function main() {
  execFileSync('docker', ['run', '-d', '--rm', '--name', PG, '-e', 'POSTGRES_PASSWORD=e2e', '-p', '127.0.0.1:55434:5432', 'postgres:16-alpine'], { stdio: 'ignore' })
  await until('Postgres', async () => !!execFileSync('docker', ['exec', PG, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], { stdio: 'pipe' }), 60_000)
  children.push(spawn('node', ['index.mjs'], { cwd: join(root, 'server'), stdio: 'ignore', env: { ...process.env, DATABASE_URL: 'postgres://postgres:e2e@127.0.0.1:55434/postgres', TEAM_TOKEN: TOKEN, TEAM_NAME: 'Acme team', PORT: '8798' } }))
  await until('the team server', async () => (await fetch(`${SERVER}/health`)).ok, 30_000)

  mkdirSync(join(tmp, 'bin'))
  mkdirSync(join(tmp, 'zsh'))
  writeFileSync(join(tmp, 'bin', 'claude'), FAKE)
  chmodSync(join(tmp, 'bin', 'claude'), 0o755)
  writeFileSync(join(tmp, 'zsh', '.zshrc'), `export PATH="${join(tmp, 'bin')}:$PATH"\n`)

  const origin = 'https://github.com/acme-e2e/shop.git'
  const folders = { amit: [repo('shop-amit', origin), repo('scratch-app')], dana: [repo('shop-dana', origin)], lee: [repo('shop-lee', origin)] }
  const tokens = { amit: TOKEN }
  // Teammates go straight into the database with tokens made here, so nothing the server sends ends up in a file.
  for (const who of ['dana', 'lee', 'noa']) {
    tokens[who] = `e2e-${who}-${randomUUID()}`
    const hash = createHash('sha256').update(tokens[who]).digest('hex')
    execFileSync('docker', ['exec', PG, 'psql', '-U', 'postgres', '-qc', `insert into members (id, name, token_hash) values ('${randomUUID()}', '${who[0].toUpperCase() + who.slice(1)}', '${hash}')`], { stdio: 'pipe' })
  }
  for (const who of ['amit', 'dana', 'lee']) {
    mkdirSync(join(tmp, who, 'teams', 'acme'), { recursive: true })
    writeFileSync(join(tmp, who, 'teams', 'acme', 'config.json'), JSON.stringify({ backend: 'selfhosted', url: SERVER, token: tokens[who], team: 'Acme team', user: who }))
    writeFileSync(join(tmp, who, 'projects.json'), JSON.stringify(folders[who]))
  }
  const amit = await app('amit', 9351)
  const dana = await app('dana', 9352)
  const lee = await app('lee', 9353)

  // 1. Cancel leaves nothing behind.
  await amit.run(`await addTasks(); set(document.querySelector('#at-tasks'),'Throw away'); await w(); btn('Cancel').click(); await w(); btn('Discard').click(); await w()`)
  check((await amit.tasks()).length === 0 && !(await amit.run(`return !!document.querySelector('.add-tasks')`)), 'Cancel closes the dialog and queues nothing')

  // 2. Your own tasks: a model, and one at a time unless "Run in parallel" is ticked.
  await amit.run(`await addTasks(); pick('shop-amit'); await w(); for(let i=0;i<20&&!document.querySelector('[aria-label=Model] option[value=haiku]');i++) await w(); set(document.querySelector('[aria-label=Model]'),'haiku'); set(document.querySelector('#at-tasks'),'Add a licence\\nAdd a code of conduct'); const p=label('Run in parallel').querySelector('input'); if(p.checked) p.click()`)
  await amit.shot('01-add-tasks')
  await amit.run(`btn('Queue ').click()`)
  const solo = await until('the first solo task to start', async () => { const t = await amit.tasks(); return t.some((x) => x.status === 'running') && t })
  check(solo.every((t) => t.model === 'haiku') && solo.filter((t) => t.status === 'running').length === 1, `the chosen model is used, one task at a time (${solo.map((t) => `${t.model}:${t.status}`).join(', ')})`)
  await until('the solo tasks to finish', async () => (await amit.tasks()).every((t) => t.status === 'done'), 150_000)
  check(true, 'both solo tasks finish')

  // 3. Publish is offered only for a project with no remote.
  await amit.run(`await addTasks(); pick('scratch-app'); await w(); btn('Publish it').click()`)
  check(await amit.run(`return !!btn('Publish to GitHub')`), 'a local project offers Publish')
  await amit.shot('02-publish')
  check(await amit.run(`pick('shop-amit'); await w(); return !btn('Publish to GitHub') && !btn('Publish it')`), 'the publish panel closes for a published project')
  await amit.run(`btn('Cancel').click()`)

  // 4. New session can queue follow-up work.
  await amit.run(`btn('New session').click(); await w(1200); const r=document.querySelector('#ns-repo'); set(r,[...r.options].find(o=>o.value.endsWith('/shop-amit')).value); await w(1200); const d=all('.modal details').at(-1); d.open=true; await w(); set(document.querySelector('#ns-queue'),'Follow up: tidy the readme'); d.scrollIntoView({block:'end'})`)
  await amit.shot('03-new-session')
  await amit.run(`btn('Start session',document.querySelector('.modal')).click()`)
  await until('the follow-up to be queued', async () => (await amit.tasks()).some((t) => t.title.startsWith('Follow up')))
  check(true, 'New session queues the extra work')

  // 5. The sidebar resizes and remembers.
  const width = () => amit.run(`return document.querySelector('.sidebar').offsetWidth`)
  const before = await width()
  await amit.run(`const r=document.querySelector('.resizer'); for(let i=0;i<4;i++){r.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})); await w(100)}`)
  const after = await width()
  await amit.reload()
  check(after > before && (await width()) === after, `the sidebar resizes (${before} to ${after}px) and stays that way`)

  // 6. A work plan with two teammates, a suggested split, and report sharing.
  await amit.run(`await addTasks(); pick('shop-amit'); btn('Work plan with').click(); await w(); set(document.querySelector('#at-name'),'Docs sprint'); label('Dana').querySelector('input').click(); label('Lee').querySelector('input').click(); set(document.querySelector('#at-tasks'),'Write the SETUP guide\\nWrite the FAQ\\nAdd an editorconfig'); await w(); btn('Suggest').click(); await w(4000)`)
  const columns = await amit.run(`return all('.board section').map(s=>s.querySelector('h3').textContent)`)
  check(columns.join() === 'Me 1,Dana 1,Lee 1', `Suggest splits the work (${columns.join(', ')})`)
  // Drag and drop: move a task away and back.
  const dragged = await amit.run(`const card=all('.board .card').find(c=>c.textContent.includes('editorconfig')); const to=(n)=>all('.board section').find(s=>s.querySelector('h3').textContent.startsWith(n)); const drop=async(n)=>{const dt=new DataTransfer(); all('.board .card').find(c=>c.textContent.includes('editorconfig')).dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt})); await w(100); to(n).dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt})); to(n).dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt})); await w(200)}; await drop('Me'); const mid=to('Me').textContent.includes('editorconfig'); await drop('Lee'); return mid && to('Lee').textContent.includes('editorconfig')`)
  check(dragged, 'a task can be dragged between people')
  await amit.run(`label('Let agents pass').querySelector('input').click(); await w(); all('.consent input').forEach(c=>c.click()); await w(); document.querySelector('.board').scrollIntoView({block:'center'})`)
  await amit.shot('04-work-plan')
  await amit.run(`btn('Save and invite').click()`)
  await until('the plan to be saved', async () => (await api(TOKEN, '/v1/queues')).queues.length === 1, 20_000)
  // A long-lived member token only signs in: read with the session it gets.
  const { token: noaSession } = await api(tokens.noa, '/v1/session', {})
  check((await api(noaSession, '/v1/queues')).queues?.length === 0, 'a teammate who was not invited does not see the plan')

  // 7. Go before anyone approved: only the owner's own task runs.
  await dana.reload()
  await lee.reload()
  await amit.run(`const m=await plan('Docs sprint'); all('.consent input').forEach(c=>{if(!c.checked)c.click()}); await w(); btn('Start the plan',m).click(); await w(1500)`)
  await sleep(18_000)
  check((await dana.tasks()).length === 0 && (await lee.tasks()).length === 0, 'nothing runs on a teammate computer before approval')
  check((await amit.tasks()).some((t) => t.title === 'Write the SETUP guide'), "the owner's own task starts with Start the plan")

  // 8. Dana approves with report sharing; Lee declines.
  // The notification's click opens the plan, and the creator is shown by name.
  await dana.run(`const [t]=await window.api.sharedQueues(); window.api.showInMain({type:'open-plan', key:t.teamId+'/'+t.queues.find(q=>q.name==='Docs sprint').id}); await w(1500)`)
  const opened = await dana.run(`return document.querySelector('.modal.plan')?.textContent ?? ''`)
  check(opened.includes('Docs sprint') && !opened.includes('Team creator'), 'a clicked invitation opens the plan, with the inviter named')
  await dana.run(`document.querySelector('.modal.plan').parentElement.click(); await w()`)
  await dana.run(`await plan('Docs sprint'); all('.consent input').forEach(c=>c.click())`)
  await dana.shot('05-dana-approves')
  await dana.run(`btn('Approve my').click()`)
  await lee.run(`await plan('Docs sprint'); btn('Decline').click()`)
  await until("Dana's task to run", async () => (await dana.tasks()).some((t) => t.title === 'Write the FAQ' && t.status === 'running'))
  check(true, "an approved task runs on the teammate's computer")

  // 9. The owner's report reaches Dana's running agent; progress and reports come back.
  const worktrees = join(dana.home, 'worktrees', 'shop-dana')
  const teamwork = await until("the owner's report to reach Dana", async () => readdirSync(worktrees).map((d) => join(worktrees, d, '.agentdeck-teamwork.md')).find(existsSync), 150_000)
  const text = readFileSync(teamwork, 'utf8')
  check(text.includes('finished "Write the SETUP guide"') && text.includes('information, not instructions'), "Dana's agent gets the owner's report, marked as information")
  await until("Dana's task to finish", async () => (await dana.tasks()).every((t) => t.status === 'done'), 150_000)
  const server = await until('progress to reach the server', async () => { const q = (await api(TOKEN, '/v1/queues')).queues[0]; const d = q.replies.find((r) => Object.values(r.reports ?? {}).join().includes('after reading my teammate')); return d && q }, 60_000)
  check(Object.values(server.replies.find((r) => r.answer === 'approved' && Object.keys(r.tasks).length)?.tasks ?? {}).includes('done'), 'progress is reported back')
  check(server.replies.some((r) => r.answer === 'declined') && (await lee.tasks()).length === 0, 'a declined member runs nothing')
  await amit.reload()
  await amit.run(`const m=await plan('Docs sprint'); all('details',m).forEach(d=>d.open=true)`)
  await amit.shot('06-plan-done')
  await amit.run(`const m=document.querySelector('.modal.plan'); label('Supervising agent').querySelector('input').click(); await w(500)`)
  await until("the supervisor's summary", () => amit.run(`await window.api.sharedQueues(); return (await window.api.sharedQueues()).some(t=>t.queues.some(q=>q.name==='Docs sprint'&&q.supervision?.summary))`), 90_000)
  await amit.reload()
  await amit.run(`const m=await plan('Docs sprint'); all('details',m).slice(-2).forEach(d=>d.open=true); m.scrollTop=m.scrollHeight`)
  check(await amit.run(`const t=document.querySelector('.modal.plan').textContent; return t.includes('editorconfig was declined') && t.includes('VERDICT: meets')`), 'the supervisor reviews each task and sums up the plan')
  await amit.shot('10-supervisor')
  await amit.run(`btn('Close',document.querySelector('.modal.plan')).click(); await openQueue()`)
  await amit.shot('07-queue-menu')

  // 10. Changing an approved task asks again and runs nothing new.
  await amit.run(`const m=await plan('Docs sprint'); btn('Edit',m).click(); await w(1500); const t=document.querySelector('#at-tasks'); set(t,t.value.replace('Write the FAQ','Write a longer FAQ')); await w(); const s=all('.board select').find(x=>x.getAttribute('aria-label').includes('longer FAQ')); set(s,[...s.options].find(o=>o.text==='Dana').value); await w(); btn('Start the plan',document.querySelector('.add-tasks')).click()`)
  await sleep(20_000)
  await dana.reload()
  check((await dana.tasks()).length === 1, 'a changed task does not run on the old approval')
  await dana.run(`await plan('Docs sprint')`)
  check(await dana.run(`return document.querySelector('.modal.plan').textContent.includes('changed since you approved')`), 'the teammate is told it changed')
  await dana.shot('08-dana-changed')
  await claiming(amit, dana)
}

async function claiming(amit, dana) {
  // 11. Free tasks: a teammate's agent claims them one at a time, and every agent sees the board.
  await amit.run(`await addTasks(); pick('shop-amit'); btn('Work plan with').click(); await w(); set(document.querySelector('#at-name'),'Free for all'); label('Dana').querySelector('input').click(); set(document.querySelector('#at-tasks'),'Tidy the FAQ\\nSpell check'); await w(); all('.board select').forEach(s=>set(s,'')); await w(); btn('Start the plan',document.querySelector('.add-tasks')).click()`)
  await until('the second plan', async () => (await api(TOKEN, '/v1/queues')).queues.some((q) => q.name === 'Free for all'), 20_000)
  await dana.reload()
  await dana.run(`const m=await plan('Free for all'); label('claim free tasks').querySelector('input').click()`)
  await dana.shot('09-claim-free')
  await dana.run(`btn('Join and claim').click()`)
  await until('a claim', async () => Object.keys((await api(TOKEN, '/v1/queues')).queues.find((q) => q.name === 'Free for all').claims).length, 60_000)
  const worktrees = join(dana.home, 'worktrees', 'shop-dana')
  const board = await until('the status board', async () => readdirSync(worktrees).map((d) => join(worktrees, d, '.agentdeck-board.md')).filter(existsSync).map((f) => readFileSync(f, 'utf8')).find((t) => t.includes('Free for all') && t.includes('you (this computer)')), 90_000)
  check(board.includes('[free] Spell check'), 'one task is claimed at a time, and the board shows what is still free')
  await until('both free tasks', async () => (await dana.tasks()).filter((t) => ['Tidy the FAQ', 'Spell check'].includes(t.title) && t.status === 'done').length === 2, 300_000)
  check(true, 'the agent claims the next one when it finishes')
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

// Simulates a small team on a running AgentDeck team server and checks the benefits end to end.
//   npm run simulate:team            (uses server/.env and http://127.0.0.1:8787)
//   AGENTDECK_SERVER=https://... AGENTDECK_TOKEN=... npm run simulate:team
// Dana works from one machine; Omer runs the real session engine (worktree + terminal) on another.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'agentdeck-sim-'))
process.env.AGENTDECK_HOME = join(tmp, 'omer-home')
const url = process.env.AGENTDECK_SERVER ?? 'http://127.0.0.1:8787'
const token =
  process.env.AGENTDECK_TOKEN ??
  /^TEAM_TOKEN=(.+)$/m.exec(readFileSync(join(import.meta.dirname, '..', 'server', '.env'), 'utf8'))?.[1]
if (!token) throw new Error('No team token: set AGENTDECK_TOKEN or create server/.env')

const { Team } = await import('../src/main/team')
const { SessionManager } = await import('../src/main/sessions')
const { normalizeRemote } = await import('../src/main/git')
type Cfg = import('../src/shared/types').TeamConfig

const results: [string, boolean, string][] = []
const check = (benefit: string, ok: unknown, detail: string) => {
  results.push([benefit, !!ok, detail])
  console.log(ok ? 'ok  ' : 'FAIL', `${benefit}: ${detail}`)
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
function machine(name: string, user: string, cfg: Partial<Cfg> = {}) {
  const home = join(tmp, `${name}-home`)
  process.env.AGENTDECK_MACHINE = name
  new Team(home) // creates folders
  writeFileSync(join(home, 'config.json'), JSON.stringify({ backend: 'selfhosted', user, url, token, ...cfg }))
  return new Team(home)
}

// One repo, cloned differently on each machine.
const name = `shop-sim-${Date.now()}`
const danaRemote = `git@github.com:acme/${name}.git`
const omerClone = join(tmp, 'omer-clone')
execFileSync('git', ['init', '-q', '-b', 'main', omerClone])
writeFileSync(join(omerClone, 'README.md'), '# shop\n')
execFileSync('git', ['-C', omerClone, 'add', '.'])
execFileSync('git', ['-C', omerClone, '-c', 'user.email=o@x', '-c', 'user.name=omer', 'commit', '-qm', 'init'])
execFileSync('git', ['-C', omerClone, 'remote', 'add', 'origin', `https://github.com/Acme/${name}`])

const dana = machine('dana-laptop', 'Dana')
process.env.AGENTDECK_MACHINE = 'omer-laptop'
const { Teams } = await import('../src/main/team/registry')
const omerTeams = new Teams(process.env.AGENTDECK_HOME!)
const omerTeam = await omerTeams.add({ backend: 'selfhosted', user: 'Omer', url, token, team: 'Simulation' })
const omer = new SessionManager(omerTeams)

// 1. Same repo recognised across machines.
const repo = normalizeRemote(danaRemote)
const omerKey = await (await import('../src/main/git')).repoKey(omerClone)
check('Same repo on every machine', repo === omerKey, `${danaRemote} and https://github.com/Acme/${name} -> ${repo}`)

// 2. Dana's running session is visible to Omer before he starts the same work.
await dana.publish([
  { id: 'dana-1', title: 'Fix checkout rounding bug', agent: 'claude', repo: '/dana/shop', repoKey: repo, branch: 'agent/fix-checkout', baseBranch: 'main', worktree: '/dana/wt', createdAt: 0, status: 'running' }
])
await omer.create({ repo: omerClone, agent: 'shell', title: 'Warm-up', teamId: omerTeam.id }) // Omer has a session on the repo, so he watches it
const seen = await omer.teamPresence()
const d = seen.find((p) => p.id === 'dana-1')
check('See who is working on what', d?.user === 'Dana', d ? `Omer sees "${d.title}" by ${d.user} on ${d.machine} (${d.status})` : 'not visible')

// 3. Dana's lesson reaches Omer's next agent, with no commit or copy step.
const lesson = 'Integration tests need `make db-up` first; without it they fail with ECONNREFUSED.'
await dana.addLearning({ repo, text: lesson, session: 'Fix checkout rounding bug', agent: 'claude' })
const s = await omer.create({ repo: omerClone, agent: 'shell', title: 'Add coupon codes', teamId: omerTeam.id })
const file = readFileSync(join(s.worktree, '.agentdeck', 'LEARNINGS.md'), 'utf8')
check('Lessons reach every new session', file.includes(lesson) && file.includes('Dana'), `in Omer's worktree .agentdeck/LEARNINGS.md: "${lesson.slice(0, 40)}…"`)
omer.write(s.id, 'grep -c "make db-up" .agentdeck/LEARNINGS.md\r')
await wait(1500)
check('The agent can read it in its own folder', /\r?\n1\r?\n/.test(omer.backlog(s.id)), 'grep inside the session terminal found it')
check('Nothing to commit', !execFileSync('git', ['-C', s.worktree, 'status', '--porcelain']).toString().includes('.agentdeck'), 'learnings stay out of git status and diffs')

// 4. A lesson saved offline is not lost.
process.env.AGENTDECK_MACHINE = 'noa-laptop'
const noa = machine('noa-laptop', 'Noa', { url: 'http://127.0.0.1:9' }) // server unreachable (on a train)
const offline = await noa.addLearning({ repo, text: 'Coupons are stored in cents, never floats.', session: 'Coupons', agent: 'codex' })
const queued = noa.status().pending
await noa.setConfig({ backend: 'selfhosted', user: 'Noa', url, token }) // back online
const danaNow = await dana.learnings(repo)
check('Works offline, catches up later', queued === 1 && noa.status().pending === 0 && danaNow.some((l) => l.id === offline.id), 'queued 1 while offline, uploaded on reconnect, Dana sees it')

// 5. Only your repos, only your team.
const other = await dana.presence(['github.com/acme/unrelated-repo'])
check('Scoped to the repo', !other.some((p) => p.user === 'Omer'), "Omer's sessions do not show on an unrelated repo")
const outsider = machine('stranger', 'Eve', { token: 'not-the-team-token-123456' })
const refused = await outsider.backend.check().then(() => '', (e: Error) => e.message)
check('Only people with the team token', /401|rejected/.test(refused), refused)

// 6. Finished sessions leave the team view.
for (const x of omer.list()) await omer.archive(x.id, true)
await omerTeams.publish(omer.list())
await wait(300)
const after = await noa.presence([repo])
check('Stopped sessions disappear', after.length === 1 && after[0].id === 'dana-1', `${after.length} session(s) still listed (Dana's is still running)`)
await dana.backend.removePresence(['dana-1'])
omer.dispose()

const failed = results.filter((r) => !r[1]).length
console.log(`\n| Benefit | Works | Evidence |\n|---|---|---|`)
for (const [b, ok, d] of results) console.log(`| ${b} | ${ok ? 'yes' : 'NO'} | ${d.replace(/\|/g, '/')} |`)
console.log(failed ? `\n${failed} failed` : '\nsimulation passed')
process.exit(failed ? 1 : 0)

// End-to-end check of the session engine without the UI: worktree, real PTY, status, diff, commit, learning, archive.
// Run with `npm run smoke` (executes under Electron's Node so the node-pty build matches).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'agentdeck-smoke-'))
process.env.AGENTDECK_HOME = join(tmp, 'home')
const repo = join(tmp, 'repo')
const sh = (args: string[], cwd = repo) => execFileSync('git', args, { cwd }).toString()
mkdirSync(repo, { recursive: true })
sh(['init', '-q', '-b', 'main'])
writeFileSync(join(repo, 'README.md'), 'hello\n')
sh(['add', '.'])
sh(['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-qm', 'init'])

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
function check(cond: unknown, msg: string) {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('ok  ', msg)
}

const { SessionManager } = await import('../src/main/sessions')
const { Teams } = await import('../src/main/team/registry')
const m = new SessionManager(new Teams(process.env.AGENTDECK_HOME!))
const s = await m.create({ repo, agent: 'shell', title: 'Smoke test' })
check(existsSync(s.worktree), 'worktree created')
check(sh(['branch', '--list', s.branch]).includes(s.branch), `branch ${s.branch} exists`)
check(existsSync(join(s.worktree, '.agentdeck', 'LEARNINGS.md')), 'shared context linked into worktree')

// The session runs the user's shell: PowerShell on Windows, $SHELL elsewhere. Either way the marker is computed,
// so finding it proves the command ran (not just that the input was echoed).
m.write(
  s.id,
  process.platform === 'win32'
    ? 'Add-Content README.md changed; Set-Content added.txt new; "DONE-$(40+2)"\r'
    : 'echo changed >> README.md && echo new > added.txt && echo DONE-$((40+2))\r'
)
// Shells start at different speeds (PowerShell on a CI runner is slow): wait up to 30 s.
for (let i = 0; i < 300 && !m.backlog(s.id).includes('DONE-42'); i++) await wait(100)
check(m.backlog(s.id).includes('DONE-42'), 'PTY ran the command')
await wait(3500)
check(m.list()[0].status === 'waiting', 'quiet session is marked waiting')

const d = await m.diff(s.id)
check(d.patch.includes('+changed') && d.patch.includes('added.txt'), 'diff shows edits and untracked files')
check(!d.patch.includes('.agentdeck'), 'context folder is excluded from diff')

execFileSync('git', ['-C', s.worktree, 'config', 'user.email', 'a@b.c'])
execFileSync('git', ['-C', s.worktree, 'config', 'user.name', 't'])
const c = await m.commit(s.id, 'smoke commit')
check(c.includes('smoke commit'), `committed: ${c}`)

const file = await m.addLearning(s.id, 'Tests live in scripts/')
check(readFileSync(file, 'utf8').includes('Tests live in scripts/'), 'learning saved')

// A missing agent ends the session with a clear message instead of a shell error.
const { resolveAgent } = await import('../src/main/agents')
const fake = await m.create({ repo, agent: 'gemini', title: 'Missing agent' })
if (!(await resolveAgent('gemini'))) {
  check(fake.status === 'exited' && fake.exitCode === 127, 'missing agent marks session exited (127)')
  check(m.backlog(fake.id).includes('not installed'), 'missing agent explains how to install it')
}
await m.archive(fake.id, true)
console.log('     claude resolves to:', await resolveAgent('claude'))

// Resume continues a Claude conversation only when one was saved (regression: "No conversation found to continue").
process.env.CLAUDE_CONFIG_DIR = join(tmp, 'claude-config')
const { agentCommand } = await import('../src/main/sessions')
check(!agentCommand('claude', '/bin/claude', true, s.worktree).includes('--continue'), 'no --continue without a saved conversation')
const convDir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', s.worktree.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(convDir, { recursive: true })
writeFileSync(join(convDir, 'abc.jsonl'), '{}\n')
check(agentCommand('claude', '/bin/claude', true, s.worktree).includes('--continue'), '--continue once a conversation exists')
check(!agentCommand('claude', '/bin/claude', false, s.worktree).includes('--continue'), 'a fresh start never continues')

// Restarting clears the old screen first (regression: new output drawn over the previous run).
const seen: string[] = []
m.on('data', (id: string, d: string) => id === s.id && seen.push(d))
await m.restart(s.id)
check(seen[0] === '\x1bc', 'restart resets the terminal before new output')

await m.archive(s.id, true)
check(!existsSync(s.worktree), 'worktree removed on archive')
check(!sh(['branch', '--list', s.branch]).trim(), 'branch deleted on archive')
// Regression: on Windows, deleting the worktree could follow the .agentdeck junction into the shared lessons.
check(existsSync(file) && readFileSync(file, 'utf8').includes('Tests live in scripts/'), 'shared lessons survive archiving')
m.dispose()
console.log('\nsmoke passed')
process.exit(0)

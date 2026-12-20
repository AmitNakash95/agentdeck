import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Session } from '../../shared/types'
import { DESTRUCTIVE, detect, type SessionLog } from './detect'
import { parseClaude, parseCodex, type Step } from './reader'
import { draftCommand, normalize, redact, splitCommand } from './template'

const step = (raw: string, o: Partial<Step> = {}): Step => ({ kind: 'bash', raw, ok: true, rejected: false, outTokens: 100, ms: 2000, at: 0, ...o })
let clock = Date.parse('2026-12-01T09:00:00Z')
const log = (id: string, steps: Step[], repoKey = 'github.com/acme/shop'): SessionLog => ({
  sessionId: id,
  title: `task ${id}`,
  agent: 'claude',
  repoKey,
  steps: steps.map((s) => ({ ...s, at: (clock += 30_000) }))
})

describe('templates', () => {
  it('makes runs with different files, numbers and messages compare equal', () => {
    expect(normalize('npm test -- src/search/rank.test.ts')?.text).toBe('npm test -- <path>')
    expect(normalize('npm test -- src/cart/total.test.ts')?.text).toBe('npm test -- <path>')
    expect(normalize('git commit -m "Fix the cart"')?.text).toBe('git commit -m <str>')
    expect(normalize('docker compose -p shop-17 up -d db')?.text).toBe('docker compose -p shop-17 up -d db')
    expect(normalize('git checkout -q -b fix/cart')?.text).toBe('git checkout -q -b <branch>')
  })

  it('ignores output filters and the cd prefix, and skips heredocs', () => {
    expect(normalize('cd /w/shop && npm test 2>&1 | tail -20')?.text).toBe('npm test')
    expect(normalize('make lint | grep -E "error" | head -5')?.text).toBe('make lint')
    expect(normalize("cat > f <<'EOF'\nx\nEOF")).toBeNull()
  })

  it('splits chained commands outside quotes, and leaves loops whole', () => {
    expect(splitCommand('make lint && make test; git status')).toEqual(['make lint', 'make test', 'git status'])
    expect(splitCommand('git commit -m "a && b" && git push')).toEqual(['git commit -m "a && b"', 'git push'])
    expect(splitCommand('for f in a b; do echo $f; done')).toHaveLength(1)
  })

  it('turns values that changed into required arguments, keeps the ones that did not', () => {
    const runs = ['npm test -- src/a.test.ts --bail 1', 'npm test -- src/b.test.ts --bail 1'].map((c) => normalize(c)!)
    expect(draftCommand(runs)).toEqual({ command: 'npm test -- "$1" --bail 1', params: ['path'] })
  })

  it('redacts secrets', () => {
    const s = redact('curl -H "Authorization: Bearer abcdef1234567890" https://u:pw@x.io API_KEY=sk-live-123 ghp_abcdefghijkl1234 adk1_xyz')
    expect(s).not.toMatch(/abcdef1234567890|pw@|sk-live-123|ghp_abcdefghijkl1234|adk1_xyz/)
  })
})

describe('transcripts', () => {
  it('reads Claude Code tool calls, results, errors and rejections, with paths made relative', () => {
    const w = '/Users/me/.agentdeck/worktrees/shop/fix-1'
    const lines = [
      { type: 'assistant', timestamp: '2026-12-01T09:00:00Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: `cd ${w} && npm test` } }] } },
      { type: 'user', timestamp: '2026-12-01T09:00:05Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(400), is_error: true }] } },
      { type: 'assistant', timestamp: '2026-12-01T09:00:06Z', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: `${w}/src/cart.ts` } }] } },
      { type: 'user', timestamp: '2026-12-01T09:00:07Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'code' }] }] } },
      { type: 'assistant', timestamp: '2026-12-01T09:00:08Z', message: { content: [{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'git push --force' } }] } },
      { type: 'user', timestamp: '2026-12-01T09:00:09Z', message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: "The user doesn't want to proceed with this tool use.", is_error: true }] } },
      { type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 't4', name: 'Bash', input: { command: 'ls' } }] } }
    ]
    const steps = parseClaude(lines.map((l) => JSON.stringify(l)).join('\n'), w)
    expect(steps.map((s) => [s.kind, s.raw, s.ok, s.rejected])).toEqual([
      ['bash', 'cd . && npm test', false, false],
      ['read', 'src/cart.ts', true, false],
      ['bash', 'git push --force', false, true]
    ])
    expect(steps[0].outTokens).toBe(100)
    expect(steps[0].ms).toBe(5000)
  })

  it('reads Codex calls, exit codes and token counts', () => {
    const lines = [
      { timestamp: '2026-12-01T09:00:00Z', type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: JSON.stringify({ cmd: 'make test' }) } },
      {
        timestamp: '2026-12-01T09:00:03Z',
        type: 'response_item',
        payload: { type: 'function_call_output', call_id: 'c1', output: 'Process exited with code 2\nOriginal token count: 5120\nOutput:\n…' }
      }
    ]
    const [s] = parseCodex(lines.map((l) => JSON.stringify(l)).join('\n'), '/w')
    expect(s).toMatchObject({ kind: 'bash', raw: 'make test', ok: false, outTokens: 5120, ms: 3000 })
  })
})

describe('detectors', () => {
  it('finds the same steps in a row in several sessions and drafts one command', () => {
    const logs = [1, 2, 3, 4].map((i) =>
      log(`s${i}`, [step('cat README.md'), step('docker compose up -d db'), step('npm run migrate'), step(`npm test -- src/t${i}.test.ts`)])
    )
    const [s] = detect(logs)
    expect(s.pattern).toBe('sequence')
    expect(s.sessions).toBe(4)
    expect(s.title).toContain('`docker compose up`')
    // The longer habit wins over its parts; the varying test file becomes $1; reading (cat) is not part of it.
    expect(s.draft.content).toContain('docker compose up -d db\nnpm run migrate\nnpm test -- "$1"\n')
    expect(s.draft.content).toContain('usage: .agentdeck/bin/npm-test <file>')
    expect(s.draft.content).not.toContain('cat README')
    expect(detect(logs.slice(0, 2))).toEqual([])
  })

  it('finds long output read again and again', () => {
    const logs = [1, 2, 3].map((i) => log(`h${i}`, [step('npm run build', { outTokens: 9000 })]))
    const [s] = detect(logs)
    expect(s.pattern).toBe('heavy')
    expect(s.saving.tokens).toBe(3 * (9000 - 800))
    expect(s.draft.content).toContain('.agentdeck/bin/condense npm run build')
  })

  it('finds a fix loop: fails, a setup step, passes', () => {
    const logs = [1, 2].map((i) =>
      log(`f${i}`, [step('npm test', { ok: false, outTokens: 3000 }), step('docker compose up -d db'), step('npm test')])
    )
    const [s] = detect(logs)
    expect(s.pattern).toBe('fixloop')
    expect(s.draft.content).toContain('docker compose up -d db\nnpm test\n')
  })

  it('finds the files every session starts with', () => {
    const logs = [1, 2, 3, 4, 5, 6].map((i) =>
      log(`o${i}`, [step('docs/ARCHITECTURE.md', { kind: 'read' }), step('src/main/index.ts', { kind: 'read' }), step(`src/x${i}.ts`, { kind: 'read' })])
    )
    const s = detect(logs).find((x) => x.pattern === 'orientation')
    expect(s?.draft.content).toBe('Start by reading these, in this order: `docs/ARCHITECTURE.md`, `src/main/index.ts`.')
  })

  it('turns a destructive command you stopped into a guard, ahead of everything else', () => {
    const logs = [log('r1', [step('git push --force origin main', { ok: false, rejected: true })]), ...[1, 2, 3].map((i) => log(`h${i}`, [step('npm run build', { outTokens: 9000 })]))]
    const all = detect(logs)
    expect(all[0].pattern).toBe('risky')
    expect(all[0].draft.content).toContain('Do not run `git push --force origin main`')
    expect(DESTRUCTIVE.test('rm -rf build')).toBe(true)
    expect(DESTRUCTIVE.test('git push origin main')).toBe(false)
  })

  it('keeps projects apart, and redacts evidence', () => {
    const logs = [log('a1', [step('make a'), step('make b')], 'x/one'), log('a2', [step('make a'), step('make b')], 'x/two'), log('a3', [step('make a'), step('make b')], 'x/three')]
    expect(detect(logs)).toEqual([])
    const secret = [1, 2, 3].map((i) => log(`k${i}`, [step('export API_TOKEN=abc123secret'), step('make deploy'), step('make verify')]))
    expect(JSON.stringify(detect(secret))).not.toContain('abc123secret')
  })
})

describe('ToolFinder', () => {
  it('delivers accepted tools to the project context: bin/ scripts and TOOLS.md; removing takes them away', async () => {
    const root = mkdtempSync(join(tmpdir(), 'adk-tools-'))
    process.env.AGENTDECK_HOME = root
    process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
    const { ToolFinder } = await import('./index')
    const worktrees = [1, 2, 3].map((i) => join(root, 'wt', `s${i}`))
    const sessions = worktrees.map(
      (w, i) => ({ id: `s${i}`, title: `t${i}`, agent: 'claude', repo: '/r', branch: 'b', baseBranch: 'main', repoKey: 'github.com/acme/shop', worktree: w, createdAt: Date.now(), status: 'exited' }) as Session
    )
    for (const w of worktrees) {
      const dir = join(root, 'claude', 'projects', w.replace(/[^a-zA-Z0-9]/g, '-'))
      mkdirSync(dir, { recursive: true })
      const call = (id: string, command: string, t: string) => [
        JSON.stringify({ type: 'assistant', timestamp: t, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }),
        JSON.stringify({ type: 'user', timestamp: t, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
      ]
      const { writeFileSync } = await import('node:fs')
      writeFileSync(join(dir, 'c.jsonl'), [...call('1', 'make lint', '2026-12-01T09:00:00Z'), ...call('2', 'make test-unit', '2026-12-01T09:01:00Z')].join('\n'))
    }
    const context = join(root, 'context')
    const projectDir = join(context, 'personal', 'github-com-acme-shop')
    mkdirSync(projectDir, { recursive: true })
    const finder = new ToolFinder(() => sessions, join(root, 'tools.json'), context)
    const view = finder.scan()
    expect(view.sessionsRead).toBe(3)
    const [s] = view.suggestions
    expect(s.title).toBe('One command for `make lint` → `make test-unit`')
    expect(() => finder.accept(s.id, { ...s.draft, name: '../evil' })).toThrow(/lowercase/)
    finder.accept(s.id, { ...s.draft, name: 'check' })
    const script = join(projectDir, 'bin', 'check')
    expect(readFileSync(script, 'utf8')).toContain('make lint\nmake test-unit')
    if (process.platform !== 'win32') expect(statSync(script).mode & 0o111).toBeTruthy()
    expect(readFileSync(join(projectDir, 'TOOLS.md'), 'utf8')).toContain('`.agentdeck/bin/check`')
    // Accepted and dismissed ones are not suggested again.
    expect(finder.scan().suggestions).toEqual([])
    finder.remove(s.id)
    expect(existsSync(script)).toBe(false)
    expect(existsSync(join(projectDir, 'TOOLS.md'))).toBe(false)
    expect(finder.scan().suggestions).toEqual([])
  })

  it('imports tools: only the ones you tick, conflicts as you choose, dismissed ideas merged', async () => {
    const root = mkdtempSync(join(tmpdir(), 'adk-timport-'))
    const { ToolFinder } = await import('./index')
    const context = join(root, 'context')
    const projectDir = join(context, 'personal', 'github-com-acme-shop')
    mkdirSync(projectDir, { recursive: true })
    const finder = new ToolFinder(() => [], join(root, 'tools.json'), context)
    const base = { pattern: 'sequence' as const, repoKey: 'github.com/acme/shop', repoName: 'shop', type: 'command' as const, description: 'd', acceptedAt: 1 }
    const mine = { ...base, id: 'c1', name: 'check', content: 'make lint\n' }
    finder.applyImport({ accepted: [mine], dismissed: [] }, { c1: 'add' })
    const incoming = {
      accepted: [
        { ...mine },
        { ...base, id: 'c2', name: 'check', content: 'make lint\nmake test\n' },
        { ...base, id: 'c3', name: 'seed', content: 'npm run seed\n' },
        { ...base, id: 'c4', name: 'unwanted', content: 'echo unwanted\n' }
      ],
      dismissed: ['d1']
    }
    const review = finder.planImport(incoming)
    expect([review.unchanged, review.added.map((t) => t.id), review.conflicts.map((c) => c.id)]).toEqual([1, ['c3', 'c4'], ['c2']])
    const r = finder.applyImport(incoming, { c2: 'both', c3: 'add', c4: 'skip' })
    expect(r).toEqual({ added: 2, replaced: 0, kept: 0 })
    expect(finder.exportState().accepted.map((t) => t.name).sort()).toEqual(['check', 'check-2', 'seed'])
    expect(existsSync(join(projectDir, 'bin', 'unwanted'))).toBe(false)
    expect(readFileSync(join(projectDir, 'bin', 'check-2'), 'utf8')).toContain('make test')
    expect(finder.exportState().dismissed).toEqual(['d1'])
    // No choice keeps the current version.
    expect(finder.applyImport({ accepted: [{ ...mine, content: 'other\n' }], dismissed: [] }, {})).toEqual({ added: 0, replaced: 0, kept: 1 })
    expect(finder.applyImport({ accepted: [{ ...mine, content: 'other\n' }], dismissed: [] }, { c1: 'replace' }).replaced).toBe(1)
    expect(readFileSync(join(projectDir, 'bin', 'check'), 'utf8')).toBe('other\n')
  })
})

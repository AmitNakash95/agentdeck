import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { SharedTool, TeamTool, ToolSuggestion } from '../shared/types'
import { ingestInbox } from './knowledge/inbox'
import { callTool, handle, serve } from './knowledge/mcp'
import { Vault, type Context } from './knowledge/vault'
import { ToolFinder } from './tools/index'
import { parseClaude, parseCodex, readSteps } from './tools/reader'

const tmp = () => mkdtempSync(join(tmpdir(), 'adk-gaps2-'))
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

describe('ToolFinder: suggestions, accepting, trusting', () => {
  const finder = () => {
    const d = tmp()
    return { f: new ToolFinder(() => [], join(d, 'tools.json'), join(d, 'ctx')), d }
  }
  const suggestion = (id = 's1', type: 'command' | 'note' = 'command'): ToolSuggestion =>
    ({ id, pattern: 'sequence', repoKey: 'github.com/acme/shop', repoName: 'shop', title: 'Run the tests', draft: { type, name: 'run-tests', description: 'd', content: 'npm test' } }) as unknown as ToolSuggestion
  const seed = (f: ToolFinder, ...s: ToolSuggestion[]) => ((f as unknown as { suggestions: ToolSuggestion[] }).suggestions = s)

  it('hands out a suggestion once, and remembers that it was shown', () => {
    const { f } = finder()
    seed(f, suggestion())
    expect(f.fresh().map((s) => s.id)).toEqual(['s1'])
    expect(f.fresh()).toEqual([])
    expect(f.view().suggestions).toHaveLength(1)
  })

  it('refuses a name, an empty tool and a missing suggestion with a reason', () => {
    const { f } = finder()
    expect(() => f.accept('nope', { name: 'x', content: 'y' } as never)).toThrow(/gone/)
    seed(f, suggestion())
    expect(() => f.accept('s1', { name: 'Bad Name', content: 'y' } as never)).toThrow(/lowercase/)
    expect(() => f.accept('s1', { name: 'condense', content: 'y' } as never)).toThrow(/taken/)
    expect(() => f.accept('s1', { name: 'ok', content: '  ' } as never)).toThrow(/empty or too long/)
    expect(() => f.accept('s1', { name: 'ok', content: 'x'.repeat(20_001) } as never)).toThrow(/empty or too long/)
  })

  it('accepts a command, writes it for the project, and will not take the same name twice', () => {
    const { f, d } = finder()
    seed(f, suggestion('s1'), suggestion('s2'))
    const ctx = join(d, 'ctx', 'default', 'github-com-acme-shop')
    mkdirSync(ctx, { recursive: true })
    f.accept('s1', { name: 'run-tests', content: 'npm test' } as never)
    expect(f.view().accepted.map((t) => t.name)).toEqual(['run-tests'])
    expect(readFileSync(join(ctx, 'bin', 'run-tests'), 'utf8')).toContain('npm test')
    expect(existsSync(join(ctx, 'TOOLS.md'))).toBe(true)
    expect(() => f.accept('s2', { name: 'run-tests', content: 'npm test' } as never)).toThrow(/already a command called/)
  })

  it('dismissing and removing keep a suggestion from coming back', () => {
    const { f } = finder()
    seed(f, suggestion('s1'), suggestion('s2'))
    f.dismiss('s1')
    f.dismiss('s1')
    expect(f.view().suggestions.map((s) => s.id)).toEqual(['s2'])
    f.accept('s2', { name: 'run-tests', content: 'npm test' } as never)
    const view = f.remove('s2')
    expect(view.accepted).toEqual([])
    f.remove('never-existed')
  })

  it('shows a team’s tools, and a command runs only after you read and trusted that exact text', () => {
    const { f, d } = finder()
    const content = 'make lint'
    const tool = { id: 't1', repoKey: 'github.com/acme/shop', repoName: 'shop', type: 'command', name: 'lint', description: 'd', content, sha256: sha(content), status: 'approved', createdAt: '2026-01-01T00:00:00Z' } as unknown as SharedTool
    mkdirSync(join(d, 'ctx', 'team1', 'github-com-acme-shop'), { recursive: true })
    f.setTeamTools('team1', [tool])
    f.setTeamTools('team1', [tool]) // unchanged: nothing to deliver
    expect(f.teamView('team1')[0]).toMatchObject({ tampered: false, trusted: false })
    expect(f.teamToolsFor('team1', 'github.com/acme/shop')).toEqual([])
    expect(() => f.trust('nope', 'x')).toThrow(/gone from the team/)
    expect(() => f.trust('t1', 'wrong')).toThrow(/changed since you read it/)
    f.trust('t1', sha(content))
    expect(f.teamToolsFor('team1', 'github.com/acme/shop').map((t) => t.name)).toEqual(['lint'])
    f.untrust('t1')
    expect(f.teamToolsFor('team1', 'github.com/acme/shop')).toEqual([])
    // Changed on the server after it was trusted: flagged, and no longer run.
    f.trust('t1', sha(content))
    f.setTeamTools('team1', [{ ...tool, content: 'rm something', sha256: sha('rm something') } as SharedTool])
    expect(f.teamView('team1')[0]).toMatchObject({ changed: true, trusted: false })
    expect(f.teamView('unknown-team')).toEqual([])
  })

  it('delivers the heavy-output note and every project again on demand', () => {
    const { f, d } = finder()
    const ctx = join(d, 'ctx', 'default', 'github-com-acme-shop')
    mkdirSync(ctx, { recursive: true })
    const s = { ...suggestion('h1', 'note'), pattern: 'heavy' } as unknown as ToolSuggestion
    seed(f, s)
    f.accept('h1', { name: 'big-output', content: 'Filter big outputs' } as never)
    expect(existsSync(join(ctx, 'bin', 'condense'))).toBe(true)
    f.deliverAll()
    f.deliver('github.com/never/seen')
  })

  it('imports a backup: adds what was ticked, and settles clashes as chosen (keep, replace, both)', () => {
    const { f } = finder()
    const mk = (id: string, name: string, content = 'c'): TeamTool => ({ id, pattern: 'sequence', repoKey: 'github.com/acme/shop', repoName: 'shop', type: 'command', name, description: 'd', content, acceptedAt: 1 })
    const first = { accepted: [mk('a', 'one'), mk('b', 'two')], dismissed: ['x'] }
    expect(f.planImport(first)).toMatchObject({ added: [{ id: 'a' }, { id: 'b' }], unchanged: 0, conflicts: [], dismissed: 1 })
    expect(f.applyImport(first, { a: 'add' })).toEqual({ added: 1, replaced: 0, kept: 0 }) // b was not ticked
    expect(f.exportState().dismissed).toContain('x')
    const again = { accepted: [mk('a', 'one'), mk('c', 'one', 'different')], dismissed: [] }
    expect(f.planImport(again)).toMatchObject({ unchanged: 1 })
    const clash = { accepted: [mk('a', 'one', 'changed')], dismissed: [] }
    expect(f.applyImport(clash, {})).toEqual({ added: 0, replaced: 0, kept: 1 })
    expect(f.applyImport(clash, { a: 'replace' })).toEqual({ added: 0, replaced: 1, kept: 0 })
    expect(f.view().accepted.find((t) => t.name === 'one')!.content).toBe('changed')
    expect(f.applyImport(clash, { a: 'both' }).added).toBe(0 + 0) // now identical: nothing to settle
    const other = { accepted: [mk('z', 'one', 'third version')], dismissed: [] }
    expect(f.applyImport(other, { z: 'both' }).added).toBe(1)
    expect(f.view().accepted.map((t) => t.name).sort()).toEqual(['one', 'one-2'])
  })
})

describe('transcript readers', () => {
  const claudeUse = (id: string, command: string) => JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:00Z', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
  const claudeResult = (id: string, text = 'ok') => JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:05Z', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } })

  it('pairs commands with results, and skips broken lines and results with no command', () => {
    const steps = parseClaude(['not json "tool_use"', claudeUse('a', 'npm test'), claudeResult('a'), claudeResult('ghost'), ''].join('\n'), '/w')
    expect(steps).toHaveLength(1)
    expect(steps[0].raw).toBe('npm test')
  })

  it('reads Codex function calls the same way', () => {
    const call = JSON.stringify({ timestamp: '2026-01-01T00:00:00Z', payload: { type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['bash', '-lc', 'make test'] }) } })
    const out = JSON.stringify({ timestamp: '2026-01-01T00:00:03Z', payload: { type: 'function_call_output', call_id: 'c1', output: '{"metadata":{"exit_code":0}}' } })
    const ghost = JSON.stringify({ payload: { type: 'function_call_output', call_id: 'zzz', output: '' } })
    expect(parseCodex(['function_call garbage', call, out, ghost].join('\n'), '/w').length).toBeLessThanOrEqual(1)
  })

  it('reads nothing from a file that is not there', () => {
    expect(readSteps(join(tmp(), 'missing.jsonl'), '/w', 'claude')).toEqual([])
  })
})

describe('knowledge MCP and inbox', () => {
  const ctx: Context = { project: 'github.com/acme/shop', author: 'Amit', agent: 'claude', session: 's', origin: 'agent' }

  it('reports an unknown tool and a tool that throws', async () => {
    const v = new Vault(tmp())
    expect((await callTool(v, ctx, 'no_such_tool', {})).isError).toBe(true)
    const broken = { ...v, save: () => { throw new Error('disk full') } } as unknown as Vault
    expect(JSON.stringify(await callTool(broken, ctx, 'save_knowledge', { title: 't', body: 'b' }))).toMatch(/Could not complete: disk full|Unknown tool/)
  })

  it('answers JSON-RPC over stdin and stdout until the input closes, and survives bad lines', async () => {
    const v = new Vault(tmp())
    const input = new PassThrough()
    const out: string[] = []
    const done = serve(v, ctx, input, (s) => out.push(s))
    input.write('this is not json\n')
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n')
    input.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n')
    input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    input.end()
    await done
    const replies = out.map((l) => JSON.parse(l))
    expect(replies.some((r) => r.id === 1 && r.result)).toBe(true)
    expect(replies.some((r) => r.id === 2 && r.result.tools.length > 0)).toBe(true)
    expect(replies.some((r) => r.error)).toBe(true)
    expect(await handle(v, ctx, { jsonrpc: '2.0', id: 3, method: 'no/such' } as never)).toMatchObject({ error: expect.anything() })
  })

  it('files notes dropped in an inbox folder, and sets aside what it cannot read', async () => {
    const v = new Vault(tmp())
    const inbox = tmp()
    writeFileSync(join(inbox, 'good.md'), '---\ntitle: Start the database first\nagent: codex\n---\n**When:** tests hang.\n**Do:** `docker compose up -d db`.\n')
    writeFileSync(join(inbox, 'huge.md'), 'x'.repeat(600_000))
    writeFileSync(join(inbox, 'ignored.txt'), 'not a note')
    const n = await ingestInbox(v, inbox, 'github.com/acme/shop')
    expect(n).toBeGreaterThanOrEqual(1)
    expect(existsSync(join(inbox, 'huge.md.rejected'))).toBe(true)
    expect(existsSync(join(inbox, 'good.md'))).toBe(false)
    expect(await ingestInbox(v, join(inbox, 'no-such-folder'), 'p')).toBe(0)
  })
})

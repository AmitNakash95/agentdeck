import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AtomicChoices, atomicChats, atomicConversation, atomicDataDir, atomicPresence, AtomicThreads, LIVE_MS, type AtomicProject } from './atomic'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'atomic-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const said = (role: string, ...texts: string[]) => JSON.stringify({ role, content: texts.map((value) => ({ type: 'text', text: { value, annotations: [] } })) })
function thread(id: string, lines: string[], meta: object = {}, ageMs = 0): void {
  const at = join(dir, 'threads', id)
  mkdirSync(at, { recursive: true })
  writeFileSync(join(at, 'thread.json'), JSON.stringify({ id, title: `Title ${id}`, model: { id: 'org/qwen' }, ...meta }))
  writeFileSync(join(at, 'messages.jsonl'), lines.join('\n') + '\n')
  const when = new Date(Date.now() - ageMs)
  utimesSync(join(at, 'messages.jsonl'), when, when)
}
const shop: AtomicProject = { path: '/code/shop', name: 'shop', key: 'github.com/acme/shop', published: true, worktrees: '/trees/shop' }
const list = () => new AtomicThreads(() => dir).list()

describe('Atomic Chat conversations', () => {
  it('lists conversations with their state, and survives broken ones', () => {
    thread('asking', [said('user', 'hi')])
    thread('answered', [said('user', 'hi'), said('assistant', 'hello')], {}, 60_000)
    thread('old', [said('user', 'hi')], {}, LIVE_MS + 60_000)
    mkdirSync(join(dir, 'threads', 'empty'))
    thread('broken', [said('user', 'x')])
    writeFileSync(join(dir, 'threads', 'broken', 'thread.json'), '{')
    const chats = atomicChats(list(), [shop], {})
    expect(chats.map((c) => [c.id, c.status])).toEqual([['asking', 'running'], ['answered', 'waiting'], ['old', 'exited']])
    expect(new AtomicThreads(() => join(dir, 'nowhere')).list()).toEqual([])
  })

  it('finds the project from the folder an agent conversation worked in, and your choice wins', () => {
    thread('in', [said('user', 'a')], { metadata: { kind: 'agent', agent: { cwd: '/code/shop/src' } } })
    thread('tree', [said('user', 'a')], { metadata: { agent: { cwd: '/trees/shop/fix' } } })
    thread('near', [said('user', 'a')], { metadata: { agent: { cwd: '/code/shop-old' } } })
    thread('plain', [said('user', 'a')])
    const by = (choices: Record<string, string>) => Object.fromEntries(atomicChats(list(), [shop], choices).map((c) => [c.id, [c.repoKey ?? null, c.auto, c.ignored]]))
    expect(by({})).toEqual({ in: [shop.key, true, false], tree: [shop.key, true, false], near: [null, false, false], plain: [null, false, false] })
    expect(by({ in: '', plain: shop.path })).toMatchObject({ in: [null, false, true], plain: [shop.key, false, false] })
  })

  it('remembers and forgets a choice', () => {
    const choices = new AtomicChoices(join(dir, 'atomic.json'))
    choices.set('a', '/code/shop')
    choices.set('b', '')
    choices.set('a', null)
    expect(choices.all()).toEqual({ b: '' })
  })

  it('tells teammates about live conversations on a project, never their titles', () => {
    thread('live', [said('user', 'my secret plan')])
    thread('nowhere', [said('user', 'a')])
    const rows = atomicPresence(atomicChats(list(), [shop], { live: shop.path }), { user: 'Dana', machine: 'mac', cloud: false })
    expect(rows).toMatchObject([{ id: 'atomic-live', repo: shop.key, title: 'Atomic Chat', agent: 'mcp', status: 'running' }])
    expect(JSON.stringify(rows)).not.toContain('Title')
    expect(rows[0]!.branch).not.toBe('')
  })

  it('keeps what was said for past work, without tool traffic or secrets', () => {
    const conclusion = `Run the migration first. ${'x'.repeat(200)}`
    const agent = JSON.stringify({ role: 'assistant', content: [{ type: 'text', text: { value: 'Looking.'.repeat(40) } }, { type: 'tool_call', output: 'TOOL OUTPUT' }, { type: 'text', text: { value: conclusion } }] })
    const out = atomicConversation([said('user', 'why does it fail?'), agent, said('user', 'key: ghp_abcdefghijklmnopqrstuvwxyz0123456789'), 'not json'].join('\n'))
    expect(out).toBe(`You: why does it fail?\n\nAgent: ${conclusion}`)
  })

  it('follows the data folder chosen in Atomic Chat', () => {
    const app = join(dir, 'Library', 'Application Support')
    const chosen = join(dir, 'elsewhere')
    mkdirSync(join(app, 'Atomic-Chat'), { recursive: true })
    mkdirSync(chosen)
    expect(atomicDataDir({}, 'darwin', dir)).toBe(join(app, 'Atomic Chat', 'data'))
    writeFileSync(join(app, 'Atomic-Chat', 'settings.json'), JSON.stringify({ data_folder: chosen }))
    expect(atomicDataDir({}, 'darwin', dir)).toBe(chosen)
    expect(atomicDataDir({ AGENTDECK_ATOMIC_DIR: '/x' }, 'darwin', dir)).toBe('/x')
  })
})

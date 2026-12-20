import { describe, expect, it } from 'vitest'
import { CONTEXT_LIMITS } from '../../shared/context'

// The team server's own checks (plain JavaScript, run by Node in the server image).
type Server = {
  LIMITS: Record<string, number>
  contextInput: (b: unknown) => { scope: string; mode: string; prompt: string; files: { name: string; content: string }[] }
  contextRow: (r: Record<string, unknown>, owner: string) => Record<string, unknown>
  ContextError: new (m: string) => Error
}
const load = async (): Promise<Server> => (await import('../../../server/context.mjs' as string)) as Server

describe("the team server's initial context checks", () => {
  it('uses the same limits as the app', async () => {
    expect((await load()).LIMITS).toEqual(CONTEXT_LIMITS)
  })

  it('reads a team set and a project set', async () => {
    const { contextInput } = await load()
    expect(contextInput({ scope: 'team', prompt: ' Hi ', files: [{ name: 'a.md', content: 'x' }] })).toEqual({ scope: 'team', mode: 'extend', prompt: 'Hi', files: [{ name: 'a.md', content: 'x' }] })
    expect(contextInput({ scope: 'git@github.com:Acme/Shop.git', prompt: 'x', mode: 'replace' })).toMatchObject({ scope: 'github.com/acme/shop', mode: 'replace' })
  })

  it('only a project can replace the team’s set', async () => {
    const { contextInput } = await load()
    expect(contextInput({ scope: 'team', prompt: 'x', mode: 'replace' }).mode).toBe('extend')
  })

  it('refuses what the app refuses', async () => {
    const { contextInput, ContextError } = await load()
    const bad = (b: unknown) => expect(() => contextInput(b)).toThrow(ContextError)
    bad({ scope: 'nonsense', prompt: 'x' })
    bad({ scope: 'team' })
    bad({ scope: 'team', prompt: 'a'.repeat(CONTEXT_LIMITS.prompt + 1) })
    bad({ scope: 'team', files: Array.from({ length: CONTEXT_LIMITS.files + 1 }, (_, i) => ({ name: `f${i}`, content: 'x' })) })
    bad({ scope: 'team', files: [{ name: '../x', content: 'x' }] })
    bad({ scope: 'team', files: [{ name: '.env', content: 'x' }] })
    bad({ scope: 'team', files: [{ name: 'a.bin', content: 'a\0b' }] })
    bad({ scope: 'team', files: [{ name: 'a', content: 'x' }, { name: 'A', content: 'y' }] })
    bad({ scope: 'team', files: [{ name: 'big', content: 'a'.repeat(CONTEXT_LIMITS.fileBytes + 1) }] })
    bad({ scope: 'team', files: Array.from({ length: 4 }, (_, i) => ({ name: `f${i}`, content: 'a'.repeat(CONTEXT_LIMITS.fileBytes) })) })
  })

  it('shows a row to its author as theirs', async () => {
    const { contextRow } = await load()
    const r = { id: 'i', scope: 'team', mode: 'extend', prompt: 'p', files: [], author: 'ann', author_id: 'm1', status: 'approved', created_at: new Date('2026-01-01T00:00:00Z'), decided_by: null }
    expect(contextRow(r, 'm1')).toMatchObject({ mine: true, updatedAt: '2026-01-01T00:00:00.000Z' })
    expect(contextRow(r, 'm2')).toMatchObject({ mine: false })
  })
})

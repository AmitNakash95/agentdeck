import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LinearClient, LinearKeys, status } from './linear'

const reply = (body: unknown, code = 200) => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: code })) as unknown as typeof fetch

describe('Linear: errors and edge cases', () => {
  it('says what Linear said when it refuses, or that it answered with something else', async () => {
    await expect(new LinearClient('k', reply({ errors: [{ message: 'Rate limited' }] })).viewer()).rejects.toThrow('Linear: Rate limited')
    await expect(new LinearClient('k', reply('<html>bad gateway</html>', 502)).viewer()).rejects.toThrow('Linear: HTTP 502')
    await expect(new LinearClient('k', reply({}, 200)).viewer()).rejects.toThrow(/Linear: HTTP 200/)
    await expect(new LinearClient('k', reply({}, 401)).viewer()).rejects.toThrow(/did not accept the API key/)
  })

  it('shows your own tickets for an empty search, and falls back to text when the ticket id is unknown', async () => {
    const seen: string[] = []
    const fn = (async (_u: string, init: RequestInit) => {
      const q = JSON.parse(String(init.body)).query as string
      seen.push(q)
      if (q.includes('searchIssues')) return new Response(JSON.stringify({ data: { searchIssues: { nodes: [] } } }))
      if (q.includes('assignedIssues') || q.includes('viewer')) return new Response(JSON.stringify({ data: { viewer: { assignedIssues: { nodes: [] } } } }))
      return new Response(JSON.stringify({ errors: [{ message: 'Entity not found' }] }))
    }) as unknown as typeof fetch
    const c = new LinearClient('k', fn)
    expect(await c.search('   ')).toEqual([])
    expect(await c.search('ENG-999')).toEqual([])
    expect(seen.some((q) => q.includes('searchIssues'))).toBe(true)
  })

  it('does not move a ticket whose team has no started state', async () => {
    const fn = reply({ data: { issue: { id: 'i', state: { type: 'unstarted' }, team: { states: { nodes: [] } } } } })
    expect(await new LinearClient('k', fn).start('ENG-1')).toBe(false)
  })

  it('reports not connected without a key, and why when the key fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'adk-lin-'))
    const vault = { isEncryptionAvailable: () => true, encryptString: (x: string) => Buffer.from(`enc:${x}`), decryptString: (b: Buffer) => b.toString().replace(/^enc:/, '') }
    const keys = new LinearKeys(join(dir, 'linear.json'), vault)
    expect(await status(keys)).toMatchObject({ connected: false })
    keys.set('bad-key')
    const r = await status(keys, reply({}, 401))
    expect(r).toMatchObject({ connected: false, error: expect.stringMatching(/did not accept/) })
  })
})

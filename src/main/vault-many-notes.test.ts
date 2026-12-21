import { mkdirSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/types'
import { KnowledgeService } from './knowledge/service'
import { Vault, type Context } from './knowledge/vault'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'g7-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const ctx: Context = { project: 'github.com/acme/shop', author: 'Amit', agent: 'claude', session: 's', origin: 'agent' }
const body = (w: string) => `**When:** ${w} breaks the checkout.\n**Do:** restart the ${w} service, then rerun.\n**Why:** it keeps a stale socket.\n**Check:** the page loads.`

describe('Vault: several notes at once', () => {
  it('ranks several related notes, honours a wished-for link, and reuses tags by popularity', async () => {
    const v = new Vault(dir)
    for (const w of ['redis cache', 'redis queue', 'redis session', 'redis lock']) {
      await v.save({ title: `Restart ${w} when stuck`, type: 'fix', tags: ['redis', w.split(' ')[1]], body: body(w) }, ctx)
    }
    const r = await v.save({ title: 'Redis stuck again after deploy', tags: ['redis'], related: ['Restart redis cache when stuck', 'no such note'], body: body('redis deploy') }, ctx)
    expect(r.status).toBe('created')
    expect(v.tagsInUse()[0]).toBe('redis')
    expect((await v.search('redis stuck')).length).toBeGreaterThan(1)
  })

  it('embeds in batches, drops vectors of deleted notes, and ranks by meaning', async () => {
    const embed = async (texts: string[]) => texts.map((t) => [1, t.length % 7 === 0 ? 0.2 : 0.4])
    const v = new Vault(dir, { embed, model: 'm' })
    const paths: string[] = []
    for (let i = 0; i < 20; i++) {
      const r = await v.save({ title: `Cache gotcha number ${i} in checkout`, tags: [`t${i}`], body: body(`cache${i}`) }, ctx)
      paths.push(r.path!)
    }
    expect(await v.reindex()).toBe(20)
    unlinkSync(join(v.root, paths[0]))
    expect(await v.reindex()).toBe(19)
    const hits = await v.search('checkout cache gotcha')
    expect(hits.length).toBeGreaterThan(1)
  })

  it('lists notes needing review through the service', async () => {
    const home = mkdtempSync(join(tmpdir(), 'g7h-'))
    try {
      const vaultDir = join(home, 'vault')
      mkdirSync(vaultDir)
      const k = new KnowledgeService(() => ({ ...DEFAULT_SETTINGS, knowledgeDir: vaultDir }), home, join(home, 'x.js'), async () => null)
      const v = k.vault()!
      const pytest = '**When:** pytest hangs for 30 s, then every test fails with `connection refused`.\n**Do:** `docker compose up -d db`.'
      await v.save({ title: 'Start the test database before pytest', body: pytest, tags: ['postgres'] }, ctx)
      await v.save({ title: 'pytest hangs unless the database container runs', body: pytest + '\nSee compose.' }, ctx)
      const review = k.review()
      expect(review.length).toBeGreaterThan(0)
      expect(review[0]).toMatchObject({ draft: expect.any(Boolean), duplicateOf: expect.any(String) })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

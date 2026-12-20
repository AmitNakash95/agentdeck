import { describe, expect, it } from 'vitest'

// The team server's own rules (plain JavaScript, run by Node in the server image).
type Repos = {
  normalizeRule: (s: string) => string | null
  accepts: (rules: string[], key: string) => boolean
  ruleSql: (rules: string[]) => { exact: string[]; like: string[] }
}
const load = async (): Promise<Repos> => (await import('../../../server/repos.mjs' as string)) as Repos

describe("the team server's repository rules", () => {
  it('reads a repository or an owner from what an admin types', async () => {
    const { normalizeRule } = await load()
    expect(normalizeRule('git@github.com:Acme/Shop.git')).toBe('github.com/acme/shop')
    expect(normalizeRule('https://github.com/acme/shop')).toBe('github.com/acme/shop')
    expect(normalizeRule('github.com/acme/*')).toBe('github.com/acme/*')
    expect(normalizeRule('https://gitlab.com/acme/*')).toBe('gitlab.com/acme/*')
    for (const bad of ['', 'github.com', 'github.com/acme', '*', 'github.com/*', 'github.com/acme/shop/*/x', 'a b/c/d', '../../x/y'])
      expect(normalizeRule(bad)).toBeNull()
  })

  it('matches like the app', async () => {
    const { accepts } = await load()
    expect(accepts([], 'github.com/x/y')).toBe(true)
    expect(accepts(['github.com/acme/*'], 'git@github.com:acme/api.git')).toBe(true)
    expect(accepts(['github.com/acme/*'], 'github.com/acme-labs/api')).toBe(false)
    expect(accepts(['github.com/acme/shop'], 'github.com/acme/shop2')).toBe(false)
  })

  it('turns owner rules into LIKE patterns with _ and % taken literally', async () => {
    const { ruleSql } = await load()
    expect(ruleSql(['github.com/acme/shop', 'github.com/my_org/*'])).toEqual({ exact: ['github.com/acme/shop'], like: ['github.com/my\\_org/_%'] })
  })
})

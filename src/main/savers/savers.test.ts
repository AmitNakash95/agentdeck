import { describe, expect, it } from 'vitest'
import { SAVERS, SAVER_COMMANDS, SAVER_IDS, saverInfo, saverSha256, saversMarkdown, saversOf } from './index'

describe('the token saver catalog', () => {
  it('has the first three savers and the commands they ship', () => {
    expect(SAVER_IDS).toEqual(['github', 'files', 'linear'])
    expect([...SAVER_COMMANDS].sort()).toEqual(['ad-linear', 'ad-map', 'ad-pr', 'ad-show'])
  })

  it('ships real scripts: each starts with a node shebang and a usage line', () => {
    for (const s of SAVERS)
      for (const c of s.scripts) {
        expect(c.content.startsWith('#!/usr/bin/env node\n')).toBe(true)
        expect(c.content).toContain(`Usage: ${c.name}`)
        expect(c.use.length).toBeGreaterThan(20)
      }
  })

  it('keeps each script read-only and inside what it promises (the audit a reviewer would do)', () => {
    const all = (id: string) => SAVERS.find((s) => s.id === id)!.scripts.map((c) => c.content).join('\n')
    for (const s of SAVERS) {
      const text = all(s.id)
      expect(text).not.toMatch(/\beval\s*\(|new Function|child_process.*exec\(|\bcurl\b|\bwget\b|\bnc\b|writeFile|appendFile|unlink|rmSync|rename|mkdirSync|createWriteStream/)
      expect(text).not.toMatch(/telemetry|analytics|sentry/i)
    }
    // Network: only Linear's own API, only from the Linear saver.
    expect(all('github')).not.toMatch(/fetch\(|https?\.request|net\.connect/)
    expect(all('files')).not.toMatch(/fetch\(|https?\.request|net\.connect/)
    expect((all('linear').match(/https?:\/\/[^\s'"`)]+/g) ?? []).filter((u) => !/linear\.app/.test(u))).toEqual([])
    // Only gh and git are ever started, never a shell.
    expect([...all('github').matchAll(/execFileSync\('([^']+)'/g)].map((m) => m[1])).toEqual(['gh'])
    expect([...all('files').matchAll(/execFileSync\('([^']+)'/g)].map((m) => m[1])).toEqual(['git', 'git'])
    expect(all('linear')).not.toContain('child_process')
    // The one environment variable read is the Linear key.
    expect([...all('linear').matchAll(/env\.([A-Z_]+)/g)].map((m) => m[1])).toEqual(['LINEAR_API_KEY'])
    expect(all('files') + all('github')).not.toContain('process.env')
  })

  it('describes each saver with a digest per command, and changes the digest when a script changes', () => {
    const info = saverInfo(SAVERS[1])
    expect(info.commands.map((c) => c.name)).toEqual(['ad-map', 'ad-show'])
    expect(info.commands.every((c) => /^[0-9a-f]{64}$/.test(c.sha256))).toBe(true)
    expect(info.sha256).toBe(saverSha256(SAVERS[1]))
    const edited = { ...SAVERS[1], scripts: [{ ...SAVERS[1].scripts[0], content: SAVERS[1].scripts[0].content + '\n' }, SAVERS[1].scripts[1]] }
    expect(saverSha256(edited)).not.toBe(info.sha256)
    expect(Object.keys(info)).toEqual(['id', 'title', 'summary', 'needs', 'sha256', 'commands']) // nothing but metadata goes to the screen
  })

  it('picks savers by id, ignoring ids it does not know', () => {
    expect(saversOf(['linear', 'nope', 'github']).map((s) => s.id)).toEqual(['github', 'linear'])
    expect(saversOf([])).toEqual([])
  })

  it('writes the TOOLS.md section only when something is on', () => {
    expect(saversMarkdown([])).toEqual([])
    const md = saversMarkdown(saversOf(['files', 'github'])).join('\n')
    expect(md).toContain('## Token savers')
    expect(md).toContain('They only read.')
    expect(md).toContain('- `.agentdeck/bin/ad-pr`:')
    expect(md).toContain('- `.agentdeck/bin/ad-show`:')
    expect(md).not.toContain('ad-linear')
  })
})

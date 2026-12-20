import { describe, expect, it } from 'vitest'
import { addSeen, cleanTag, cleanTags, fileName, findSecret, linkTarget, markSuperseded, parseNote, projectFolder, renderNote, splitFrontmatter, summary, type Note } from './note'

const base: Note = {
  id: 'n-1',
  title: 'Start the db: before pytest',
  type: 'fix',
  project: 'github.com/acme/shop',
  tags: ['postgres', 'testing'],
  status: 'active',
  created: '2026-12-20',
  updated: '2026-12-20',
  author: 'Amit',
  agent: 'claude',
  source: 'session "flaky test"',
  related: ['Reset the shop database'],
  supersedes: '',
  share: '',
  team: '',
  possibleDuplicate: '',
  body: '**When:** pytest hangs.\n**Do:** `docker compose up -d db`.'
}

describe('note format', () => {
  it('round-trips through Markdown', () => {
    const back = parseNote(renderNote(base))!
    expect(back).toMatchObject({ ...base, body: base.body })
  })
  it('reads hand-written frontmatter: block lists, quotes, unknown keys, no frontmatter at all', () => {
    const n = parseNote('---\ntitle: "A: b"\ntags:\n  - Docker\n  - "ci/cd"\nstatus: superseded\ncolor: red\n---\nHello\n')!
    expect(n).toMatchObject({ title: 'A: b', tags: ['docker', 'ci/cd'], status: 'superseded', type: 'lesson' })
    expect(parseNote('# Plain note\n\ntext')!.title).toBe('Plain note')
    expect(parseNote('just text', 'x.md', 'From the file name')!.title).toBe('From the file name')
    expect(parseNote('')).toBeNull()
    expect(splitFrontmatter('no front').data).toEqual({})
  })
  it('drops the generated Related section from the body, and the repeated heading', () => {
    const n = parseNote(renderNote(base))!
    expect(n.body).not.toContain('Related')
    expect(n.related).toEqual(['Reset the shop database'])
  })
  it('adds "seen again" below one marker and leaves the rest alone', () => {
    const t = renderNote(base)
    const once = addSeen(t, 'Seen again 2026-12-21', '2026-12-21')
    const twice = addSeen(once, 'Seen again 2026-12-22', '2026-12-22')
    expect(twice.match(/agentdeck:seen/g)).toHaveLength(1)
    expect(twice).toContain('updated: 2026-12-22')
    expect(twice).toContain('- Seen again 2026-12-21')
    expect(twice).toContain('- Seen again 2026-12-22')
    expect(twice.replace(/updated:.*\n/, '')).toContain('**Do:**')
  })
  it('marks a note superseded', () => {
    expect(markSuperseded(renderNote(base), '2027-01-01')).toContain('status: superseded')
  })
  it('summarises by the When line, else the first sentence', () => {
    expect(summary(base)).toBe('pytest hangs.')
    expect(summary({ body: 'First line here.\nSecond.' })).toBe('First line here.')
    expect(summary({ body: 'x'.repeat(300) }).length).toBeLessThanOrEqual(161)
  })
})

describe('names', () => {
  it('makes safe file names', () => {
    expect(fileName('Why `a/b: c?` fails | #1')).toBe('Why `a b c ` fails 1')
    expect(fileName('..')).toBe('Untitled')
    expect(fileName('CON')).toBe('CON note')
    expect(fileName('word '.repeat(60)).length).toBeLessThanOrEqual(100)
    expect(fileName('x'.repeat(300)).length).toBe(100)
    expect(projectFolder('github.com/acme/shop')).toBe('github.com-acme-shop')
    expect(projectFolder('///')).toBe('project')
  })
  it('cleans tags and links', () => {
    expect(cleanTag('#CI / CD')).toBe('ci-/-cd')
    expect(cleanTags('a, A, b,,#c')).toEqual(['a', 'b', 'c'])
    expect(cleanTags(Array.from({ length: 20 }, (_, i) => `t${i}`))).toHaveLength(8)
    expect(cleanTags(5)).toEqual([])
    expect(linkTarget('[[Some note|alias]]')).toBe('Some note')
    expect(linkTarget('Some/note')).toBe('Some note')
  })
})

describe('secrets', () => {
  it('finds keys and tokens, not talk about them', () => {
    expect(findSecret('key AKIAIOSFODNN7EXAMPLE')).toMatch(/AWS/)
    expect(findSecret('-----BEGIN RSA PRIVATE KEY-----')).toMatch(/private key/)
    expect(findSecret(`token ghp_${'a'.repeat(36)}`)).toMatch(/GitHub/)
    expect(findSecret('API_KEY=abcd1234efgh5678ijkl')).toMatch(/password or token/)
    expect(findSecret('The token is stored in 1Password, item "shop api".')).toBeNull()
    expect(findSecret('set password: <your password here>')).toBeNull()
    expect(findSecret('token: aaaaaaaaaaaaaaaaaaaa')).toBeNull()
  })
})

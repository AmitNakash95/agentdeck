import { describe, expect, it } from 'vitest'
import { CONTEXT_FILE, CONTEXT_LIMITS, CONTEXT_POINTER, TEAM_SCOPE, cleanSet, isProjectScope, layersFor, normalizeScope, renderContext, safeFileName } from './context'

const names = { team: 'Acme', project: 'github.com/acme/shop' }

describe('safeFileName', () => {
  it('keeps a plain name and flattens anything else to one safe name', () => {
    expect(safeFileName('architecture.md')).toBe('architecture.md')
    expect(safeFileName('My Notes (v2).md')).toBe('My-Notes-v2-.md')
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('C:\\Users\\me\\guide.txt')).toBe('guide.txt')
  })
  it('refuses dot files and empty names', () => {
    expect(safeFileName('.env')).toBe('env')
    expect(() => safeFileName('')).toThrow()
    expect(() => safeFileName('...')).toThrow()
  })
})

describe('cleanSet', () => {
  it('trims the preprompt and defaults to extending', () => {
    expect(cleanSet({ prompt: '  Be brief.\r\nThanks.  ' })).toEqual({ prompt: 'Be brief.\nThanks.', mode: 'extend', files: [] })
    expect(cleanSet({ prompt: 'x', mode: 'replace' }).mode).toBe('replace')
    expect(cleanSet({ prompt: 'x', mode: 'whatever' }).mode).toBe('extend')
  })
  it('refuses a preprompt over the limit', () => {
    expect(() => cleanSet({ prompt: 'a'.repeat(CONTEXT_LIMITS.prompt + 1) })).toThrow(/limit/)
    expect(() => cleanSet({ prompt: 'a'.repeat(CONTEXT_LIMITS.prompt) })).not.toThrow()
  })
  it('refuses too many, too large, duplicate, binary and badly named files', () => {
    const f = (name: string, content = 'x') => ({ name, content })
    expect(() => cleanSet({ files: Array.from({ length: CONTEXT_LIMITS.files + 1 }, (_, i) => f(`f${i}.md`)) })).toThrow(/At most/)
    expect(() => cleanSet({ files: [f('big.md', 'a'.repeat(CONTEXT_LIMITS.fileBytes + 1))] })).toThrow(/per file/)
    expect(() => cleanSet({ files: [f('a.md'), f('A.md')] })).toThrow(/Two files/)
    expect(() => cleanSet({ files: [f('a.bin', 'ab\0cd')] })).toThrow(/not a text file/)
    expect(() => cleanSet({ files: [{ name: 'a.md', content: 5 as unknown as string }] })).toThrow(/text/)
    expect(() => cleanSet({ files: [f('')] })).toThrow()
  })
  it('refuses a set over the total limit even when every file fits', () => {
    const files = Array.from({ length: 4 }, (_, i) => ({ name: `f${i}.md`, content: 'a'.repeat(CONTEXT_LIMITS.fileBytes) }))
    expect(() => cleanSet({ files })).toThrow(/per set/)
  })
  it('counts bytes, not characters', () => {
    const content = 'é'.repeat(CONTEXT_LIMITS.fileBytes / 2 + 1)
    expect(() => cleanSet({ files: [{ name: 'a.md', content }] })).toThrow(/per file/)
  })
  it('stores a file name flattened, never a path', () => {
    expect(cleanSet({ files: [{ name: '../x/notes.md', content: 'hi' }] }).files[0].name).toBe('notes.md')
  })
})

describe('scopes', () => {
  it('reads a repository key from what a person types', () => {
    expect(normalizeScope('git@github.com:Acme/Shop.git')).toBe('github.com/acme/shop')
    expect(normalizeScope('https://github.com/Acme/Shop/')).toBe('github.com/acme/shop')
    expect(normalizeScope('local/shop')).toBe('local/shop')
    expect(normalizeScope(' Team ')).toBe(TEAM_SCOPE)
  })
  it('tells a project from the team', () => {
    expect(isProjectScope('github.com/acme/shop')).toBe(true)
    expect(isProjectScope('local/shop')).toBe(true)
    expect(isProjectScope(TEAM_SCOPE)).toBe(false)
    expect(isProjectScope('shop')).toBe(false)
  })
})

describe('layersFor', () => {
  const team = { prompt: 'Team rule', files: [{ name: 'style.md', content: 'x' }] }
  const project = { prompt: 'Project rule', files: [], mode: 'extend' as const }
  it('gives the team then the project', () => {
    expect(layersFor(team, project, names).map((l) => l.scope)).toEqual([TEAM_SCOPE, 'project'])
  })
  it('lets a project replace the team’s set', () => {
    expect(layersFor(team, { ...project, mode: 'replace' }, names).map((l) => l.scope)).toEqual(['project'])
  })
  it('keeps the team’s set when a replacing project set is empty', () => {
    expect(layersFor(team, { prompt: '', files: [], mode: 'replace' }, names).map((l) => l.scope)).toEqual([TEAM_SCOPE])
  })
  it('leaves out empty sets, and is empty with none', () => {
    expect(layersFor({ prompt: ' ', files: [] }, null, names)).toEqual([])
    expect(layersFor(null, project, names)).toHaveLength(1)
  })
})

describe('renderContext', () => {
  it('is empty with nothing, and otherwise says where each part comes from and lists the files', () => {
    expect(renderContext([])).toBe('')
    const text = renderContext(layersFor({ prompt: 'Use tabs.', files: [{ name: 'style.md', content: 'abc' }] }, { prompt: 'Run npm test.', files: [{ name: 'style.md', content: 'zz' }], mode: 'extend' }, names))
    expect(text).toContain('## Team Acme')
    expect(text).toContain('Use tabs.')
    expect(text).toContain('## Project github.com/acme/shop')
    // A team file and a project file with the same name live apart.
    expect(text).toContain('`.agentdeck/initial/team/style.md`')
    expect(text).toContain('`.agentdeck/initial/project/style.md`')
    expect(text.indexOf('Use tabs.')).toBeLessThan(text.indexOf('Run npm test.'))
  })
  it('keeps a team name from breaking out of its heading', () => {
    expect(renderContext(layersFor({ prompt: 'x', files: [] }, null, { team: 'A\n# Evil', project: '' }))).toContain('## Team A # Evil')
  })
})

describe('the pointer sentence', () => {
  it('names the file and has nothing a shell would expand', () => {
    expect(CONTEXT_POINTER).toContain(`.agentdeck/${CONTEXT_FILE}`)
    expect(CONTEXT_POINTER).not.toMatch(/[$`"'\\]/)
  })
})

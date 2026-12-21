import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./store', () => ({ HOME: mkdtempSync(join(tmpdir(), 'adk-home-')) }))
const { linuxAutostart, loadSettings, sanitize, saveSettings } = await import('./settings')
const { DEFAULT_SETTINGS } = await import('../shared/types')

describe('settings', () => {
  it('falls back to defaults when the file is missing or broken', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adk-set-'))
    expect(loadSettings(join(dir, 'none.json'))).toEqual(DEFAULT_SETTINGS)
    writeFileSync(join(dir, 'bad.json'), '{not json')
    expect(loadSettings(join(dir, 'bad.json'))).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps valid values and replaces invalid ones', () => {
    expect(sanitize({ theme: 'light', textSize: 'huge', tray: 'yes', openAtLogin: true, contrast: 'more' })).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'light',
      openAtLogin: true,
      contrast: 'more'
    })
  })

  describe('look (Glass, Graphite, Slate, Sage, Sand)', () => {
    it('defaults to glass, so an older settings file keeps the look people know', () => {
      expect(DEFAULT_SETTINGS.look).toBe('glass')
      expect(sanitize({ theme: 'dark' }).look).toBe('glass')
      expect(sanitize(undefined).look).toBe('glass')
    })

    it.each(['glass', 'graphite', 'slate', 'sage', 'sand'])('keeps %s', (look) => expect(sanitize({ look }).look).toBe(look))

    it.each([['Sage'], ['SAGE'], ['sage '], ['paper'], [''], [null], [5], [true], [{}], [['sage']], ['__proto__']])('replaces %j with glass', (look) => {
      expect(sanitize({ look }).look).toBe('glass')
    })

    it('does not let a bad look spoil the other settings', () => {
      expect(sanitize({ look: 'neon', theme: 'light', textSize: 'large' })).toMatchObject({ look: 'glass', theme: 'light', textSize: 'large' })
    })

    it('is saved to the file and read back', () => {
      const file = join(mkdtempSync(join(tmpdir(), 'adk-set-')), 'settings.json')
      saveSettings({ ...DEFAULT_SETTINGS, look: 'sand' }, file)
      expect(JSON.parse(readFileSync(file, 'utf8')).look).toBe('sand')
      expect(loadSettings(file).look).toBe('sand')
    })
  })

  describe('hostile or damaged files', () => {
    it.each([['null'], ['[]'], ['"text"'], ['42'], ['{"theme": {"x": 1}}'], ['{"agentModels": null}'], ['{"agentModels": 5}']])('survives %s', (text) => {
      const file = join(mkdtempSync(join(tmpdir(), 'adk-set-')), 's.json')
      writeFileSync(file, text)
      expect(loadSettings(file)).toEqual(DEFAULT_SETTINGS)
    })

    it('limits long folders and ignores unknown or unsafe model names', () => {
      const s = sanitize({ backupDir: 'x'.repeat(5000), knowledgeDir: 'y'.repeat(5000), agentModels: { claude: 'opus', nope: 'x', codex: 'a b; echo hi', gemini: 5 } })
      expect(s.backupDir).toHaveLength(1024)
      expect(s.knowledgeDir).toHaveLength(1024)
      expect(s.agentModels).toEqual({ claude: 'opus' })
    })

    it('keeps how many backups to keep within 1 to 1000', () => {
      for (const bad of [0, -1, 1001, 2.5, '5', NaN, Infinity]) expect(sanitize({ backupKeep: bad }).backupKeep).toBe(DEFAULT_SETTINGS.backupKeep)
      expect(sanitize({ backupKeep: 1 }).backupKeep).toBe(1)
      expect(sanitize({ backupKeep: 1000 }).backupKeep).toBe(1000)
    })

    it('never returns settings it was not asked about (no prototype pollution)', () => {
      const s = sanitize(JSON.parse('{"__proto__": {"polluted": true}, "constructor": {"x": 1}}'))
      expect((s as unknown as Record<string, unknown>).polluted).toBeUndefined()
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    })
  })

  it('checks the knowledge vault settings', () => {
    expect(sanitize({ knowledgeDir: '/v', knowledgeEmbeddings: true, knowledgeModel: 'nomic-embed-text' })).toMatchObject({ knowledgeDir: '/v', knowledgeEmbeddings: true, knowledgeModel: 'nomic-embed-text' })
    expect(sanitize({ knowledgeDir: 5, knowledgeEmbeddings: 'yes', knowledgeModel: 'a b; c' })).toMatchObject({ knowledgeDir: '', knowledgeEmbeddings: false, knowledgeModel: 'bge-m3' })
  })

  it('round-trips through the file', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'adk-set-')), 'nested', 'settings.json')
    const s = { ...DEFAULT_SETTINGS, theme: 'dark' as const, textSize: 'larger' as const, focusRings: true }
    saveSettings(s, file)
    expect(loadSettings(file)).toEqual(s)
  })
})

describe('linuxAutostart', () => {
  it('writes a desktop entry that starts this app hidden, and removes it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adk-auto-'))
    const file = linuxAutostart(true, '/opt/Agent Deck/agentdeck', dir)
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('[Desktop Entry]')
    expect(text).toContain('Exec="/opt/Agent Deck/agentdeck" --hidden')
    linuxAutostart(false, '/opt/Agent Deck/agentdeck', dir)
    expect(existsSync(file)).toBe(false)
  })

  it('escapes characters the desktop entry format treats specially', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adk-auto-'))
    const text = readFileSync(linuxAutostart(true, '/tmp/a"b$c', dir), 'utf8')
    expect(text).toContain('Exec="/tmp/a\\"b\\$c" --hidden')
  })
})

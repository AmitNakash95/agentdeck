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

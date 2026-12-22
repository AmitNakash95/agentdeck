import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { APP_ID, downloadFile, pickFile, replaceableBundle, SWAP_SCRIPT, swapAfterQuit, unpackMac } from './self-update'

const temp = () => mkdtempSync(join(tmpdir(), 'agentdeck-su-'))
const files = ['AgentDeck-mac-arm64.zip', 'AgentDeck-mac-x64.zip', 'AgentDeck-mac-arm64.dmg', 'AgentDeck-linux-amd64.deb'].map((url) => ({ url, sha512: 'x' }))
const unix = process.platform !== 'win32'

describe('choosing and fetching the file', () => {
  it('takes this chip’s zip or the deb, and never a path', () => {
    expect(pickFile(files, 'mac', 'x64')?.url).toBe('AgentDeck-mac-x64.zip')
    expect(pickFile(files, 'deb', 'x64')?.url).toBe('AgentDeck-linux-amd64.deb')
    expect(pickFile([{ url: '../../evil-arm64.zip', sha512: 'x' }], 'mac', 'arm64')).toBeUndefined()
  })

  it('keeps a download only when its sha512 matches', async () => {
    const body = 'the app'
    const sha512 = createHash('sha512').update(body).digest('base64')
    const get = vi.fn(async () => new Response(body, { headers: { 'content-length': String(body.length) } })) as unknown as typeof fetch
    const seen: number[] = []
    const path = await downloadFile('1.2.0', { url: 'a.zip', sha512 }, temp(), (n) => seen.push(n), get)
    expect(readFileSync(path, 'utf8')).toBe(body)
    expect(seen.at(-1)).toBe(100)
    expect(vi.mocked(get).mock.calls[0][0]).toContain('/releases/download/v1.2.0/a.zip')
    const dir = temp()
    await expect(downloadFile('1.2.0', { url: 'a.zip', sha512: 'wrong' }, dir, () => {}, get)).rejects.toThrow('checksum')
    expect(existsSync(join(dir, 'a.zip'))).toBe(false)
    await expect(downloadFile('1.2.0', { url: 'a.zip', sha512 }, dir, () => {}, async () => new Response(null, { status: 404 }))).rejects.toThrow('404')
  })

  it('accepts only an intact AgentDeck', async () => {
    const exec = (id: string) => vi.fn(async () => ({ stdout: `${id}\n`, stderr: '' })) as never
    expect(await unpackMac('/z.zip', exec(APP_ID))).toMatch(/AgentDeck\.app$/)
    await expect(unpackMac('/z.zip', exec('com.other'))).rejects.toThrow('not AgentDeck')
  })
})

describe.skipIf(!unix)('replacing the app', () => {
  const app = (name: string, content: string) => {
    const bundle = join(temp(), name)
    mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(bundle, 'Contents', 'MacOS', 'AgentDeck'), content)
    return bundle
  }

  it('only where it can', () => {
    const bundle = app('AgentDeck.app', 'x')
    expect(replaceableBundle(join(bundle, 'Contents/MacOS/AgentDeck'))).toBe(bundle)
    expect(replaceableBundle('/Volumes/AgentDeck/AgentDeck.app/Contents/MacOS/AgentDeck')).toBeNull()
    expect(replaceableBundle('/usr/bin/node')).toBeNull()
    expect(replaceableBundle('/nowhere/AgentDeck.app/Contents/MacOS/AgentDeck')).toBeNull()
  })

  it('swaps after the old process is gone, and keeps the old one if the new is missing', () => {
    const run = (next: string, current: string) => spawnSync('/bin/sh', ['-c', SWAP_SCRIPT, 'x', '999999', next, current], { env: { ...process.env, OPEN: 'true' } })
    const current = app('AgentDeck.app', 'old')
    run(app('AgentDeck.app', 'new'), current)
    expect(readFileSync(join(current, 'Contents/MacOS/AgentDeck'), 'utf8')).toBe('new')
    run(join(temp(), 'missing.app'), current)
    expect(readFileSync(join(current, 'Contents/MacOS/AgentDeck'), 'utf8')).toBe('new')
    expect(existsSync(`${current}.previous`)).toBe(false)
    // Detached: it outlives the app that started it.
    expect(() => swapAfterQuit('/nonexistent', '/nonexistent', 999999)).not.toThrow()
  })
})

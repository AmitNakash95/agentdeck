import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke, linkDir, quoteArg, runInShell, shellArgs, unlinkDir, userShell, which } from './platform'

const win = process.platform === 'win32'

describe('platform', () => {
  it('picks a shell that exists for this OS', () => {
    expect(userShell()).toMatch(win ? /powershell/i : /^\//)
  })

  it('runs commands in a login shell on macOS and Linux, PowerShell on Windows', () => {
    expect(shellArgs('echo hi')).toEqual(win ? ['-NoLogo', '-Command', 'echo hi'] : ['-l', '-i', '-c', 'echo hi'])
    expect(shellArgs()).toEqual(win ? ['-NoLogo'] : ['-l', '-i'])
  })

  it('quotes single quotes safely', () => {
    expect(quoteArg("it's")).toBe(win ? "'it''s'" : `'it'\\''s'`)
  })

  it('calls programs at quoted paths', () => {
    expect(invoke('/x y/z')).toBe(win ? "& '/x y/z'" : "'/x y/z'")
  })
})

describe.skipIf(win)('the user\'s shell, with a stand-in home', () => {
  // /bin/sh with an empty HOME: nothing from your own startup files is read.
  beforeEach(() => {
    vi.stubEnv('SHELL', '/bin/sh')
    vi.stubEnv('HOME', mkdtempSync(join(tmpdir(), 'adk-home-')))
  })
  afterEach(() => vi.unstubAllEnvs())

  it('uses $SHELL, else zsh on macOS and bash elsewhere', () => {
    expect(userShell()).toBe('/bin/sh')
    vi.stubEnv('SHELL', '')
    expect(userShell()).toBe(process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
  })

  it('runs a command line in it, in a folder', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'adk-run-')))
    const { stdout } = await runInShell('echo "$0" && pwd', dir)
    expect(stdout.trim().split('\n')).toEqual([expect.stringMatching(/sh$/), dir])
    await expect(runInShell('exit 3')).rejects.toThrow()
  })

  it('finds commands on PATH, and null for one that is not there', async () => {
    expect(await which('sh')).toMatch(/^\/.*\/sh$/)
    expect(await which('agentdeck-no-such-command-xyz')).toBeNull()
    // The name is quoted: shell syntax in it is a name, not a command.
    const marker = join(realpathSync(mkdtempSync(join(tmpdir(), 'adk-which-'))), 'ran')
    expect(await which(`sh; touch ${marker}`)).toBeNull()
    expect(existsSync(marker)).toBe(false)
  })
})

describe('folder links', () => {
  it('links a folder, and removes only the link', () => {
    const root = mkdtempSync(join(tmpdir(), 'adk-link-'))
    const target = join(root, 'target')
    mkdirSync(target)
    writeFileSync(join(target, 'f.txt'), 'kept')
    const link = join(root, 'link')
    linkDir(target, link)
    expect(readFileSync(join(link, 'f.txt'), 'utf8')).toBe('kept')
    unlinkDir(link)
    expect(existsSync(link)).toBe(false)
    expect(readFileSync(join(target, 'f.txt'), 'utf8')).toBe('kept')
  })

  it('leaves a real folder and a missing path alone', () => {
    const root = mkdtempSync(join(tmpdir(), 'adk-link-'))
    unlinkDir(root)
    expect(existsSync(root)).toBe(true)
    expect(() => unlinkDir(join(root, 'missing'))).not.toThrow()
  })
})

import { describe, expect, it } from 'vitest'
import { invoke, quoteArg, shellArgs, userShell } from './platform'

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

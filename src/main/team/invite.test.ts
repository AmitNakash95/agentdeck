import { describe, expect, it } from 'vitest'
import { decodeInvite, encodeInvite, shareableUrl } from './invite'

describe('invite codes', () => {
  const invite = { url: 'https://team.example.com', token: 'adm_secret', kind: 'selfhosted' as const, team: 'Acme' }

  it('round-trip every field', () => expect(decodeInvite(encodeInvite(invite))).toEqual(invite))

  it.each(['gcp', 'aws', 'railway', 'cloud'] as const)('work for %s teams', (kind) => {
    expect(decodeInvite(encodeInvite({ ...invite, kind })).kind).toBe(kind)
  })

  it('tolerate whitespace around a pasted code', () => {
    expect(decodeInvite(`  ${encodeInvite(invite)}\n`).token).toBe('adm_secret')
  })

  it('explain what is wrong with something that is not a code', () => {
    expect(() => decodeInvite('hello')).toThrow(/not an AgentDeck invite/)
  })

  it('explain a damaged code', () => {
    expect(() => decodeInvite('adk1_' + 'x'.repeat(20))).toThrow(/damaged/)
  })

  it('reject a code for an unknown backend', () => {
    const forged = 'adk1_' + Buffer.from(JSON.stringify({ u: 'http://x', t: 't', k: 'ftp' })).toString('base64url')
    expect(() => decodeInvite(forged)).toThrow(/damaged/)
  })
})

describe('shareableUrl', () => {
  it('keeps public URLs as they are', () => expect(shareableUrl('https://team.example.com')).toBe('https://team.example.com'))
  it('never hands teammates a localhost address', () => {
    expect(shareableUrl('http://127.0.0.1:8787')).not.toMatch(/127\.0\.0\.1|localhost/)
  })
})

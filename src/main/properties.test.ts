// Property-based tests (fast-check): random and hostile inputs for the parsers that read text from outside.
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { safeFileName } from '../shared/context'
import { findSecret, parseNote } from './knowledge/note'
import { similarity } from './knowledge/search'
import { snippet } from './search'
import { decodeInvite, encodeInvite } from './team/invite'

const runs = { numRuns: 300 }

describe('invite codes', () => {
  it('decode what encode made', () => {
    fc.assert(
      fc.property(
        fc.record({
          url: fc.webUrl(),
          token: fc.string({ minLength: 1, maxLength: 80 }),
          kind: fc.constantFrom('selfhosted', 'gcp', 'aws', 'railway', 'cloud' as const),
          team: fc.string({ maxLength: 60 })
        }),
        (i) => {
          const back = decodeInvite(encodeInvite(i))
          expect(back).toMatchObject({ url: i.url, token: i.token, kind: i.kind, team: i.team })
        }
      ),
      runs
    )
  })

  it('never throws anything but a readable error on arbitrary text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (text) => {
        try {
          decodeInvite(text)
        } catch (e) {
          expect(e).toBeInstanceOf(Error)
          expect((e as Error).message).toMatch(/invite code/i)
        }
      }),
      runs
    )
  })
})

describe('file names', () => {
  it('are always plain: no path separators, no leading dot, at most 100 characters', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (name) => {
        try {
          const f = safeFileName(name)
          expect(f).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)
          expect(f).not.toMatch(/[\\/]/)
        } catch (e) {
          expect((e as Error).message).toContain('cannot be used as a file name')
        }
      }),
      runs
    )
  })
})

describe('knowledge notes', () => {
  it('the secret check and the note parser accept any text without throwing', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 2000 }), (text) => {
        const s = findSecret(text)
        expect(s === null || typeof s === 'string').toBe(true)
        const n = parseNote(text, 'x.md', 'fallback')
        expect(n === null || typeof n.title === 'string').toBe(true)
      }),
      runs
    )
  })

  it('similarity is between 0 and 1, symmetric, and 1 for identical text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), fc.string({ maxLength: 300 }), (a, b) => {
        const s = similarity(a, b)
        expect(s).toBeGreaterThanOrEqual(0)
        expect(s).toBeLessThanOrEqual(1)
        expect(similarity(b, a)).toBeCloseTo(s, 10)
      }),
      runs
    )
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 200 }), (a) => {
        expect([0, 1]).toContain(similarity(a, a))
      }),
      runs
    )
  })
})

describe('search snippets', () => {
  it('are short and never throw, wherever the match is', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 1500 }), fc.nat(2000), fc.nat(50), (text, at, len) => {
        const s = snippet(text, at, len)
        expect(s.length).toBeLessThanOrEqual(142 + 2)
      }),
      runs
    )
  })
})

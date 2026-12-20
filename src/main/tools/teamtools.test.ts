import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SharedTool } from '../../shared/types'
import { contextSlug } from '../store'
import { ToolFinder, sha256 } from './index'

const repoKey = 'github.com/acme/shop'
const shared = (over: Partial<SharedTool> = {}): SharedTool => {
  const content = over.content ?? '#!/bin/sh\nnpm test --silent\n'
  return {
    id: 't1',
    repoKey,
    repoName: 'shop',
    type: 'command',
    name: 'quick-test',
    description: 'Run the tests quietly',
    content,
    sha256: sha256(content),
    author: 'Dana',
    status: 'approved',
    createdAt: '2026-12-20T10:00:00Z',
    ...over
  }
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'tt-'))
  const ctx = join(root, 'context')
  const dir = join(ctx, 'team-a', contextSlug(repoKey))
  mkdirSync(dir, { recursive: true })
  const finder = new ToolFinder(() => [], join(root, 'tools.json'), ctx)
  return { finder, dir, root, ctx }
}

describe('team tools', () => {
  it('runs an approved command only after you trust its exact content', () => {
    const { finder, dir } = setup()
    finder.setTeamTools('team-a', [shared()])
    expect(existsSync(join(dir, 'bin', 'quick-test'))).toBe(false)
    expect(finder.teamView('team-a')[0]).toMatchObject({ trusted: false, changed: false, tampered: false })

    finder.trust('t1', shared().sha256)
    expect(readFileSync(join(dir, 'bin', 'quick-test'), 'utf8')).toContain('npm test')
    expect(readFileSync(join(dir, 'TOOLS.md'), 'utf8')).toContain('quick-test')

    // A new version needs trust again; until then it does not run.
    const v2 = shared({ content: '#!/bin/sh\nnpm test -- --bail\n' })
    finder.setTeamTools('team-a', [v2])
    expect(finder.teamView('team-a')[0]).toMatchObject({ trusted: false, changed: true })
    expect(existsSync(join(dir, 'bin', 'quick-test'))).toBe(false)
    expect(() => finder.trust('t1', shared().sha256)).toThrow(/changed since you read it/)
    finder.trust('t1', v2.sha256)
    expect(readFileSync(join(dir, 'bin', 'quick-test'), 'utf8')).toContain('--bail')

    // Trust survives a restart (it is saved), and untrusting stops it.
    finder.untrust('t1')
    expect(existsSync(join(dir, 'bin', 'quick-test'))).toBe(false)
  })

  it('refuses content that does not match its hash, skips proposals, and stops retired tools', () => {
    const { finder, dir } = setup()
    const bad = shared({ id: 't2', sha256: sha256('something else') })
    finder.setTeamTools('team-a', [bad, shared({ id: 't3', name: 'draft', status: 'proposed' })])
    expect(finder.teamView('team-a').find((t) => t.id === 't2')?.tampered).toBe(true)
    expect(() => finder.trust('t2', bad.sha256)).toThrow()
    expect(() => finder.trust('t3', shared().sha256)).not.toThrow()
    expect(existsSync(join(dir, 'bin', 'draft'))).toBe(false) // trusted, but not approved

    const note = shared({ id: 'n1', type: 'note', name: 'build-note', content: 'Run make build-fast, not make build.' })
    finder.setTeamTools('team-a', [note])
    expect(readFileSync(join(dir, 'TOOLS.md'), 'utf8')).toContain('make build-fast')
    finder.setTeamTools('team-a', []) // retired by the admin
    expect(existsSync(join(dir, 'TOOLS.md'))).toBe(false)
  })

  it('keeps team tools to the team that approved them', () => {
    const { finder, ctx } = setup()
    const other = join(ctx, 'team-b', contextSlug(repoKey))
    mkdirSync(other, { recursive: true })
    finder.setTeamTools('team-a', [shared({ type: 'note', content: 'A note for team A only.' })])
    expect(existsSync(join(other, 'TOOLS.md'))).toBe(false)
  })
})

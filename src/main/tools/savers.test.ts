import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Session, SharedTool } from '../../shared/types'
import { SAVERS } from '../savers'
import { contextSlug } from '../store'
import { ToolFinder, sha256 } from './index'

const repoKey = 'github.com/acme/shop'
const other = 'github.com/acme/api'
const session = (over: Partial<Session> = {}): Session => ({ id: 's1', repoKey, teamId: 'team-a', ...over }) as Session

function setup(sessions: Session[] = [session()]) {
  const root = mkdtempSync(join(tmpdir(), 'sv-'))
  const ctx = join(root, 'context')
  const dirs = {
    a: join(ctx, 'team-a', contextSlug(repoKey)),
    b: join(ctx, 'team-b', contextSlug(repoKey)),
    api: join(ctx, 'team-a', contextSlug(other))
  }
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true })
  const make = () => new ToolFinder(() => sessions, join(root, 'tools.json'), ctx)
  return { finder: make(), make, dirs, root, ctx }
}
const bin = (dir: string) => (existsSync(join(dir, 'bin')) ? readdirSync(join(dir, 'bin')).sort() : [])
const toolsMd = (dir: string) => (existsSync(join(dir, 'TOOLS.md')) ? readFileSync(join(dir, 'TOOLS.md'), 'utf8') : '')

describe('token savers are off until someone switches them on', () => {
  it('delivers nothing by default, to any project', () => {
    const { finder, dirs } = setup()
    finder.deliverAll()
    finder.deliver(repoKey)
    expect(bin(dirs.a)).toEqual([])
    expect(toolsMd(dirs.a)).toBe('')
    expect(finder.saversView().projects).toEqual([{ repoKey, repoName: 'shop', enabled: [] }])
  })

  it('writes the scripts for the project you switched on, and a line for each in TOOLS.md', () => {
    const { finder, dirs } = setup()
    finder.setSaver(repoKey, 'files', true)
    expect(bin(dirs.a)).toEqual(['ad-map', 'ad-show'])
    expect(bin(dirs.b)).toEqual(['ad-map', 'ad-show']) // the same project under another team
    expect(bin(dirs.api)).toEqual([]) // another project: still off
    if (process.platform !== 'win32') expect(statSync(join(dirs.a, 'bin', 'ad-map')).mode & 0o111).toBeGreaterThan(0)
    const md = toolsMd(dirs.a)
    expect(md).toContain('## Token savers')
    expect(md).toContain('.agentdeck/bin/ad-show')
    expect(md).not.toContain('ad-pr')
    // The delivered script is byte for byte the one the app ships (what the fingerprint on screen is of).
    expect(readFileSync(join(dirs.a, 'bin', 'ad-show'), 'utf8')).toBe(SAVERS[1].scripts[1].content)
  })

  it('removes them again when switched off, and everything with them when nothing else is there', () => {
    const { finder, dirs } = setup()
    finder.setSaver(repoKey, 'github', true)
    finder.setSaver(repoKey, 'linear', true)
    expect(bin(dirs.a)).toEqual(['ad-linear', 'ad-pr'])
    finder.setSaver(repoKey, 'github', false)
    expect(bin(dirs.a)).toEqual(['ad-linear'])
    finder.setSaver(repoKey, 'linear', false)
    expect(bin(dirs.a)).toEqual([])
    expect(toolsMd(dirs.a)).toBe('')
    expect(finder.saversView().projects[0].enabled).toEqual([])
  })

  it('remembers the switches across a restart, and delivers them again', () => {
    const { finder, make, dirs } = setup()
    finder.setSaver(repoKey, 'github', true)
    const again = make()
    expect(again.saversView().projects[0].enabled).toEqual(['github'])
    again.deliverAll()
    expect(bin(dirs.a)).toEqual(['ad-pr'])
  })

  it('lists projects with a switch even when they have no session now, and sorts them', () => {
    const { finder } = setup([session(), session({ id: 's2', repoKey: 'github.com/acme/admin' })])
    finder.setSaver('github.com/zed/old', 'github', true)
    expect(finder.saversView().projects.map((p) => `${p.repoName}:${p.enabled.join()}`)).toEqual(['admin:', 'old:github', 'shop:'])
  })

  it('refuses an unknown saver or no project', () => {
    const { finder } = setup()
    expect(() => finder.setSaver(repoKey, 'rm-rf', true)).toThrow('no such token saver')
    expect(() => finder.setSaver('', 'github', true)).toThrow('Pick a project')
    expect(() => finder.optOutSaver('nope', true)).toThrow('no such token saver')
  })

  it('keeps AgentDeck’s own command names away from tools you accept or a team shares', () => {
    const { finder, dirs } = setup()
    const content = '#!/bin/sh\necho mine\n'
    const shared: SharedTool = { id: 't1', repoKey, repoName: 'shop', type: 'command', name: 'ad-pr', description: 'x', content, sha256: sha256(content), author: 'Dana', status: 'approved', createdAt: '2026-12-20T10:00:00Z' }
    finder.setTeamTools('team-a', [shared])
    finder.trust('t1', shared.sha256)
    expect(bin(dirs.a)).toEqual([]) // a team tool called ad-pr is not written, with the saver off
    finder.setSaver(repoKey, 'github', true)
    expect(readFileSync(join(dirs.a, 'bin', 'ad-pr'), 'utf8')).toBe(SAVERS[0].scripts[0].content) // and never replaces the app's own with it on
    expect(() => finder.accept('x', { type: 'command', name: 'ad-map', description: '', content: 'echo' })).toThrow(/taken by AgentDeck|gone/)
  })

  it('does not break TOOLS.md of other tools', () => {
    const { finder, dirs } = setup()
    finder.setSaver(repoKey, 'files', true)
    writeFileSync(join(dirs.a, 'keep.txt'), 'x') // files the app does not own are left alone
    finder.setSaver(repoKey, 'files', false)
    expect(existsSync(join(dirs.a, 'keep.txt'))).toBe(true)
  })
})

describe('token savers for a team', () => {
  it('reach the sessions of that team once its admin switched them on, and nobody else’s', () => {
    const { finder, dirs } = setup([session(), session({ id: 's2', teamId: 'team-b' })])
    finder.setTeamSavers('team-a', ['linear', 'github'])
    expect(bin(dirs.a)).toEqual(['ad-linear', 'ad-pr'])
    expect(bin(dirs.b)).toEqual([]) // another team's folder for the same project
    expect(finder.teamSaverIds('team-a')).toEqual(['github', 'linear'])
    finder.setTeamSavers('team-a', ['github'])
    expect(bin(dirs.a)).toEqual(['ad-pr'])
    finder.setTeamSavers('team-a', [])
    expect(bin(dirs.a)).toEqual([])
  })

  it('add to your own switches, and ignore ids this version of the app does not know', () => {
    const { finder, dirs } = setup()
    finder.setSaver(repoKey, 'files', true)
    finder.setTeamSavers('team-a', ['github', 'from-the-future'])
    expect(bin(dirs.a)).toEqual(['ad-map', 'ad-pr', 'ad-show'])
    expect(finder.teamSaverIds('team-a')).toEqual(['github'])
  })

  it('can be turned off on this computer, which leaves your own project switches alone', () => {
    const { finder, dirs } = setup()
    finder.setSaver(repoKey, 'github', true)
    finder.setTeamSavers('team-a', ['github', 'files'])
    expect(bin(dirs.a)).toEqual(['ad-map', 'ad-pr', 'ad-show'])
    finder.optOutSaver('files', true)
    expect(bin(dirs.a)).toEqual(['ad-pr'])
    finder.optOutSaver('github', true)
    expect(bin(dirs.a)).toEqual(['ad-pr']) // you switched this one on yourself
    expect(finder.saversView().optOut).toEqual(['files', 'github'])
    finder.optOutSaver('files', false)
    expect(bin(dirs.a)).toEqual(['ad-map', 'ad-pr', 'ad-show'])
    finder.optOutSaver('files', false)
    expect(finder.saversView().optOut).toEqual(['github'])
  })

  it('are remembered, so they still apply when the server cannot be reached after a restart', () => {
    const { finder, make, dirs } = setup()
    finder.setTeamSavers('team-a', ['github'])
    finder.setTeamSavers('team-a', ['github']) // same again: nothing changes
    const again = make()
    again.deliverAll()
    expect(bin(dirs.a)).toEqual(['ad-pr'])
  })

  it('are delivered at startup to the projects of your sessions', () => {
    const { finder, make, dirs } = setup([session(), session({ id: 's3', repoKey: other })])
    finder.setTeamSavers('team-a', ['files'])
    const again = make()
    again.deliverAll()
    expect(bin(dirs.a)).toEqual(['ad-map', 'ad-show'])
    expect(bin(dirs.api)).toEqual(['ad-map', 'ad-show'])
  })

  it('read damaged saver state as empty', () => {
    const { root, make } = setup()
    writeFileSync(join(root, 'tools.json'), JSON.stringify({ savers: { projects: 'x' } }))
    expect(() => make().saversView()).not.toThrow()
    writeFileSync(join(root, 'tools.json'), '{ nope')
    expect(make().saversView().projects.every((p) => p.enabled.length === 0)).toBe(true)
  })
})

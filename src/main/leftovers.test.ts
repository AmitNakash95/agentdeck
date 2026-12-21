import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { descendants, leftovers, parseLsofCwd, parsePs, stopLeftovers, treeOf } from './leftovers'

const procs = parsePs(['  10     1 /bin/zsh -l', '  11    10 claude', '  12    11 node next dev', '  13    12 next-server', '  20     1 node vite --port 5173', '  21    20 esbuild', '  30     1 /bin/zsh -il', '  40     1 /Applications/Foo.app/Contents/MacOS/Foo'].join('\n'))
const cwds = parseLsofCwd(['p20', 'fcwd', 'n/wt/s1/web', 'p30', 'n/wt/s1', 'p40', 'n/wt/s1', 'p12', 'n/wt/s1'].join('\n'))

describe('leftovers of a stopped session', () => {
  it('parses ps and lsof', () => {
    expect(procs).toHaveLength(8)
    expect(procs[2]).toEqual({ pid: 12, ppid: 11, cmd: 'node next dev' })
    expect(cwds.get(20)).toBe('/wt/s1/web')
  })

  it('walks the tree below the terminal', () => {
    expect(descendants(procs, 10).sort()).toEqual([11, 12, 13])
  })

  it('takes the terminal tree and detached processes in the worktree, not the user’s shells or apps', () => {
    const found = leftovers(procs, cwds, 10, '/wt/s1', 999).sort()
    // 30 is an interactive shell and 40 an installed app: both stay
    expect(found).toEqual([11, 12, 13, 20, 21])
  })

  it('ignores other worktrees with a shared prefix', () => {
    expect(leftovers(procs, new Map([[20, '/wt/s10']]), undefined, '/wt/s1', 999)).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('stops a server left running in the worktree', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ad-left-')))
    const term = spawn('/bin/sh', ['-c', 'sleep 30 & wait'], { cwd: dir })
    await new Promise((r) => setTimeout(r, 300))
    const before = await treeOf(term.pid!)
    expect(before.length).toBeGreaterThan(0)
    term.kill('SIGKILL')
    const stopped = await stopLeftovers(dir, before)
    expect(stopped).toEqual(expect.arrayContaining(before))
  })
})

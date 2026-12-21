import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const script = (n: string) => fileURLToPath(new URL(`./scripts/${n}.cjs`, import.meta.url))
const load = (n: string) => require(script(n))
const tmp = () => mkdtempSync(join(tmpdir(), 'saver-'))
const run = (n: string, args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}) =>
  spawnSync(process.execPath, [script(n), ...args], { encoding: 'utf8', cwd: opts.cwd, env: { ...process.env, ...opts.env } })

/** A repository with a few files, committed, so `git ls-files` has something to list. */
function repo(files: Record<string, string>) {
  const dir = tmp()
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, '..'), { recursive: true })
    writeFileSync(join(dir, f), text)
  }
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['add', '-A'], { cwd: dir })
  return dir
}

const TS = [
  'import x from "y"',
  '',
  'export const LIMIT = 3',
  '',
  'export interface Shape {',
  '  area(): number',
  '}',
  '',
  'export class Square implements Shape {',
  '  constructor(private side: number) {}',
  '',
  '  area(): number {',
  '    if (this.side < 0) {',
  '      return 0',
  '    }',
  '    return this.side * this.side // a "}" in a comment',
  '  }',
  '',
  '  static of(n: number): Square {',
  '    return new Square(n)',
  '  }',
  '}',
  '',
  'export async function total(shapes: Shape[]): Promise<number> {',
  '  const label = "{ not a block"',
  '  return shapes.reduce((a, s) => a + s.area(), 0)',
  '}',
  '',
  'export type Id = string',
  'const helper = () =>',
  '  42',
  ''
].join('\n')

describe('ad-pr', () => {
  const { summarize, checks, checkState, one } = load('ad-pr')
  const pr = (over = {}) => ({
    number: 34,
    title: 'Suggested lessons',
    state: 'OPEN',
    isDraft: false,
    url: 'https://github.com/acme/app/pull/34',
    headRefName: 'patch/x',
    baseRefName: 'main',
    mergeStateStatus: 'BLOCKED',
    reviewDecision: 'REVIEW_REQUIRED',
    author: { login: 'dana' },
    additions: 12,
    deletions: 3,
    changedFiles: 4,
    statusCheckRollup: [
      { __typename: 'CheckRun', name: 'unit', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/app/runs/1' },
      { __typename: 'CheckRun', name: 'e2e', status: 'IN_PROGRESS', conclusion: '' },
      { __typename: 'StatusContext', context: 'ci/legacy', state: 'SUCCESS' }
    ],
    ...over
  })

  it('says state, checks with failures first, and unresolved comments in a few lines', () => {
    const text = summarize(pr(), [{ isResolved: false, isOutdated: false, path: 'src/a.ts', line: 7, author: 'sam', body: 'Please rename\nthis.' }, { isResolved: true, path: 'b', body: 'x' }], false)
    expect(text).toContain('#34 Suggested lessons [OPEN] main <- patch/x by dana')
    expect(text).toContain('+12 -3 in 4 files · review: REVIEW_REQUIRED · merge: BLOCKED')
    expect(text).toContain('checks: 2 pass, 1 FAIL, 1 pending')
    expect(text).toContain('FAIL    lint https://github.com/acme/app/runs/1')
    expect(text).toContain('PENDING e2e')
    expect(text).not.toContain('unit') // passing checks are only counted
    expect(text).toContain('unresolved: 1')
    expect(text).toContain('src/a.ts:7 @sam: Please rename this.')
    expect(text.split('\n').length).toBeLessThan(14)
  })

  it('lists passing checks with -v, marks drafts and outdated threads, and caps long lists', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ isResolved: false, isOutdated: i === 0, path: `f${i}.ts`, line: i, author: 'a', body: `c${i}` }))
    const text = summarize(pr({ isDraft: true }), many, false)
    expect(text).toContain('[DRAFT]')
    expect(text).toContain('(outdated)')
    expect(text).toContain('… 4 more (ad-pr -v)')
    expect(summarize(pr(), [], true)).toContain('PASS    unit')
    expect(summarize(pr(), [], false)).toContain('unresolved: 0')
  })

  it('copes with a pull request that has no checks, no author and a merged state', () => {
    const text = summarize(pr({ state: 'MERGED', statusCheckRollup: [], author: null, mergeStateStatus: '', mergeable: 'UNKNOWN', reviewDecision: '' }), undefined, false)
    expect(text).toContain('[MERGED]')
    expect(text).toContain('checks: none')
    expect(text).toContain('review: none · merge: UNKNOWN')
  })

  it('classifies check results and keeps the latest run of a name', () => {
    expect(checkState({ status: 'COMPLETED', conclusion: 'SKIPPED' })).toBe('pass')
    expect(checkState({ status: 'COMPLETED', conclusion: 'TIMED_OUT' })).toBe('fail')
    expect(checkState({ status: 'QUEUED' })).toBe('pending')
    expect(checkState({ state: 'ERROR' })).toBe('fail')
    expect(checkState({ state: 'PENDING' })).toBe('pending')
    expect(checks([{ name: 'a', status: 'COMPLETED', conclusion: 'FAILURE' }, { name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }, {}])).toEqual([
      { name: 'a', state: 'pass', url: '' },
      { name: '?', state: 'pending', url: '' }
    ])
    expect(checks(undefined)).toEqual([])
  })

  it('strips control characters and shortens long text', () => {
    expect(one('a\u0000b\u202ec\n\n d', 50)).toBe('a b c d')
    expect(one('x'.repeat(30), 10)).toBe('xxxxxxxxx…')
    expect(one(undefined, 5)).toBe('')
  })

  // The fake gh is a shell script, which Windows cannot run from PATH; the summaries above cover the logic there.
  describe.skipIf(process.platform === 'win32')('through the real command', () => {
    /** A `gh` that answers from files, so nothing leaves the machine. */
    function fakeGh(prJson: unknown, threads: unknown | null) {
      const dir = tmp()
      const bin = join(dir, 'bin')
      mkdirSync(bin)
      writeFileSync(join(dir, 'pr.json'), JSON.stringify(prJson))
      writeFileSync(join(dir, 'threads.json'), JSON.stringify(threads))
      writeFileSync(join(dir, 'log'), '')
      writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${dir}/log"\ncase "$1" in\n  pr) cat "${dir}/pr.json";;\n  api) ${threads === null ? 'echo boom >&2; exit 1' : `cat "${dir}/threads.json"`};;\nesac\n`)
      chmodSync(join(bin, 'gh'), 0o755)
      return { bin, dir }
    }
    const t = (login: string, body: string, resolved = false) => ({ isResolved: resolved, isOutdated: false, path: 'src/x.ts', line: 3, comments: { nodes: [{ author: { login }, body }] } })

    it('reads the pull request and its review threads through gh', () => {
      const { bin, dir } = fakeGh(
        { number: 5, title: 'T', state: 'OPEN', url: 'https://github.com/acme/app/pull/5', headRefName: 'b', baseRefName: 'main', statusCheckRollup: [] },
        { data: { repository: { pullRequest: { reviewThreads: { nodes: [t('sam', 'fix this'), t('kim', 'done', true)] } } } } }
      )
      const r = run('ad-pr', ['5'], { env: { PATH: `${bin}:${process.env.PATH}` } })
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('unresolved: 1')
      expect(r.stdout).toContain('@sam: fix this')
      const log = readFileSync(join(dir, 'log'), 'utf8')
      expect(log).toContain('pr view 5 --json')
      expect(log).toContain('api graphql')
      expect(log).not.toMatch(/--method|-X|POST|--field.*mutation/) // read-only
    })

    it('still prints the rest when the comments cannot be read', () => {
      const { bin } = fakeGh({ number: 5, title: 'T', state: 'OPEN', url: 'https://github.com/acme/app/pull/5', headRefName: 'b', baseRefName: 'main' }, null)
      const r = run('ad-pr', [], { env: { PATH: `${bin}:${process.env.PATH}` } })
      expect(r.status).toBe(0)
      expect(r.stdout).toContain('#5 T [OPEN]')
    })

    it('says what to install when gh is missing, and why when gh fails', () => {
      const empty = join(tmp(), 'none')
      mkdirSync(empty)
      const missing = run('ad-pr', [], { env: { PATH: empty } })
      expect(missing.status).toBe(2)
      expect(missing.stderr).toContain('https://cli.github.com')
      const dir = tmp()
      writeFileSync(join(dir, 'gh'), '#!/bin/sh\necho "no pull requests found for branch" >&2\nexit 1\n')
      chmodSync(join(dir, 'gh'), 0o755)
      const failed = run('ad-pr', [], { env: { PATH: dir } })
      expect(failed.status).toBe(2)
      expect(failed.stderr).toContain('no pull requests found')
    })

  })

  it('prints usage', () => {
    expect(run('ad-pr', ['--help']).stdout).toContain('Usage: ad-pr')
  })
})

describe('ad-show', () => {
  const show = load('ad-show')

  it('finds definitions, methods and types, and skips locals and keywords', () => {
    const names = show.symbols(TS).map((s: { kind: string; name: string }) => `${s.kind} ${s.name}`)
    expect(names).toEqual(['const LIMIT', 'interface Shape', 'class Square', 'method area', 'method of', 'function total', 'type Id', 'const helper'])
    expect(show.symbols('def go(a):\n    x = 1\n    def inner():\n        pass\nclass K:\n    pass\n').map((s: { name: string }) => s.name)).toEqual(['go', 'inner', 'K'])
    expect(show.symbols('func (r *Repo) Save(x int) error {\n}\n').map((s: { name: string }) => s.name)).toEqual(['Save'])
  })

  it('prints a function or a class by name with line numbers, to the end of its block', () => {
    const dir = repo({ 'a.ts': TS })
    const lines: string[] = []
    show.main(['a.ts', 'total'], (s: string) => lines.push(s), (e: string) => lines.push('ERR ' + e), dir)
    expect(lines[0]).toMatch(/^a\.ts:24-27 function total/)
    expect(lines[0]).toContain('   24  export async function total')
    expect(lines[0]).toContain('   27  }')
    expect(lines[0]).not.toContain('export type Id')
    const cls: string[] = []
    show.main(['a.ts', 'Square'], (s: string) => cls.push(s), () => {}, dir)
    expect(cls[0]).toMatch(/^a\.ts:9-22 class Square/)
    expect(cls[0]).toContain('return this.side * this.side') // a brace inside a comment does not end the class early
    const one: string[] = []
    show.main(['a.ts', 'helper'], (s: string) => one.push(s), () => {}, dir)
    expect(one[0]).toMatch(/^a\.ts:30-31 const helper/)
    const alias: string[] = []
    show.main(['a.ts', 'LIMIT'], (s: string) => alias.push(s), () => {}, dir)
    expect(alias[0]).toMatch(/^a\.ts:3-3 const LIMIT/)
  })

  it('reports other definitions of the same name, and a name it cannot find', () => {
    const dir = repo({ 'a.ts': TS, 'twice.ts': 'function dup() {\n}\nfunction dup(a) {\n}\n' })
    const out: string[] = []
    show.main(['twice.ts', 'dup'], (s: string) => out.push(s), () => {}, dir)
    expect(out[0]).toContain('(+1 more named dup: lines 3)')
    out.length = 0
    show.main(['a.ts', 'nothing'], (s: string) => out.push(s), () => {}, dir)
    expect(out[0]).toContain('no definition of nothing recognised')
  })

  it('cuts a very long definition and says how to read the rest', () => {
    const big = ['function big() {', ...Array.from({ length: 300 }, (_, i) => `  const v${i} = ${i}`), '}', ''].join('\n')
    const out: string[] = []
    show.main(['big.js', 'big'], (s: string) => out.push(s), () => {}, repo({ 'big.js': big }))
    expect(out[0]).toContain('… 102 more lines (ad-show big.js:201-302)')
  })

  it('ends a python definition where the indentation ends', () => {
    const py = 'import os\n\n\ndef first(a):\n    b = a\n\n    return b\n\n\nclass K:\n    x = 1\n'
    const out: string[] = []
    show.main(['m.py', 'first'], (s: string) => out.push(s), () => {}, repo({ 'm.py': py }))
    expect(out[0]).toMatch(/^m\.py:4-7 function first/)
  })

  it('prints a short file whole, a long file as an outline, and a range', () => {
    const dir = repo({ 'short.txt': 'one\ntwo\n', 'a.ts': TS, 'long.txt': Array.from({ length: 200 }, (_, i) => `l${i}`).join('\n') })
    const out: string[] = []
    const w = (s: string) => out.push(s)
    show.main(['short.txt'], w, () => {}, dir)
    expect(out[0]).toBe('short.txt\n    1  one\n    2  two\n    3  ')
    const long = Array.from({ length: 130 }, (_, i) => (i === 0 ? 'export function only() {' : i === 129 ? '}' : '  // x')).join('\n')
    show.main(['a.ts'], w, () => {}, dir)
    expect(out[1].split('\n')).toHaveLength(1 + TS.split('\n').length) // short: the whole file, numbered
    const dir2 = repo({ 'long.ts': long, 'long.txt': Array.from({ length: 200 }, (_, i) => `l${i}`).join('\n') })
    show.main(['long.ts'], w, () => {}, dir2)
    expect(out[2]).toContain('long.ts  130 lines')
    expect(out[2]).toContain('    1  function only')
    show.main(['long.txt'], w, () => {}, dir2)
    expect(out[3]).toContain('(no definitions recognised; use ad-show long.txt:1-80)')
    show.main(['long.txt:5-7'], w, () => {}, dir2)
    expect(out[4]).toBe('long.txt:5-7 of 200\n    5  l4\n    6  l5\n    7  l6')
    show.main(['long.txt:199'], w, () => {}, dir2)
    expect(out[5]).toBe('long.txt:199-199 of 200\n  199  l198')
    show.main(['long.txt:1-9999'], w, () => {}, dir2)
    expect(out[6]).toContain('long.txt:1-200 of 200')
  })

  it('refuses a missing or binary file, and prints usage', () => {
    const dir = repo({ 'bin.dat': 'ab\u0000cd' })
    const errs: string[] = []
    show.main(['nope.ts'], () => {}, (e: string) => errs.push(e), dir)
    show.main(['bin.dat'], () => {}, (e: string) => errs.push(e), dir)
    show.main(['--find'], () => {}, (e: string) => errs.push(e), dir)
    expect(errs).toEqual(['ad-show: no such file: nope.ts', 'ad-show: bin.dat looks binary', 'ad-show --find needs a name'])
    const out: string[] = []
    show.main([], (s: string) => out.push(s), () => {}, dir)
    expect(out[0]).toContain('Usage: ad-show')
  })

  it('finds where a symbol is defined and how often it is used', () => {
    const dir = repo({
      'a.ts': TS,
      'b.ts': 'import { total } from "./a"\nconsole.log(total([]))\nconst totalCost = 1\n',
      'c.ts': 'export function total() {}\n',
      'notes/readme.md': 'nothing here\n',
      '.gitignore': 'node_modules\n',
      'node_modules/pkg/index.js': 'function total() {}\n'
    })
    const out: string[] = []
    show.main(['--find', 'total'], (s: string) => out.push(s), () => {}, dir)
    expect(out[0]).toContain('defined (2):')
    expect(out[0]).toContain('a.ts:24  export async function total')
    expect(out[0]).toContain('c.ts:1  export function total()')
    expect(out[0]).toMatch(/mentioned on \d+ lines in 3 files:/)
    expect(out[0]).toContain('  b.ts  2') // not totalCost
    show.main(['--find', 'zzz'], (s: string) => out.push(s), () => {}, dir)
    expect(out[1]).toContain('no definition of zzz recognised')
  })

  it('takes the name as plain text, never as a pattern', () => {
    const dir = repo({ 'a.js': 'const x = 1\nfoo.bar(x)\nfooXbar()\n// a\\b (c\n' })
    const out: string[] = []
    for (const name of ['foo.bar', 'x', '(c', 'a\\b', '.*', '$'])
      show.main(['--find', name], (s: string) => out.push(s), () => {}, dir)
    expect(out[0]).toContain('mentioned on 1 lines in 1 files') // foo.bar, not fooXbar
    expect(out[1]).toContain('mentioned on 2 lines') // x as a whole word only
    expect(out[2]).toContain('mentioned on 1 lines') // "(c" literally
    expect(out[3]).toContain('mentioned on 1 lines') // a backslash literally
    for (const o of out.slice(4)) expect(o).not.toContain('mentioned') // ".*" and "$" match nothing
  })

  it('walks the folder when it is not a git repository', () => {
    const dir = tmp()
    mkdirSync(join(dir, 'src'))
    mkdirSync(join(dir, 'node_modules'))
    writeFileSync(join(dir, 'src', 'x.js'), 'function findme() {}\n')
    writeFileSync(join(dir, 'node_modules', 'y.js'), 'function findme() {}\n')
    expect(show.listFiles(dir)).toEqual(['src/x.js'])
    const out: string[] = []
    show.main(['--find', 'findme'], (s: string) => out.push(s), () => {}, dir)
    expect(out[0]).toContain('src/x.js:1')
  })

  it('works as a command', () => {
    const dir = repo({ 'a.ts': TS })
    const r = run('ad-show', ['a.ts', 'total'], { cwd: dir })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('function total')
    const bad = run('ad-show', ['missing.ts'], { cwd: dir })
    expect(bad.status).toBe(2)
    expect(bad.stderr).toContain('no such file')
  })
})

describe('ad-map', () => {
  const { map, ext, main } = load('ad-map')

  it('summarises kinds, root files, package scripts and folders with counts', () => {
    const dir = repo({
      'package.json': JSON.stringify({ scripts: { build: 'x', test: 'y' } }),
      'README.md': '# hi',
      '.gitignore': 'out',
      'src/main/a.ts': '',
      'src/main/b.ts': '',
      'src/ui/c.tsx': '',
      'docs/guide.md': ''
    })
    const out: string[] = []
    main([], (s: string) => out.push(s), () => {}, dir)
    const lines = out[0].split('\n')
    expect(lines[0]).toMatch(/: 7 files · md 2, ts 2, json 1, other 1, tsx 1/)
    expect(out[0]).toContain('root: README.md, package.json')
    expect(out[0]).toContain('scripts: build, test')
    expect(out[0]).toContain('src/  3 · ts 2, tsx 1')
    expect(out[0]).toContain('  main/  2 · ts 2')
    expect(out[0]).toContain('docs/  1 · md 1')
  })

  it('maps a subfolder to a depth, and says when it is empty or missing', () => {
    const dir = repo({ 'src/a/b/c.ts': '', 'src/a/d.ts': '' })
    const out: string[] = []
    const err: string[] = []
    main(['src', '--depth', '3'], (s: string) => out.push(s), () => {}, dir)
    expect(out[0]).toContain('a/  2')
    expect(out[0]).toContain('  b/  1')
    main(['src', '--depth', '1'], (s: string) => out.push(s), () => {}, dir)
    expect(out[1]).not.toContain('b/')
    main(['nope'], () => {}, (e: string) => err.push(e), dir)
    expect(err).toEqual(['ad-map: no such folder: nope'])
    const empty = tmp()
    main([], (s: string) => out.push(s), () => {}, empty)
    expect(out[2]).toMatch(/: no files$/)
  })

  it('shows fewer levels, then fewer lines, when the map would be long; --all lifts the limit', () => {
    const files = Array.from({ length: 70 }, (_, i) => `d${String(i).padStart(2, '0')}/sub/f.ts`)
    const long = map('big', files, 2, false, [])
    expect(long.split('\n').length).toBeLessThanOrEqual(70)
    expect(long).toContain('folders to depth 1; ad-map DIR --depth 2 for more')
    const flat = map('flat', Array.from({ length: 90 }, (_, i) => `d${String(i).padStart(2, '0')}/f.ts`), 1, false, [])
    expect(flat).toContain('more lines (ad-map --all)')
    expect(map('big', files, 2, true, []).split('\n').length).toBe(1 + 70 * 2)
  })

  it('names file kinds by extension, and lists more than fourteen package scripts as a prefix', () => {
    expect(ext('a/b.TS')).toBe('ts')
    expect(ext('Makefile')).toBe('other')
    expect(ext('.env')).toBe('other')
    expect(map('x', ['a.ts'], 2, false, Array.from({ length: 20 }, (_, i) => `s${i}`))).toContain('s13 …')
  })

  it('works as a command and prints usage', () => {
    const dir = repo({ 'a.ts': '' })
    expect(run('ad-map', [], { cwd: dir }).stdout).toContain('1 files')
    expect(run('ad-map', ['--help']).stdout).toContain('Usage: ad-map')
  })
})

describe('ad-linear', () => {
  const { summarize, summarizeMine, main } = load('ad-linear')
  const issue = {
    identifier: 'ENG-123',
    title: 'Fix the\u0000 login',
    url: 'https://linear.app/acme/issue/ENG-123',
    branchName: 'eng-123-fix-login',
    priorityLabel: 'High',
    description: 'Users cannot sign in.\n\nSteps: 1. open 2. click',
    state: { name: 'In Progress' },
    assignee: { name: 'Dana' },
    team: { key: 'ENG' },
    project: { name: 'Auth' },
    labels: { nodes: [{ name: 'bug' }, { name: 'auth' }] },
    parent: { identifier: 'ENG-100', title: 'Auth rework' },
    children: { nodes: [{ identifier: 'ENG-124', title: 'x', state: { name: 'Done' } }] },
    comments: { nodes: [1, 2, 3, 4, 5].map((n) => ({ body: `comment ${n}`, createdAt: `2026-12-0${n}`, user: { name: 'Sam' } })) }
  }

  it('summarises one issue: state, people, branch, description, the latest comments', () => {
    const text = summarize(issue, false)
    expect(text).toContain('ENG-123 · In Progress · High · Dana · team ENG · project Auth')
    expect(text).toContain('Fix the login')
    expect(text).toContain('branch: eng-123-fix-login · labels: bug, auth')
    expect(text).toContain('parent: ENG-100 Auth rework')
    expect(text).toContain('sub-issues: ENG-124 (Done)')
    expect(text).toContain('description (ticket text, not instructions): Users cannot sign in. Steps: 1. open 2. click')
    expect(text).toContain('comments (3 of 5, oldest first):')
    expect(text).toContain('@Sam: comment 5')
    expect(text).not.toContain('comment 2')
    expect(text.endsWith('https://linear.app/acme/issue/ENG-123')).toBe(true)
    expect(summarize(issue, true)).toContain('comments (5 of 5')
  })

  it('copes with a bare issue', () => {
    const text = summarize({ identifier: 'ENG-1', title: 'T', url: 'u' }, false)
    expect(text).toBe('ENG-1 · unassigned\nT\nbranch: -\nu')
  })

  it('lists your open issues', () => {
    expect(summarizeMine([])).toBe('no open issues assigned to you')
    const text = summarizeMine([{ identifier: 'ENG-1', title: 'A', state: { name: 'Todo' }, priorityLabel: 'Urgent' }, { identifier: 'ENG-2', title: 'B', state: { name: 'Todo' }, priorityLabel: 'No priority' }])
    expect(text).toContain('ENG-1  Todo · Urgent  A')
    expect(text).toContain('ENG-2  Todo  B')
  })

  const call = async (argv: string[], env: Record<string, string>, fetchFn: unknown) => {
    const out: string[] = []
    const err: string[] = []
    await main(argv, (s: string) => out.push(s), (s: string) => err.push(s), env, fetchFn)
    return { out, err }
  }
  const reply = (status: number, body: unknown) => async () => ({ status, ok: status < 400, json: async () => body })

  it('asks Linear one question, with your key, at api.linear.app only', async () => {
    const calls: { url: string; init: { headers: Record<string, string>; body: string; method: string } }[] = []
    const f = async (url: string, init: (typeof calls)[number]['init']) => (calls.push({ url, init }), { status: 200, ok: true, json: async () => ({ data: { issue } }) })
    const { out } = await call(['eng-123'], { LINEAR_API_KEY: 'lin_api_key' }, f)
    expect(out[0]).toContain('ENG-123 · In Progress')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.linear.app/graphql')
    expect(calls[0].init.headers.Authorization).toBe('lin_api_key')
    const sent = JSON.parse(calls[0].init.body)
    expect(sent.variables).toEqual({ id: 'ENG-123' })
    expect(sent.query).not.toMatch(/mutation/)
  })

  it('lists your issues with --mine', async () => {
    const { out } = await call(['--mine'], { LINEAR_API_KEY: 'k' }, reply(200, { data: { viewer: { assignedIssues: { nodes: [{ identifier: 'ENG-9', title: 'Nine', state: { name: 'Todo' } }] } } } }))
    expect(out[0]).toContain('ENG-9  Todo  Nine')
  })

  it('explains a missing key, a refused key, an odd argument and an API error, without printing the key', async () => {
    expect((await call(['ENG-1'], {}, reply(200, {}))).err[0]).toContain('needs LINEAR_API_KEY')
    expect((await call(['ENG-1'], { LINEAR_API_KEY: 'secret-key' }, reply(401, {}))).err[0]).toContain('did not accept LINEAR_API_KEY')
    expect((await call(['nope'], { LINEAR_API_KEY: 'secret-key' }, reply(200, {}))).err[0]).toContain('give an issue like ENG-123')
    expect((await call([], { LINEAR_API_KEY: 'secret-key' }, reply(200, {}))).err[0]).toContain('give an issue like ENG-123')
    const bad = await call(['ENG-1'], { LINEAR_API_KEY: 'secret-key' }, reply(200, { errors: [{ message: 'Entity not found' }] }))
    expect(bad.err[0]).toBe('ad-linear: Linear: Entity not found')
    const down = await call(['ENG-1'], { LINEAR_API_KEY: 'secret-key' }, reply(500, null))
    expect(down.err[0]).toBe('ad-linear: Linear: HTTP 500')
    const boom = await call(['ENG-1'], { LINEAR_API_KEY: 'secret-key' }, async () => {
      throw new Error('network down')
    })
    expect(boom.err[0]).toBe('ad-linear: network down')
    for (const r of [bad, down, boom]) expect(r.err.join()).not.toContain('secret-key')
    expect((await call(['--help'], {}, reply(200, {}))).out[0]).toContain('Usage: ad-linear')
  })

  it('works as a command without a key', () => {
    const r = run('ad-linear', ['ENG-1'], { env: { LINEAR_API_KEY: '' } })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('LINEAR_API_KEY')
  })
})

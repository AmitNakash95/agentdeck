#!/usr/bin/env node
'use strict'
// ad-map: a compact map of a repository: what it is made of and where, in a few dozen lines, instead of listing every
// file. Read-only and local: it makes no network calls. Uses `git ls-files` when it can (so ignored files stay out).
// Usage: ad-map [DIR] [--depth N] [--all]     --all lifts the line limit
const { execFileSync } = require('node:child_process')
const { existsSync, readdirSync, readFileSync } = require('node:fs')
const { basename, join, resolve } = require('node:path')

const LIMIT = 60
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', '.venv', '__pycache__', '.next'])
const NOTABLE = /^(readme|contributing|changelog|license|makefile|dockerfile|package\.json|pyproject\.toml|go\.mod|cargo\.toml|gemfile|pom\.xml|build\.gradle|tsconfig\.json|docker-compose\.ya?ml|claude\.md|agents\.md)/i

function listFiles(root) {
  try {
    return execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .filter(Boolean)
  } catch {
    const found = []
    const walk = (rel) => {
      for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
        if (SKIP.has(e.name)) continue
        const r = rel ? `${rel}/${e.name}` : e.name
        if (e.isDirectory()) found.length < 50000 && walk(r)
        else found.push(r)
      }
    }
    walk('')
    return found
  }
}

const ext = (f) => {
  const b = basename(f)
  const i = b.lastIndexOf('.')
  return i > 0 ? b.slice(i + 1).toLowerCase() : 'other'
}

const top = (counts, n) =>
  [...counts]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, n)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ')

/** The map as text. `files` are paths relative to the folder being mapped. */
function map(name, files, depth, all, scripts) {
  const total = files.length
  const kinds = new Map()
  const dirs = new Map() // dir path -> {n, kinds}
  const rootFiles = []
  for (const f of files) {
    const e = ext(f)
    kinds.set(e, (kinds.get(e) || 0) + 1)
    const parts = f.split('/')
    if (parts.length === 1) rootFiles.push(f)
    for (let d = 1; d < parts.length && d <= depth; d++) {
      const key = parts.slice(0, d).join('/')
      const s = dirs.get(key) || { n: 0, kinds: new Map() }
      s.n++
      s.kinds.set(e, (s.kinds.get(e) || 0) + 1)
      dirs.set(key, s)
    }
  }
  const head = [`${name}: ${total} files · ${top(kinds, 6)}`]
  const notable = rootFiles.filter((f) => NOTABLE.test(f)).slice(0, 12)
  if (notable.length) head.push(`root: ${notable.join(', ')}${rootFiles.length > notable.length ? ` (+${rootFiles.length - notable.length} files)` : ''}`)
  if (scripts.length) head.push(`scripts: ${scripts.slice(0, 14).join(', ')}${scripts.length > 14 ? ' …' : ''}`)
  const rows = [...dirs]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([path, s]) => `${'  '.repeat(path.split('/').length - 1)}${basename(path)}/  ${s.n} · ${top(s.kinds, 3)}`)
  const out = [...head, ...rows]
  if (!all && out.length > LIMIT) {
    // Too many folders to show: keep the shallower ones, then say how to see more.
    if (depth > 1) return map(name, files, depth - 1, all, scripts) + `\n(folders to depth ${depth - 1}; ad-map DIR --depth ${depth} for more)`
    return [...out.slice(0, LIMIT), `… ${out.length - LIMIT} more lines (ad-map --all)`].join('\n')
  }
  return out.join('\n')
}

function packageScripts(root) {
  try {
    return Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts || {})
  } catch {
    return []
  }
}

function main(argv, write, fail, cwd = process.cwd()) {
  try {
    if (argv.includes('-h') || argv.includes('--help')) return write('Usage: ad-map [DIR] [--depth N] [--all]\nA compact map of the repository: file kinds, folders with counts, root files, package scripts.')
    const di = argv.indexOf('--depth')
    const depth = di >= 0 ? Math.min(6, Math.max(1, parseInt(argv[di + 1], 10) || 2)) : 2
    const dir = argv.find((a, i) => !a.startsWith('-') && argv[i - 1] !== '--depth') || '.'
    const root = resolve(cwd, dir)
    if (!existsSync(root)) return fail(`ad-map: no such folder: ${dir}`)
    const files = listFiles(root)
    if (!files.length) return write(`${basename(root)}: no files`)
    write(map(basename(root) || root, files, depth, argv.includes('--all'), packageScripts(root)))
  } catch (e) {
    fail('ad-map: ' + (e && e.message ? e.message : e))
  }
}

module.exports = { map, listFiles, ext, main }
if (require.main === module)
  main(
    process.argv.slice(2),
    (s) => console.log(s),
    (s) => {
      console.error(s)
      process.exit(2)
    }
  )

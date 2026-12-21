#!/usr/bin/env node
'use strict'
// ad-show: read less of a file. A line range, one function or class by name, an outline of a long file, or where a
// symbol is defined. Read-only and local: it makes no network calls. Definitions are found by pattern, not by a
// parser, so it is approximate; when unsure it says so and you can fall back to a line range.
// Usage:  ad-show FILE            whole file if short, else an outline
//         ad-show FILE:A-B        lines A to B (FILE:A is one line)
//         ad-show FILE NAME       the function, class or type NAME in FILE
//         ad-show --find NAME     where NAME is defined, and how often it is used
const { execFileSync } = require('node:child_process')
const { readdirSync, readFileSync } = require('node:fs')
const { extname, join } = require('node:path')

const SHORT = 120
const MAX_BODY = 200
const clip = (s) => (s.length > 220 ? s.slice(0, 219) + '…' : s)
const numbered = (lines, from) => lines.map((l, i) => `${String(from + i).padStart(5)}  ${clip(l)}`).join('\n')

// A definition: optional modifiers, a keyword, then the name (Go methods have a receiver before the name).
const DEF =
  /^(\s*)(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:(?:public|private|protected|static|abstract|async|unsafe|final|declare)\s+)*(function\*?|class|interface|enum|struct|trait|impl|type|def|func|fn|mod|const|let|var)\s+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/
// A method inside a class body (indented, `name(...) {`).
const METHOD = /^(\s{2,4})(?:(?:public|private|protected|static|async|override|readonly|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)\s*(?::\s*[^{;=]+)?\{\s*$/
const NOT_METHOD = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'constructor', 'with', 'else'])

/** Every definition in the text: {line (0-based), kind, name, indent}. Locals (indented const/let/var) are skipped. */
function symbols(text) {
  const out = []
  text.split('\n').forEach((l, line) => {
    const d = DEF.exec(l)
    if (d && (['const', 'let', 'var'].includes(d[2]) ? d[1].length === 0 : d[1].length <= 4))
      return out.push({ line, kind: d[2] === 'func' || d[2] === 'def' || d[2] === 'fn' ? 'function' : d[2], name: d[3], indent: d[1].length })
    const m = METHOD.exec(l)
    if (m && !NOT_METHOD.has(m[2])) out.push({ line, kind: 'method', name: m[2], indent: m[1].length })
  })
  return out
}

const stripQuotes = (l) => l.replace(/\/\/.*$/, '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')

/** The last line (0-based, inclusive) of the definition that starts at `start`. */
function blockEnd(lines, start, indent, ext) {
  const cap = Math.min(lines.length - 1, start + 400)
  if (ext === '.py' || ext === '.rb') {
    let end = start
    for (let i = start + 1; i <= cap; i++) {
      if (!lines[i].trim()) continue
      if (lines[i].length - lines[i].trimStart().length <= indent) break
      end = i
    }
    return end
  }
  let depth = 0
  let seen = false
  for (let i = start; i <= cap; i++) {
    const l = stripQuotes(lines[i])
    for (const ch of l) {
      if (ch === '{') (depth++, (seen = true))
      else if (ch === '}') depth--
    }
    if (seen && depth <= 0) return i
    if (!seen && (/[;,]\s*$/.test(l) || (i > start && !lines[i].trim()) || i - start >= 3)) return /[;,]\s*$/.test(l) || i === start ? i : i - 1
  }
  return cap
}

function readText(file, shown = file) {
  let buf
  try {
    buf = readFileSync(file) // one read: no check-then-use on the file
  } catch {
    throw new Error(`no such file: ${shown}`)
  }
  if (buf.subarray(0, 4096).includes(0)) throw new Error(`${shown} looks binary`)
  return buf.toString('utf8')
}

function outline(file, text) {
  const lines = text.split('\n')
  const syms = symbols(text)
  const head = `${file}  ${lines.length} lines`
  if (!syms.length) return `${head}\n(no definitions recognised; use ad-show ${file}:1-80)`
  return [head, ...syms.map((s) => `${String(s.line + 1).padStart(5)}  ${' '.repeat(s.indent > 0 ? 2 : 0)}${s.kind} ${s.name}`)].join('\n')
}

function showRange(file, text, a, b) {
  const lines = text.split('\n')
  const from = Math.max(1, a)
  const to = Math.min(lines.length, Math.max(from, b))
  return `${file}:${from}-${to} of ${lines.length}\n${numbered(lines.slice(from - 1, to), from)}`
}

function showSymbol(file, text, name) {
  const lines = text.split('\n')
  const hits = symbols(text).filter((s) => s.name === name)
  if (!hits.length) return `${file}: no definition of ${name} recognised. Try ad-show --find ${name}, or ad-show ${file} for the outline.`
  const s = hits[0]
  const end = blockEnd(lines, s.line, s.indent, extname(file))
  const shown = Math.min(end, s.line + MAX_BODY - 1)
  const more = hits.length > 1 ? ` (+${hits.length - 1} more named ${name}: lines ${hits.slice(1, 5).map((h) => h.line + 1).join(', ')})` : ''
  const cut = shown < end ? `\n  … ${end - shown} more lines (ad-show ${file}:${shown + 2}-${end + 1})` : ''
  return `${file}:${s.line + 1}-${end + 1} ${s.kind} ${name}${more}\n${numbered(lines.slice(s.line, shown + 1), s.line + 1)}${cut}`
}

/** Tracked and untracked-but-not-ignored files when this is a git repository, else a walk that skips the usual noise. */
function listFiles(root) {
  try {
    return execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .filter(Boolean)
  } catch {
    const skip = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', '.venv', '__pycache__'])
    const found = []
    const walk = (dir, rel) => {
      for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
        if (skip.has(e.name)) continue
        const r = rel ? `${rel}/${e.name}` : e.name
        if (e.isDirectory()) found.length < 20000 && walk(join(dir, e.name), r)
        else found.push(r)
      }
    }
    walk('.', '')
    return found
  }
}

function find(root, name) {
  const defs = []
  const uses = new Map()
  const isWord = (c) => c !== undefined && /[\w$]/.test(c)
  // Plain string search with word boundaries: the name is never turned into a pattern.
  const mentions = (l) => {
    for (let i = l.indexOf(name); i >= 0; i = l.indexOf(name, i + 1)) if (!isWord(l[i - 1]) && !isWord(l[i + name.length])) return true
    return false
  }
  for (const f of listFiles(root)) {
    let text
    try {
      text = readText(join(root, f))
      if (text.length > 1_000_000) continue
    } catch {
      continue
    }
    if (!text.includes(name)) continue
    const lines = text.split('\n')
    for (const s of symbols(text)) if (s.name === name) defs.push(`${f}:${s.line + 1}  ${clip(lines[s.line].trim())}`)
    const n = lines.filter(mentions).length
    if (n) uses.set(f, n)
  }
  const out = [defs.length ? `defined (${defs.length}):` : `no definition of ${name} recognised (a pattern match, not a parser)`, ...defs.slice(0, 10).map((d) => '  ' + d)]
  const total = [...uses.values()].reduce((a, b) => a + b, 0)
  if (uses.size) {
    out.push(`mentioned on ${total} lines in ${uses.size} files:`)
    for (const [f, n] of [...uses].sort((a, b) => b[1] - a[1]).slice(0, 8)) out.push(`  ${f}  ${n}`)
    if (uses.size > 8) out.push(`  … ${uses.size - 8} more files`)
  }
  return out.join('\n')
}

function main(argv, write, fail, root = process.cwd()) {
  try {
    if (!argv.length || argv.includes('-h') || argv.includes('--help'))
      return write('Usage: ad-show FILE | FILE:A-B | FILE NAME | --find NAME\nA short file prints whole; a long one prints an outline. FILE NAME prints that function, class or type.')
    if (argv[0] === '--find') {
      if (!argv[1]) return fail('ad-show --find needs a name')
      return write(find(root, argv[1]))
    }
    const m = /^(.*?):(\d+)(?:-(\d+))?$/.exec(argv[0])
    if (m) return write(showRange(m[1], readText(join(root, m[1]), m[1]), +m[2], m[3] ? +m[3] : +m[2]))
    const text = readText(join(root, argv[0]), argv[0])
    if (argv[1]) return write(showSymbol(argv[0], text, argv[1]))
    write(text.split('\n').length <= SHORT ? `${argv[0]}\n${numbered(text.split('\n'), 1)}` : outline(argv[0], text))
  } catch (e) {
    fail('ad-show: ' + (e && e.message ? e.message : e))
  }
}

module.exports = { symbols, blockEnd, outline, showRange, showSymbol, find, listFiles, main }
if (require.main === module)
  main(
    process.argv.slice(2),
    (s) => console.log(s),
    (s) => {
      console.error(s)
      process.exit(2)
    }
  )

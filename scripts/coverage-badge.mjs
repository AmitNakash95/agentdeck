// Writes docs/coverage-badge.svg from coverage/coverage-summary.json (run `npm run coverage:badge`, which runs the
// tests with coverage first). The badge shows statement coverage of the unit-test scope in vitest.config.mts.
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('..', import.meta.url).pathname
const total = JSON.parse(readFileSync(`${root}coverage/coverage-summary.json`, 'utf8')).total
const pct = Math.floor(total.statements.pct * 10) / 10
const color = pct >= 95 ? '#3fb950' : pct >= 85 ? '#a3c940' : pct >= 70 ? '#dfb317' : '#e05d44'
const label = 'unit coverage'
const value = `${pct}%`
const w = (s) => Math.round(s.length * 6.4 + 12)
const lw = w(label)
const vw = w(value)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + vw}" height="20" role="img" aria-label="${label}: ${value}">
  <title>${label}: ${value} of statements (${total.lines.pct}% lines, ${total.functions.pct}% functions, ${total.branches.pct}% branches)</title>
  <linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>
  <clipPath id="r"><rect width="${lw + vw}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#555"/><rect x="${lw}" width="${vw}" height="20" fill="${color}"/><rect width="${lw + vw}" height="20" fill="url(#s)"/></g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${lw / 2}" y="14">${label}</text><text x="${lw + vw / 2}" y="14">${value}</text>
  </g>
</svg>
`
writeFileSync(`${root}docs/coverage-badge.svg`, svg)
console.log(`docs/coverage-badge.svg: ${value}`)

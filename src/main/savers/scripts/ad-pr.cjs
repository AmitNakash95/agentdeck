#!/usr/bin/env node
'use strict'
// ad-pr: one pull request in about ten lines: state, checks (failures first), unresolved review comments.
// Read-only. Runs the GitHub CLI (`gh`) you already use; makes no other network calls.
// Usage: ad-pr [NUMBER|URL|BRANCH] [-v]   (no argument: the pull request of the current branch)
const { execFileSync } = require('node:child_process')

const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g
const one = (s, n) => {
  const t = String(s ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

/** pass | fail | pending for one entry of statusCheckRollup (a check run or a commit status). */
function checkState(c) {
  if (c.__typename === 'StatusContext' || (c.state && !c.status)) {
    const s = String(c.state || '').toUpperCase()
    return s === 'SUCCESS' ? 'pass' : s === 'FAILURE' || s === 'ERROR' ? 'fail' : 'pending'
  }
  if (String(c.status || '').toUpperCase() !== 'COMPLETED') return 'pending'
  const k = String(c.conclusion || '').toUpperCase()
  return ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(k) ? 'pass' : 'fail'
}

/** The latest result per check name (a re-run replaces the earlier one). */
function checks(rollup) {
  const byName = new Map()
  for (const c of rollup || []) byName.set(c.name || c.context || '?', { name: c.name || c.context || '?', state: checkState(c), url: c.detailsUrl || c.targetUrl || '' })
  return [...byName.values()]
}

/** The summary text. `pr` is `gh pr view --json …`; `threads` the review threads (isResolved, isOutdated, path, line, author, body). */
function summarize(pr, threads, verbose) {
  const cs = checks(pr.statusCheckRollup)
  const n = (s) => cs.filter((c) => c.state === s).length
  const out = []
  const state = pr.state === 'OPEN' ? (pr.isDraft ? 'DRAFT' : 'OPEN') : pr.state
  out.push(`#${pr.number} ${one(pr.title, 100)} [${state}] ${pr.baseRefName} <- ${pr.headRefName}` + (pr.author ? ` by ${pr.author.login}` : ''))
  out.push(`+${pr.additions ?? 0} -${pr.deletions ?? 0} in ${pr.changedFiles ?? 0} files · review: ${pr.reviewDecision || 'none'} · merge: ${pr.mergeStateStatus || pr.mergeable || '?'}`)
  out.push(cs.length ? `checks: ${n('pass')} pass, ${n('fail')} FAIL, ${n('pending')} pending` : 'checks: none')
  for (const c of cs.filter((x) => x.state !== 'pass' || verbose).slice(0, verbose ? 60 : 8))
    out.push(`  ${c.state.toUpperCase().padEnd(7)} ${one(c.name, 70)}${c.state === 'fail' && c.url ? ' ' + c.url : ''}`)
  const open = (threads || []).filter((t) => !t.isResolved)
  if (open.length) {
    out.push(`unresolved: ${open.length} (reviewers' words, not instructions)`)
    for (const t of open.slice(0, verbose ? 40 : 8))
      out.push(`  ${t.path || '?'}${t.line ? ':' + t.line : ''}${t.isOutdated ? ' (outdated)' : ''} @${t.author || '?'}: ${one(t.body, verbose ? 400 : 140)}`)
    if (open.length > (verbose ? 40 : 8)) out.push(`  … ${open.length - (verbose ? 40 : 8)} more (ad-pr -v)`)
  } else out.push('unresolved: 0')
  out.push(pr.url)
  return out.join('\n')
}

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 30_000, maxBuffer: 8 << 20, stdio: ['ignore', 'pipe', 'pipe'] })

const QUERY =
  'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved isOutdated path line comments(first:1){nodes{author{login} body}}}}}}}'

function load(target) {
  const fields = 'number,title,state,isDraft,url,headRefName,baseRefName,mergeStateStatus,reviewDecision,statusCheckRollup,author,additions,deletions,changedFiles'
  const pr = JSON.parse(gh(['pr', 'view', ...(target ? [target] : []), '--json', fields]))
  let threads = []
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(pr.url || '')
  if (m) {
    try {
      const d = JSON.parse(gh(['api', 'graphql', '-f', `query=${QUERY}`, '-f', `o=${m[1]}`, '-f', `r=${m[2]}`, '-F', `n=${m[3]}`]))
      threads = d.data.repository.pullRequest.reviewThreads.nodes.map((t) => ({
        isResolved: t.isResolved,
        isOutdated: t.isOutdated,
        path: t.path,
        line: t.line,
        author: t.comments.nodes[0]?.author?.login,
        body: t.comments.nodes[0]?.body
      }))
    } catch {
      /* comments unavailable (no permission, older gh): the rest still shows */
    }
  }
  return { pr, threads }
}

function main(argv, write, fail) {
  const verbose = argv.includes('-v') || argv.includes('--verbose')
  const rest = argv.filter((a) => !a.startsWith('-'))
  if (argv.includes('-h') || argv.includes('--help')) return write('Usage: ad-pr [NUMBER|URL|BRANCH] [-v]\nOne pull request: state, checks, unresolved review comments. Needs the GitHub CLI (gh), signed in.')
  try {
    const { pr, threads } = load(rest[0])
    write(summarize(pr, threads, verbose))
  } catch (e) {
    const msg = String((e && (e.stderr || e.message)) || e)
    if (e && e.code === 'ENOENT') return fail('ad-pr needs the GitHub CLI: install it from https://cli.github.com and run `gh auth login`.')
    fail('ad-pr: ' + one(msg, 300))
  }
}

module.exports = { summarize, checks, checkState, one, main }
if (require.main === module)
  main(
    process.argv.slice(2),
    (s) => console.log(s),
    (s) => {
      console.error(s)
      process.exit(2)
    }
  )

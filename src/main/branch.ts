import { PORTS_EACH, portEnv } from './ports'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ticketsOf, type BranchState, PrChecks, PrInfo, Session, SessionNext } from '../shared/types'
import { git } from './git'

const run = promisify(execFile)

/**
 * What a session's branch is connected to, and what that means for the next step. AgentDeck reads the branch's
 * upstream (commits not pushed yet) and its pull request on GitHub (open, draft, merged or closed; checks; review;
 * conflicts) with git and the GitHub CLI, keeps it on the session, tells the agent in .agentdeck-session.md, and turns
 * it into the one action that fits: push, fix the checks, resolve conflicts, answer the review, or archive.
 */

export const SESSION_FILE = '.agentdeck-session.md'

/** A pull request number from '#12', '12' or a GitHub pull URL; null for a branch name. */
export function prNumber(ref: string): number | null {
  const t = ref.trim()
  const m = /^#?(\d{1,7})$/.exec(t) ?? /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d{1,7})(?:[/?#].*)?$/.exec(t)
  return m ? Number(m[1]) : null
}

type Rollup = { status?: string; conclusion?: string; state?: string }[]

/** The checks on a pull request in one word. Skipped and neutral checks count as passed. */
export function checksOf(rollup: Rollup | null | undefined): PrChecks {
  if (!rollup?.length) return 'none'
  const res = rollup.map((c) => (c.conclusion || c.state || c.status || '').toUpperCase())
  if (res.some((r) => ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(r))) return 'fail'
  if (res.some((r) => ['', 'PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'WAITING', 'REQUESTED'].includes(r))) return 'pending'
  return 'pass'
}

interface GhPr {
  number: number
  url: string
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  headRefName: string
  baseRefName: string
  reviewDecision?: string | null
  mergeable?: string | null
  statusCheckRollup?: Rollup | null
}

const FIELDS = 'number,url,title,state,isDraft,headRefName,baseRefName,reviewDecision,mergeable,statusCheckRollup'

export function toPrInfo(p: GhPr): PrInfo {
  return {
    number: p.number,
    url: p.url,
    title: p.title,
    state: p.state === 'OPEN' ? (p.isDraft ? 'draft' : 'open') : p.state === 'MERGED' ? 'merged' : 'closed',
    head: p.headRefName,
    base: p.baseRefName,
    checks: checksOf(p.statusCheckRollup),
    review: p.reviewDecision === 'APPROVED' ? 'approved' : p.reviewDecision === 'CHANGES_REQUESTED' ? 'changes' : p.reviewDecision === 'REVIEW_REQUIRED' ? 'required' : null,
    conflicts: p.mergeable === 'CONFLICTING'
  }
}

/** The pull request for a branch or number, of any state (the newest), or null. Throws only when gh itself fails to run. */
export async function findPr(cwd: string, gh: string, ref: string | number): Promise<PrInfo | null> {
  try {
    const r = await run(gh, ['pr', 'view', String(ref), '--json', FIELDS], { cwd, timeout: 30_000, windowsHide: true })
    return toPrInfo(JSON.parse(r.stdout) as GhPr)
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr ?? (e as Error).message)
    if (/no pull requests found|could not resolve to a PullRequest|not found/i.test(msg)) return null
    throw new Error(msg.split('\n').find(Boolean) ?? 'gh failed')
  }
}

/** Commits ahead of and behind the branch's upstream; null when it has none (never pushed). */
export async function upstreamOf(worktree: string): Promise<{ ahead: number; behind: number } | null> {
  const out = await git(worktree, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD']).catch(() => '')
  const m = /^(\d+)\s+(\d+)/.exec(out.trim())
  return m ? { behind: Number(m[1]), ahead: Number(m[2]) } : null
}

/** The one next step that fits the branch's state, or null when there is nothing to do but keep working. */
export function nextStep(s: Pick<Session, 'branch' | 'baseBranch'>, st: BranchState, ahead: number): SessionNext | null {
  const pr = st.pr
  if (pr?.state === 'merged') {
    return { kind: 'merged', label: 'Archive', hint: `#${pr.number} is merged into ${pr.base}. Archive the session (and its branch).` }
  }
  if (pr?.state === 'closed') return { kind: 'closed', label: 'View pull request', hint: `#${pr.number} was closed without merging.` }
  if (pr && pr.conflicts) {
    return {
      kind: 'conflicts',
      label: 'Resolve conflicts',
      hint: `#${pr.number} conflicts with ${pr.base}.`,
      prompt: `Pull request #${pr.number} (${pr.url}) has merge conflicts with ${pr.base}. Run \`git fetch origin ${pr.base}\` and \`git merge origin/${pr.base}\`, resolve the conflicts keeping both sides' intent, run the tests, commit, and push.`
    }
  }
  if (pr && pr.checks === 'fail') {
    return {
      kind: 'checks',
      label: 'Fix the checks',
      hint: `Checks failed on #${pr.number}.`,
      prompt: `Checks failed on pull request #${pr.number} (${pr.url}). Run \`gh pr checks ${pr.number}\` to see which, read the failing logs with \`gh run view <run-id> --log-failed\`, fix the cause (not the test), run it locally, commit, and push.`
    }
  }
  if (pr && pr.review === 'changes') {
    return {
      kind: 'review',
      label: 'Answer the review',
      hint: `Changes requested on #${pr.number}.`,
      prompt: `A reviewer requested changes on pull request #${pr.number} (${pr.url}). Read the review with \`gh pr view ${pr.number} --comments\` and the inline comments with \`gh api repos/{owner}/{repo}/pulls/${pr.number}/comments\`, make the changes, commit, push, and say what you changed for each comment.`
    }
  }
  if (st.upstream && st.upstream.ahead > 0) {
    return { kind: 'push', label: `Push ${st.upstream.ahead} commit${st.upstream.ahead === 1 ? '' : 's'}`, hint: pr ? `#${pr.number} does not have them yet.` : `${s.branch} has commits not on origin.` }
  }
  if (!pr && ahead > 0) return { kind: 'open-pr', label: 'Open pull request', hint: `${ahead} commit${ahead === 1 ? '' : 's'} on ${s.branch}, no pull request yet.` }
  return null
}

/** What the agent is told about its branch and pull request, in its worktree (kept out of git). */
export function sessionContext(s: Pick<Session, 'branch' | 'baseBranch' | 'title' | 'ticket'> & Partial<Pick<Session, 'id' | 'slot' | 'overlaps'>>, st: BranchState): string {
  const lines = [
    '# This session',
    '',
    `AgentDeck keeps this file current. Work on branch \`${s.branch}\`; it merges into \`${s.baseBranch}\`.`,
    ''
  ]
  if (s.id && s.slot !== undefined) {
    const env = portEnv({ id: s.id, slot: s.slot })
    lines.push(`- Other sessions run beside you. Use ports ${env.AGENTDECK_PORT} to ${Number(env.AGENTDECK_PORT) + PORTS_EACH - 1} (\$AGENTDECK_PORT) for anything you start, and add \`${env.AGENTDECK_SUFFIX}\` (\$AGENTDECK_SUFFIX) to the name of any database or container you create.`)
  }
  for (const o of s.overlaps ?? []) lines.push(`- Another session, "${o.title}", also changed: ${o.files.slice(0, 10).join(', ')}. Keep your edits there small, and tell the user before reworking them.`)
  for (const t of ticketsOf(s)) lines.push(`- Ticket: ${t.identifier} ${t.title} (${t.url})`)
  if (st.upstream) lines.push(`- Pushed to origin; ${st.upstream.ahead} local commit(s) not pushed, ${st.upstream.behind} on origin not pulled.`)
  else lines.push('- Not pushed to origin yet.')
  const pr = st.pr
  if (!pr) {
    lines.push('- No pull request yet. When the work is ready, commit it; the user opens the pull request from AgentDeck.')
  } else {
    lines.push(
      `- Pull request #${pr.number}: ${pr.title} (${pr.url})`,
      `  - State: ${pr.state}. Checks: ${pr.checks}. Review: ${pr.review ?? 'none yet'}.${pr.conflicts ? ' It conflicts with ' + pr.base + '.' : ''}`
    )
    if (pr.state === 'open' || pr.state === 'draft') lines.push('  - Push new commits to this branch; they update the pull request. Do not open another one.')
    if (pr.state === 'merged') lines.push('  - It is merged: do not push more work to this branch. Start new work from an up-to-date ' + pr.base + '.')
    if (pr.state === 'closed') lines.push('  - It was closed without merging: ask the user before doing more on it.')
  }
  return lines.join('\n') + '\n'
}

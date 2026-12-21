import { createHash } from 'node:crypto'
import type { SaverInfo } from '../../shared/types'
import adLinear from './scripts/ad-linear.cjs?raw'
import adMap from './scripts/ad-map.cjs?raw'
import adPr from './scripts/ad-pr.cjs?raw'
import adShow from './scripts/ad-show.cjs?raw'

/**
 * Token savers: small, read-only scripts that give an agent a short answer instead of a long one (one pull request's
 * state instead of `gh pr view` plus a page of logs; a function instead of the whole file). They ship inside AgentDeck,
 * are off until someone switches them on, and are delivered the way team tools are: into `.agentdeck/bin` with a line
 * in `TOOLS.md`. The content always comes from this app's own bundle, never from a team server.
 */

export interface SaverScript {
  /** The command name in `.agentdeck/bin`. */
  name: string
  /** One line for TOOLS.md: when to use it. */
  use: string
  content: string
}

export interface Saver {
  id: string
  title: string
  summary: string
  /** What it needs from the person's setup (shown next to the switch). */
  needs: string
  scripts: SaverScript[]
}

export const SAVERS: Saver[] = [
  {
    id: 'github',
    title: 'GitHub pull requests',
    summary: 'One pull request in about ten lines: state, checks (failures first) and unresolved review comments.',
    needs: 'The GitHub CLI (gh), signed in. Runs only gh.',
    scripts: [{ name: 'ad-pr', use: 'a pull request’s state, failing checks and unresolved review comments (no argument: this branch’s). Use instead of `gh pr view` and reading CI logs; add -v for more', content: adPr }]
  },
  {
    id: 'files',
    title: 'Files and context',
    summary: 'A compact map of the repository, and one function or line range instead of a whole file.',
    needs: 'Node.js on the PATH. Local only: no network.',
    scripts: [
      { name: 'ad-map', use: 'a compact map of the repository (folders, file kinds, root files, package scripts). Use before listing or searching a whole tree: `ad-map [DIR] [--depth N]`', content: adMap },
      {
        name: 'ad-show',
        use: 'part of a file: `ad-show FILE:A-B` lines, `ad-show FILE NAME` one function or class, `ad-show FILE` an outline of a long file, `ad-show --find NAME` where a symbol is defined. Use instead of printing whole files',
        content: adShow
      }
    ]
  },
  {
    id: 'linear',
    title: 'Linear issues',
    summary: 'One Linear issue in about ten lines (state, assignee, branch, short description, latest comments), or your open issues.',
    needs: 'Node.js, and your Linear API key in the LINEAR_API_KEY environment variable. Talks only to api.linear.app.',
    scripts: [{ name: 'ad-linear', use: 'a Linear issue: `ad-linear ENG-123` (add -v for more) or `ad-linear --mine`. Read-only', content: adLinear }]
  }
]

export const SAVER_IDS = SAVERS.map((s) => s.id)

/** Command names AgentDeck owns: a team or accepted tool cannot use them. */
export const SAVER_COMMANDS = new Set(SAVERS.flatMap((s) => s.scripts.map((c) => c.name)))

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

/** One digest per saver over its scripts, so a person can compare what is on disk with what the app ships. */
export const saverSha256 = (s: Saver) => sha(s.scripts.map((c) => `${c.name}\n${c.content}`).join('\n\0\n'))

export const saverInfo = (s: Saver): SaverInfo => ({
  id: s.id,
  title: s.title,
  summary: s.summary,
  needs: s.needs,
  sha256: saverSha256(s),
  commands: s.scripts.map((c) => ({ name: c.name, sha256: sha(c.content) }))
})

export function saversOf(ids: Iterable<string>): Saver[] {
  const want = new Set(ids)
  return SAVERS.filter((s) => want.has(s.id))
}

/** The TOOLS.md section that tells agents the savers are there and when to use them. */
export function saversMarkdown(savers: Saver[]): string[] {
  if (!savers.length) return []
  return [
    '## Token savers',
    '',
    'Short-output helpers someone switched on for this project. They only read. Prefer them to reading whole files or raw command output.',
    '',
    ...savers.flatMap((s) => s.scripts.map((c) => `- \`.agentdeck/bin/${c.name}\`: ${c.use}`)),
    ''
  ]
}

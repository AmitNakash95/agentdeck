import type { AgentId, EnvironmentCheck } from '../shared/types'
import { AGENTS } from '../shared/types'
import { INSTALL_HINT, resolveAgent } from './agents'
import { invoke, runInShell, which } from './platform'

const succeeds = (command: string) => runInShell(command).then(() => true, () => false)
/** What a command wrote, whether it succeeded or not. */
export const printed = (command: string) =>
  runInShell(command).then(
    (r) => `${r.stdout}${r.stderr}`,
    (e: { stdout?: string; stderr?: string }) => `${e.stdout ?? ''}${e.stderr ?? ''}`
  )

/**
 * The CLIs with a quick status command of their own, and how each says nobody is signed in. Only those words count: an
 * older CLI without the command, or one that takes too long, is not reported. Gemini CLI has no such command.
 */
const SIGN_IN: Partial<Record<AgentId, { status: string; signedOut: RegExp; login: string }>> = {
  claude: { status: 'auth status', signedOut: /"loggedIn":\s*false/, login: 'claude auth login' },
  codex: { status: 'login status', signedOut: /not logged in/i, login: 'codex login' }
}

/** git, GitHub's CLI and the agent CLIs: installed, and signed in where the tool can say. */
export async function checkEnvironment(find = which, run = succeeds, agent = resolveAgent, read = printed): Promise<EnvironmentCheck[]> {
  const [git, gh] = await Promise.all([find('git'), find('gh')])
  const signedIn = gh ? await run('gh auth status') : false
  const agents = await Promise.all(
    (['claude', 'codex', 'gemini'] as AgentId[]).map(async (id) => {
      const path = await agent(id)
      const label = AGENTS[id].label
      if (!path) return { id, label, ok: false, required: false, fix: INSTALL_HINT[id], command: true }
      const sign = SIGN_IN[id]
      if (sign && sign.signedOut.test(await read(`${invoke(path)} ${sign.status}`))) return { id, label: `${label} (not signed in)`, ok: false, required: false, fix: sign.login, command: true }
      return { id, label, ok: true, required: false }
    })
  )
  return [
    { id: 'git', label: 'git', ok: !!git, required: true, ...(!git && { fix: 'Install git: https://git-scm.com/downloads' }) },
    ...agents,
    {
      id: 'gh',
      label: 'GitHub CLI (optional, for pull requests)',
      ok: !!gh && signedIn,
      required: false,
      ...(!gh ? { fix: 'Install it from https://cli.github.com, then run: gh auth login' } : !signedIn && { fix: 'gh auth login', command: true })
    }
  ]
}

import type { AgentId, EnvironmentCheck } from '../shared/types'
import { AGENTS } from '../shared/types'
import { INSTALL_HINT, resolveAgent } from './agents'
import { runInShell, which } from './platform'

const succeeds = (command: string) => runInShell(command).then(() => true, () => false)

/** git, GitHub's CLI and the agent CLIs: installed, and signed in where the tool can say. */
export async function checkEnvironment(find = which, run = succeeds, agent = resolveAgent): Promise<EnvironmentCheck[]> {
  const [git, gh] = await Promise.all([find('git'), find('gh')])
  const signedIn = gh ? await run('gh auth status') : false
  const agents = await Promise.all(
    (['claude', 'codex', 'gemini'] as AgentId[]).map(async (id) => {
      const ok = !!(await agent(id))
      return { id, label: AGENTS[id].label, ok, required: false, ...(!ok && { fix: INSTALL_HINT[id] }) }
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
      ...(!gh ? { fix: 'Install it from https://cli.github.com, then run: gh auth login' } : !signedIn && { fix: 'gh auth login' })
    }
  ]
}

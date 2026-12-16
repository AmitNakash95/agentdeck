import { execFile } from 'node:child_process'
import { accessSync, constants, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { AGENTS, type AgentId } from '../shared/types'

const run = promisify(execFile)
const home = homedir()

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** Newest-first subfolders, so the latest installed version wins. */
function versions(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((d) => !d.startsWith('.'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((d) => join(dir, d))
  } catch {
    return []
  }
}

/** Places CLIs are often installed that a GUI app's PATH does not include. */
function fallbacks(command: string): string[] {
  const dirs = [
    join(home, '.local/bin'),
    join(home, '.claude/local'),
    join(home, '.npm-global/bin'),
    join(home, '.bun/bin'),
    join(home, '.volta/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ]
  const paths = dirs.map((d) => join(d, command))
  if (command === 'claude') {
    // The Claude desktop app ships its own Claude Code binary.
    const support = join(home, 'Library/Application Support/Claude')
    for (const v of versions(join(support, 'claude-code'))) {
      paths.push(join(v, 'claude'))
      for (const build of versions(v)) paths.push(join(build, 'claude.app/Contents/MacOS/claude'))
    }
    for (const v of versions(join(support, 'claude-code-vm'))) paths.push(join(v, 'claude'))
  }
  return paths
}

const cache = new Map<AgentId, string | null>()

/** Absolute path of the agent's CLI, or null when it is not installed. */
export async function resolveAgent(agent: AgentId): Promise<string | null> {
  if (agent === 'shell') return process.env.SHELL || '/bin/zsh'
  if (cache.has(agent)) return cache.get(agent)!
  const command = AGENTS[agent].command
  let found: string | null = null
  try {
    // An interactive login shell reads .zprofile and .zshrc, where nvm, asdf and friends set PATH.
    const shell = process.env.SHELL || '/bin/zsh'
    const { stdout } = await run(shell, ['-lic', `command -v ${command}`], { timeout: 8000 })
    const line = stdout.trim().split('\n').pop() ?? ''
    if (line.startsWith('/') && executable(line)) found = line
  } catch {
    // not on PATH
  }
  found ??= fallbacks(command).find(executable) ?? null
  cache.set(agent, found)
  return found
}

export async function agentAvailability(): Promise<Record<AgentId, string | null>> {
  cache.clear()
  const ids = Object.keys(AGENTS) as AgentId[]
  const paths = await Promise.all(ids.map(resolveAgent))
  return Object.fromEntries(ids.map((id, i) => [id, paths[i]])) as Record<AgentId, string | null>
}

export const INSTALL_HINT: Record<AgentId, string> = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  codex: 'npm install -g @openai/codex',
  gemini: 'npm install -g @google/gemini-cli',
  shell: ''
}

// Entry of the standalone MCP server an agent starts: node lessons-mcp.js --home <dir> --team-dir <dir> --team-id <id> --repo <repoKey> --agent <id> --session <title>
import type { AgentId } from '../../shared/types'
import { serve } from './mcp'
import { Team } from './index'

const args = new Map<string, string>()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '')
const get = (k: string) => args.get(k) ?? ''

const home = get('home')
const teamDir = get('team-dir')
const repo = get('repo')
if (!home || !teamDir || !repo) {
  process.stderr.write('usage: lessons-mcp --home <dir> --team-dir <dir> [--team-id <id>] --repo <repoKey> [--agent <id>] [--session <title>]\n')
  process.exit(2)
}
const team = new Team(home, teamDir, get('team-id') || undefined)
void serve(team, { repo, agent: (get('agent') || 'shell') as AgentId, session: get('session') }).then(() => process.exit(0))

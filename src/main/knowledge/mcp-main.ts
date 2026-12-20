// Entry of the standalone MCP server an agent starts: node knowledge-mcp.js --vault <dir> --project <repo> …
import { ollamaEmbedder } from './embed'
import { serve } from './mcp'
import { Vault } from './vault'

const args = new Map<string, string>()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '')
const get = (k: string) => args.get(k) ?? ''

const vaultDir = get('vault')
if (!vaultDir) {
  process.stderr.write('usage: knowledge-mcp --vault <dir> [--project <repo>] [--author <name>] [--agent <id>] [--session <title>] [--team <name>] [--embed-url <url> --embed-model <model>]\n')
  process.exit(2)
}
const vault = new Vault(vaultDir, get('embed-url') && get('embed-model') ? { embed: ollamaEmbedder(get('embed-url'), get('embed-model')), model: get('embed-model') } : {})
void serve(vault, { project: get('project'), author: get('author'), agent: get('agent'), session: get('session'), team: get('team') || undefined, origin: 'agent' }).then(() => process.exit(0))

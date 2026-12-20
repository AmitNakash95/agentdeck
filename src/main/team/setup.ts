import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Prerequisites } from '../../shared/types'
import { runInShell, which } from '../platform'

const sh = runInShell
const has = (tool: string) => which(tool).then(Boolean)

export async function prerequisites(): Promise<Prerequisites> {
  const [docker, terraform, gcloud, aws, railway, node] = await Promise.all(['docker', 'terraform', 'gcloud', 'aws', 'railway', 'node'].map(has))
  const dockerRunning = docker && (await sh('docker info --format "{{.ServerVersion}}"').then(() => true, () => false))
  return { docker, dockerRunning, terraform, gcloud, aws, railway, node }
}

const PORT = 8787

/**
 * Starts the team server on this computer with Docker Compose (server/ in the project) and returns its URL and
 * admin token. Reuses server/.env when it exists, so running it again never changes the token.
 */
export async function startLocalServer(projectDir: string, teamName: string): Promise<{ url: string; token: string }> {
  const dir = join(projectDir, 'server')
  if (!existsSync(join(dir, 'docker-compose.yml'))) throw new Error(`Server files not found in ${dir}`)
  const pre = await prerequisites()
  if (!pre.docker) throw new Error('Docker is not installed. Install Docker Desktop (https://docker.com/products/docker-desktop) or, on Linux, Docker Engine, then try again.')
  if (!pre.dockerRunning) throw new Error('Docker is installed but not running. Open Docker Desktop, wait until it says it is running, then try again.')

  const envFile = join(dir, '.env')
  try {
    writeFileSync(
      envFile,
      `TEAM_TOKEN=${randomBytes(24).toString('hex')}\nPOSTGRES_PASSWORD=${randomBytes(16).toString('hex')}\nPORT=${PORT}\nTEAM_NAME=${teamName.replace(/\n/g, ' ')}\n`,
      { flag: 'wx', mode: 0o600 }
    )
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e // keep the existing secrets
  }

  const env = readFileSync(envFile, 'utf8')
  const token = /^TEAM_TOKEN=([^,\n]+)/m.exec(env)?.[1]
  const port = /^PORT=(\d+)/m.exec(env)?.[1] ?? String(PORT)
  if (!token) throw new Error(`No TEAM_TOKEN in ${envFile}`)
  await sh('docker compose -p agentdeck up -d --build --wait', dir, 300_000).catch((e: { stderr?: string }) => {
    throw new Error(`Docker could not start the server: ${(e.stderr ?? '').trim().split('\n').slice(-3).join(' ')}`)
  })
  return { url: `http://127.0.0.1:${port}`, token }
}

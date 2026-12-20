import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Prerequisites } from '../../shared/types'

const run = promisify(execFile)
const shell = process.env.SHELL || '/bin/zsh'

/** Runs a command in the user's login shell, so tools installed with Homebrew, nvm and the like are found. */
function sh(cmd: string, cwd?: string, timeout = 15_000) {
  return run(shell, ['-lc', cmd], { cwd, timeout, maxBuffer: 16 * 1024 * 1024 })
}
const has = (tool: string) => sh(`command -v ${tool}`).then(() => true, () => false)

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
  if (!pre.docker) throw new Error('Docker is not installed. Install Docker Desktop (https://docker.com/products/docker-desktop), open it once, then try again.')
  if (!pre.dockerRunning) throw new Error('Docker is installed but not running. Open Docker Desktop, wait until it says it is running, then try again.')

  const envFile = join(dir, '.env')
  if (!existsSync(envFile)) {
    writeFileSync(
      envFile,
      `TEAM_TOKEN=${randomBytes(24).toString('hex')}\nPOSTGRES_PASSWORD=${randomBytes(16).toString('hex')}\nPORT=${PORT}\nTEAM_NAME=${teamName.replace(/\n/g, ' ')}\n`
    )
    chmodSync(envFile, 0o600)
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

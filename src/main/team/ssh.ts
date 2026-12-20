import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer, connect } from 'node:net'

/** A computer reached over SSH: `user@host`, `host`, or a Host alias from ~/.ssh/config. */
export interface SshTarget {
  host: string
  port?: number
  /** The team server's port on that computer (it listens on 127.0.0.1 there). */
  remotePort?: number
}

const REMOTE_DIR = 'agentdeck-server'
const DEFAULT_REMOTE_PORT = 8787

/** Refuses anything ssh could read as an option (e.g. "-oProxyCommand=…") or that is not a plain host name. */
export function checkTarget(t: SshTarget): SshTarget {
  const host = t.host.trim()
  if (!/^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9._-]+$/.test(host) || host.startsWith('-') || host.includes('@-')) {
    throw new Error('Use user@host, host, or a Host name from your ~/.ssh/config (letters, digits, dots, dashes).')
  }
  const port = t.port === undefined ? undefined : Number(t.port)
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('The SSH port must be a number from 1 to 65535.')
  const remotePort = Number(t.remotePort ?? DEFAULT_REMOTE_PORT)
  if (!(Number.isInteger(remotePort) && remotePort > 0 && remotePort < 65536)) throw new Error('Invalid server port.')
  return { host, port, remotePort }
}

/**
 * Options for every ssh call: never prompt (keys or an agent only, so nothing hangs), accept a new host's key the
 * first time and refuse a changed one later, and notice a dead connection within a minute.
 */
export function sshArgs(t: SshTarget, extra: string[] = []): string[] {
  const c = checkTarget(t)
  return [
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=10',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    ...(c.port ? ['-p', String(c.port)] : []),
    // Test instances only (their own AGENTDECK_HOME): an ssh config with a throwaway key and known_hosts file.
    ...(process.env.AGENTDECK_HOME && process.env.AGENTDECK_SSH_CONFIG ? ['-F', process.env.AGENTDECK_SSH_CONFIG] : []),
    ...extra,
    '--',
    c.host
  ]
}

/** Runs one command on the remote computer. `script` is fixed text from this file, never user input. */
export function remote(t: SshTarget, script: string, input?: string | NodeJS.ReadableStream, timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn('ssh', [...sshArgs(t), script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    let err = ''
    const timer = setTimeout(() => p.kill(), timeoutMs)
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(new Error(e.message.includes('ENOENT') ? 'ssh is not installed on this computer.' : e.message))
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) return resolve(out)
      reject(new Error(explain(err, code)))
    })
    if (typeof input === 'string') p.stdin.end(input)
    else if (input) input.pipe(p.stdin)
    else p.stdin.end()
  })
}

/** Turns ssh's error output into what to do about it. */
export function explain(stderr: string, code: number | null): string {
  const e = stderr.trim()
  if (/Permission denied/i.test(e)) return 'SSH refused the login. AgentDeck uses your SSH keys (or ssh-agent), not passwords: check that `ssh <host>` works in a terminal without a password.'
  if (/Could not resolve hostname/i.test(e)) return 'That host name could not be found. Check the spelling, or that you are on the same network or VPN.'
  if (/Connection refused/i.test(e)) return 'The computer is reachable, but nothing answers SSH there. Turn on its SSH server (macOS: System Settings → General → Sharing → Remote Login).'
  if (/timed out/i.test(e)) return 'The computer did not answer. Is it on, awake and on the same network or VPN?'
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(e)) return "The computer's SSH key changed since last time. If you did not reinstall it, someone may be in between: check before connecting again."
  return e.split('\n').slice(-3).join(' ') || `ssh stopped (code ${code})`
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })

const answers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const c = connect(port, '127.0.0.1')
    c.once('connect', () => (c.destroy(), resolve(true)))
    c.once('error', () => resolve(false))
  })

/**
 * An encrypted tunnel from a free port on this computer to the team server on the remote one. Started on first use,
 * started again if it dropped (laptop asleep, network change), closed when AgentDeck quits.
 */
export class SshTunnel {
  private proc?: ChildProcess
  private port = 0
  private starting?: Promise<string>
  private lastError = ''

  constructor(private target: SshTarget) {
    checkTarget(target)
  }

  /** The local base URL of the team server, opening the tunnel if needed. */
  url(): Promise<string> {
    if (this.proc && this.proc.exitCode === null && this.port) return Promise.resolve(`http://127.0.0.1:${this.port}`)
    this.starting ??= this.open().finally(() => (this.starting = undefined))
    return this.starting
  }

  private async open(): Promise<string> {
    const port = await freePort()
    const t = checkTarget(this.target)
    const p = spawn('ssh', sshArgs(t, ['-N', '-T', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${port}:127.0.0.1:${t.remotePort}`]), {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true
    })
    let err = ''
    p.stderr?.on('data', (d) => (err += d))
    let exited: number | null | undefined
    p.on('exit', (code) => {
      exited = code
      this.lastError = explain(err, code)
    })
    p.on('error', (e) => {
      exited = -1
      this.lastError = e.message.includes('ENOENT') ? 'ssh is not installed on this computer.' : e.message
    })
    for (let i = 0; i < 100; i++) {
      if (exited !== undefined) throw new Error(this.lastError || 'The SSH tunnel closed.')
      if (await answers(port)) {
        this.proc = p
        this.port = port
        return `http://127.0.0.1:${port}`
      }
      await new Promise((r) => setTimeout(r, 150))
    }
    p.kill()
    throw new Error('The SSH tunnel did not open within 15 seconds.')
  }

  close(): void {
    this.proc?.kill()
    this.proc = undefined
    this.port = 0
  }
}

/** The .env for a new remote server: fresh secrets, listening only on the remote computer itself. */
export function remoteEnv(teamName: string): string {
  return `TEAM_TOKEN=${randomBytes(24).toString('hex')}\nPOSTGRES_PASSWORD=${randomBytes(16).toString('hex')}\nPORT=${DEFAULT_REMOTE_PORT}\nTEAM_NAME=${teamName.replace(/[\r\n]/g, ' ')}\nBIND=127.0.0.1\n`
}

/**
 * Installs (or updates) the team server on a computer you reach over SSH and returns how to reach it: the server
 * files go to ~/agentdeck-server there, Docker runs them, and the server listens only on that computer. Safe to run
 * again: an existing .env (token, database password, data) is kept. The remote computer needs a POSIX shell (macOS,
 * Linux, or WSL on Windows) and Docker.
 */
export async function setupRemoteServer(serverDir: string, target: SshTarget, teamName: string, log: (line: string) => void = () => {}) {
  const t = checkTarget(target)
  log('Connecting')
  const docker = await remote(t, 'command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && echo ok || echo missing')
  if (!docker.includes('ok')) throw new Error('Docker is not installed or not running on that computer. Install Docker there (Docker Desktop, or Docker Engine on Linux) and start it.')

  log('Copying the server files')
  const tar = spawn('tar', ['-czf', '-', '--exclude', 'node_modules', '--exclude', '.env', '-C', serverDir, '.'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  await remote(t, `mkdir -p ~/${REMOTE_DIR} && tar -xzf - -C ~/${REMOTE_DIR}`, tar.stdout, 120_000)

  let env = await remote(t, `cat ~/${REMOTE_DIR}/.env 2>/dev/null || true`)
  if (!/^TEAM_TOKEN=/m.test(env)) {
    env = remoteEnv(teamName)
    await remote(t, `umask 077 && cat > ~/${REMOTE_DIR}/.env`, env)
  }
  const token = /^TEAM_TOKEN=([^,\n]+)/m.exec(env)?.[1]
  const port = Number(/^PORT=(\d+)/m.exec(env)?.[1] ?? DEFAULT_REMOTE_PORT)
  if (!token) throw new Error(`No TEAM_TOKEN in ~/${REMOTE_DIR}/.env on that computer`)

  log('Starting the server (the first time builds it: a few minutes)')
  await remote(t, `cd ~/${REMOTE_DIR} && docker compose -p agentdeck up -d --build --wait`, undefined, 600_000)
  return { token, ssh: { host: t.host, port: t.port, remotePort: port } as SshTarget }
}

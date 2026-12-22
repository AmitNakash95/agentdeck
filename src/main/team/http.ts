import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { handle, type Context } from './mcp'
import type { Team } from './index'

const BODY_LIMIT = 64 * 1024

/**
 * The lessons tools served by the app itself over MCP's HTTP transport, for machines with no `node` to run
 * lessons-mcp.js with. Bound to 127.0.0.1; each session gets its own unguessable token, which also says who is calling.
 */
export class LessonsHttp {
  private readonly sessions = new Map<string, { team: Team; ctx: Context }>()
  private listening?: Promise<Server>

  /** The URL and header for one session. A restarted session replaces its old token. */
  async register(team: Team, ctx: Context): Promise<{ url: string; headers: Record<string, string> }> {
    const server = await (this.listening ??= this.listen())
    for (const [token, s] of this.sessions) if (s.ctx.session === ctx.session) this.sessions.delete(token)
    const token = randomBytes(24).toString('hex')
    this.sessions.set(token, { team, ctx })
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, headers: { Authorization: `Bearer ${token}` } }
  }

  async close(): Promise<void> {
    const server = await this.listening
    this.listening = undefined
    server?.closeAllConnections()
    server?.close()
  }

  private listen(): Promise<Server> {
    const server = createServer((req, res) => {
      const end = (status: number, body?: unknown) => {
        res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' })
        res.end(body === undefined ? undefined : JSON.stringify(body))
      }
      const who = this.sessions.get(/^Bearer (\w+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '')
      if (!who) return end(401)
      if (req.method !== 'POST' || req.url !== '/mcp') return end(405)
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (chunk: string) => {
        body += chunk
        if (body.length > BODY_LIMIT) req.destroy()
      })
      req.on('end', () => {
        let msg: Parameters<typeof handle>[2]
        try {
          msg = JSON.parse(body) as typeof msg
        } catch {
          return end(400)
        }
        handle(who.team, who.ctx, msg ?? {}).then(
          (out) => (out ? end(200, out) : end(202)),
          () => end(500)
        )
      })
    })
    server.unref()
    return new Promise((done, fail) => {
      server.once('error', fail)
      server.listen(0, '127.0.0.1', () => done(server))
    })
  }
}

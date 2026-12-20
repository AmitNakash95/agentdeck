import { networkInterfaces } from 'node:os'
import type { BackendKind } from '../../shared/types'

/**
 * Invite codes carry everything needed to join: `adk1_` + base64url JSON {u: url, t: token, k: kind, n: team}.
 * They are secrets (they hold a token): share them privately.
 */
export interface Invite {
  url: string
  token: string
  kind: Exclude<BackendKind, 'local'>
  team: string
  /** A server reached over SSH: the host (without a user name: each person logs in as themselves) and ports. */
  ssh?: { host: string; port?: number; remotePort?: number }
}

const PREFIX = 'adk1_'

export function encodeInvite(i: Invite): string {
  return PREFIX + Buffer.from(JSON.stringify({ u: i.url, t: i.token, k: i.kind, n: i.team, ...(i.ssh ? { s: i.ssh } : {}) })).toString('base64url')
}

export function decodeInvite(code: string): Invite {
  const raw = code.trim().replace(/^agentdeck:\/\/join\/?\??(code=)?/i, '')
  if (!raw.startsWith(PREFIX)) throw new Error('This is not an AgentDeck invite code (they start with adk1_)')
  try {
    const j = JSON.parse(Buffer.from(raw.slice(PREFIX.length), 'base64url').toString('utf8'))
    if (typeof j.u !== 'string' || typeof j.t !== 'string' || !['selfhosted', 'gcp', 'aws', 'railway', 'cloud'].includes(j.k)) throw 0
    const ssh =
      j.s && typeof j.s.host === 'string' ? { host: j.s.host, port: typeof j.s.port === 'number' ? j.s.port : undefined, remotePort: typeof j.s.remotePort === 'number' ? j.s.remotePort : undefined } : undefined
    return { url: j.u, token: j.t, kind: j.k, team: typeof j.n === 'string' ? j.n : 'AgentDeck team', ...(ssh ? { ssh } : {}) }
  } catch {
    throw new Error('This invite code is damaged: copy it again in one piece')
  }
}

/** A server on localhost is unreachable for teammates: put this computer's network address in their invite. */
export function shareableUrl(url: string): string {
  const u = new URL(url)
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname)) return url
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === 'IPv4' && !a.internal)
  if (lan) u.hostname = lan.address
  return u.toString().replace(/\/$/, '')
}

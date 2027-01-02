// A team server (core.mjs) behind Node's own HTTP server.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

const zip = promisify(gzip)
const GZIP = /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/

/**
 * What is sent for an answer to a GET, which pages and apps ask for again and again: compressed when the caller can read
 * it, and the board only when it changed (ETag, then 304 with no body).
 */
export async function lighter(req, { status, headers, body }) {
  if (req.method !== 'GET' || status !== 200 || typeof body !== 'string') return { status, headers, body }
  const out = { ...headers }
  if (req.url.split('?')[0].endsWith('/v1/board')) {
    const etag = `W/"${createHash('sha256').update(body).digest('base64url')}"`
    Object.assign(out, { etag, 'cache-control': 'private, no-cache' })
    if (String(req.headers['if-none-match'] ?? '').split(',').some((t) => t.trim() === etag)) return { status: 304, headers: { etag, 'cache-control': out['cache-control'] } }
  }
  if (body.length < 1024) return { status, headers: out, body }
  out.vary = 'accept-encoding'
  if (!GZIP.test(String(req.headers['accept-encoding'] ?? ''))) return { status, headers: out, body }
  return { status, headers: { ...out, 'content-encoding': 'gzip' }, body: await zip(body) }
}

/**
 * Whom failed sign-ins are counted against. Behind proxies, the address is the one the first trusted proxy saw: each
 * proxy adds one to the right of X-Forwarded-For, so anything further left is whatever the caller chose to send.
 */
export function clientAddress(req, proxies = 0) {
  const seen = proxies > 0 ? String(req.headers['x-forwarded-for'] ?? '').split(',').map((a) => a.trim()).filter(Boolean) : []
  return seen[seen.length - proxies] || req.socket.remoteAddress
}

export const listen = (team, port, ready, { proxies = 0 } = {}) =>
  createServer(async (req, res) => {
    try {
      const { status, headers, body } = await lighter(req, await team.handle(req, { address: clientAddress(req, proxies) }))
      res.writeHead(status, headers)
      res.end(body)
    } catch (e) {
      console.error(e)
      res.destroy()
    }
  }).listen(port, ready)

const PAGES = [['/board', 'board.html', 'text/html'], ['/board.js', 'board.js', 'text/javascript'], ['/board.css', 'board.css', 'text/css'], ['/mark.svg', 'mark.svg', 'image/svg+xml'], ['/connect', 'connect.html', 'text/html'], ['/connect.js', 'connect.js', 'text/javascript'], ['/passkey.js', 'passkey.js', 'text/javascript'], ['/notify.mjs', 'notify.mjs', 'text/javascript'], ['/theme.js', 'theme.js', 'text/javascript'], ['/review', 'board.html', 'text/html']]

/** The board's page, read from web/. It holds no data: everything it shows comes from the API, with the reader's own sign-in. */
export const boardPages = () =>
  Object.fromEntries(PAGES.map(([path, file, type]) => [path, { type: `${type}; charset=utf-8`, text: readFileSync(new URL(`./web/${file}`, import.meta.url), 'utf8') }]))

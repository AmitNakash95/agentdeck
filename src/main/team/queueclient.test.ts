import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { SelfHostedBackend } from './selfhosted'

describe('the team server client: shared queues', () => {
  it('calls the queue routes with the member token', async () => {
    const seen: string[] = []
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (d) => (body += d))
      req.on('end', () => {
        seen.push(`${req.method} ${req.url} ${req.headers.authorization} ${body && Object.keys(JSON.parse(body)).join()}`.trim())
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"won":true,"id":"q","queues":[]}')
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const team = new SelfHostedBackend(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'tok')
    await team.listQueues()
    await team.saveQueue({ name: 'n', repo: 'r', members: [], tasks: [], started: false })
    expect(await team.claimTask('q', 't')).toBe(true)
    await team.replyQueue('q', 'approved', 'h', {}, {})
    await team.removeQueue('q')
    server.close()
    expect(seen).toEqual([
      'GET /v1/queues Bearer tok',
      'POST /v1/queues Bearer tok name,repo,members,tasks,started',
      'POST /v1/queues/claim Bearer tok id,task',
      'POST /v1/queues/reply Bearer tok id,answer,hash,tasks,reports',
      'POST /v1/queues/remove Bearer tok id'
    ])
  })
})

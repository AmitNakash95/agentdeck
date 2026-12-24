import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the team server is plain JavaScript
import { TICKET, work } from '../../../server/work.mjs'

const row = { seq: '7', at: new Date('2026-01-01T00:00:00Z'), type: 'session.started', repo: 'r', user_name: 'Dana', session: 's', agent: 'claude', status: 'running', tickets: ['ENG-1'] }
const pool = { query: async () => ({ rows: [row] }) }
const event = { repo: 'r', user: 'Dana', session: 's', agent: 'claude', status: 'running', tickets: ['ENG-1'] }

describe('work events', () => {
  it('sends each event to the webhook, signed', async () => {
    const send = vi.fn(async () => ({}))
    await work({ pool, webhookUrl: 'https://hook.test/x', webhookSecret: 'k', send }).record('session.started', event)
    const [url, init] = send.mock.calls[0] as unknown as [string, { body: string; headers: Record<string, string> }]
    expect(url).toBe('https://hook.test/x')
    expect(JSON.parse(init.body)).toEqual({ version: 1, events: [{ seq: 7, at: '2026-01-01T00:00:00.000Z', type: 'session.started', ...event }] })
    expect(init.headers['x-agentdeck-signature']).toBe(`sha256=${createHmac('sha256', 'k').update(init.body).digest('hex')}`)
  })

  it('sends nothing without a webhook, and a webhook that is down stops nothing', async () => {
    const send = vi.fn(async () => Promise.reject(new Error('down')))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    await work({ pool, send }).record('session.started', event)
    expect(send).not.toHaveBeenCalled()
    await expect(work({ pool, webhookUrl: 'https://hook.test/x', send }).record('session.started', event)).resolves.toBeUndefined()
    quiet.mockRestore()
  })

  it('accepts Linear ids and GitHub issues only', () => {
    expect(['ENG-12', 'acme/app#4'].every((t) => TICKET.test(t))).toBe(true)
    expect(['fix the login', 'ENG-', '#4'].some((t) => TICKET.test(t))).toBe(false)
  })
})

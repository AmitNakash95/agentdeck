// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The board's own page and script (server/web), run as a browser runs them. A top-level function or variable named after
// one of the browser's (`history`, say) would break here as it does there.
const web = (file: string): string => readFileSync(join(process.cwd(), 'server', 'web', file), 'utf8')

const now = new Date().toISOString()
const ticket = (over: Record<string, unknown>) => ({ ticket: 'ENG-1', repo: 'github.com/acme/app', column: 'working', holder: null, sessions: [], pr: null, lastAt: now, ...over })
const BOARD = {
  you: 'Dana',
  team: 'Acme',
  days: 30,
  tickets: [
    ticket({ ticket: 'ENG-1', column: 'working', holder: { user: 'Dana', mine: true }, sessions: [{ user: 'Dana', agent: 'claude', status: 'running' }], myTokens: 1500 }),
    ticket({ ticket: 'ENG-2', column: 'waiting', sessions: [{ user: 'Omer', agent: 'codex', status: 'waiting' }] }),
    ticket({ ticket: 'ENG-3', column: 'review', repo: 'github.com/acme/site', pr: { number: 7, state: 'open', checks: 'fail' } }),
    ticket({ ticket: 'ENG-4', column: 'merged', repo: 'gitlab.com/acme/site', pr: { number: 8, state: 'merged', checks: 'pass' } })
  ],
  totals: { minTickets: 5, minPeople: 3, repos: [{ name: 'github.com/acme/app', tickets: 9, tokens: 2_000_000 }], models: [{ name: 'opus', tickets: 5, tokens: 900 }] }
}

let server: { board: unknown; events: unknown[]; fail: Record<string, number | 'offline'> }
let asked: string[]
let timers: (() => void)[]

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
const cards = (): string[] => all('.card').map((c) => c.dataset.ticket!)
const card = (id: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(`[data-ticket="${id}"]`)!
const press = (selector: string): void => document.querySelector<HTMLButtonElement>(selector)!.click()
const type = (id: string, value: string): void => {
  $<HTMLInputElement>(id).value = value
  $(id).dispatchEvent(new Event('input'))
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}
const tick = async (): Promise<void> => {
  timers.at(-1)!()
  await settle()
}

async function open(hash = '#code=adl_once'): Promise<void> {
  history.replaceState(null, '', `/board${hash}`)
  new Function(web('board.js'))()
  await settle()
}

// One document for the whole file, so listeners added to it by a script must be taken off between tests.
let listeners: [string, EventListenerOrEventListenerObject][] = []

beforeEach(() => {
  document.body.innerHTML = web('board.html').split('<body>')[1].split('<script')[0]
  sessionStorage.clear()
  localStorage.clear()
  server = { board: structuredClone(BOARD), events: [], fail: {} }
  asked = []
  timers = []
  const add = document.addEventListener.bind(document)
  vi.spyOn(document, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject) => {
    listeners.push([type, listener])
    add(type, listener)
  })
  vi.stubGlobal('setInterval', (fn: () => void) => timers.push(fn))
  vi.stubGlobal('clearInterval', () => undefined)
  vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/[\\"]/g, '\\$&') })
  vi.stubGlobal('fetch', async (path: string, init: { headers: { authorization: string } }) => {
    asked.push(`${path} ${init.headers.authorization}`)
    const key = path.split('?')[0]
    const failure = server.fail[key]
    if (failure === 'offline') throw new Error('Failed to fetch')
    if (failure) return { ok: false, status: failure, json: async () => ({ error: 'no' }) }
    const answers: Record<string, unknown> = { 'v1/board/session': { token: 'adb_session' }, 'v1/board': server.board, 'v1/events': { events: structuredClone(server.events) } }
    return { ok: true, status: 200, json: async () => answers[key] }
  })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

afterEach(() => {
  for (const [type, listener] of listeners) document.removeEventListener(type, listener)
  listeners = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('signing in', () => {
  it('uses the one-time code from the app and removes it from the address', async () => {
    await open()
    expect(asked).toEqual(['v1/board/session Bearer adl_once', 'v1/board Bearer adb_session'])
    expect(location.hash).toBe('')
    expect($('signin').hidden).toBe(true)
    expect($('app').hidden).toBe(false)
    expect($('team').textContent).toBe('Acme')
    expect($('who').textContent).toBe('Dana')
  })

  it('asks for an invite code or token, and accepts either', async () => {
    await open('')
    expect($('signin').hidden).toBe(false)
    expect(asked).toEqual([])
    type('code', `agentdeck://join?code=adk1_${btoa(JSON.stringify({ t: 'member-token' }))}`)
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(asked[0]).toBe('v1/board/session Bearer member-token')
    expect($<HTMLInputElement>('code').value).toBe('')
    expect(cards()).toHaveLength(4)
    press('#out')
    expect(sessionStorage.getItem('board')).toBeNull()
    expect($('app').hidden).toBe(true)
  })

  it('says when a token is refused, or the server cannot be reached', async () => {
    await open('')
    for (const [failure, said] of [[401, 'That code or token was not accepted.'], ['offline', 'Failed to fetch']] as const) {
      server.fail['v1/board/session'] = failure
      type('code', 'wrong')
      $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
      await settle()
      expect($('signin-error').textContent).toBe(said)
    }
  })

  it('says to open the board again when a link has expired', async () => {
    server.fail['v1/board/session'] = 401
    await open()
    expect($('signin-error').textContent).toContain('Open the board from AgentDeck again')
  })

  it('keeps the session when a reload finds the server down, and recovers', async () => {
    sessionStorage.setItem('board', 'adb_session')
    server.fail['v1/board'] = 'offline'
    await open('')
    expect(sessionStorage.getItem('board')).toBe('adb_session')
    expect($('app').hidden).toBe(false)
    expect($('live').textContent).toBe('Not updating')
    delete server.fail['v1/board']
    await tick()
    expect($('live').textContent).toBe('Live')
    expect($('error').hidden).toBe(true)
    expect(cards()).toHaveLength(4)
  })

  it('signs out when the server no longer accepts the session', async () => {
    await open()
    server.fail['v1/board'] = 401
    await tick()
    expect($('app').hidden).toBe(true)
    expect(sessionStorage.getItem('board')).toBeNull()
  })
})

describe('the board', () => {
  beforeEach(() => open())

  it('puts each ticket in its column and counts them', () => {
    expect(all('.column h2').map((h) => h.textContent)).toEqual(['Needs a person1', 'Working1', 'In review1', 'Merged1'])
    expect(all('.tile').map((t) => t.querySelector('b')!.textContent)).toEqual(['1', '1', '1', '1'])
    expect($('subtitle').textContent).toBe('4 tickets in the last 30 days · 2 people working now')
    expect(card('ENG-1').textContent).toContain('claude · working')
    expect(card('ENG-1').textContent).toContain('2k yours')
    expect(card('ENG-2').textContent).toContain('codex · waiting')
    expect(card('ENG-3').textContent).toContain('#7 · checks failing')
    expect(card('ENG-4').textContent).toContain('#8 · merged')
  })

  it('writes what the server sends as text, never as markup', async () => {
    server.board = { ...structuredClone(BOARD), team: '<b>x</b>', tickets: [ticket({ ticket: '<img src=x onerror=alert(1)>', sessions: [{ user: '<script>x</script>', agent: '<i>', status: 'running' }] })] }
    await tick()
    expect(all('img').every((i) => i.getAttribute('src') === 'mark.svg')).toBe(true)
    expect(all('script, i:not([style]), #team b')).toEqual([])
    expect(card('<img src=x onerror=alert(1)>').textContent).toContain('<script>x</script>')
  })

  it('searches by ticket, repository or person, and "/" goes to the search', () => {
    type('search', 'omer')
    expect(cards()).toEqual(['ENG-2'])
    type('search', 'acme/site')
    expect(cards()).toEqual(['ENG-3', 'ENG-4'])
    const slash = new KeyboardEvent('keydown', { key: '/', cancelable: true })
    document.dispatchEvent(slash)
    expect(document.activeElement).toBe($('search'))
    expect(slash.defaultPrevented).toBe(true)
  })

  it('filters to one repository and to your own tickets, and clears both from an empty result', () => {
    press('[data-repo="github.com/acme/site"]')
    expect(cards()).toEqual(['ENG-3'])
    press('#mine')
    expect($('mine').getAttribute('aria-pressed')).toBe('true')
    expect(cards()).toEqual([])
    expect($('empty').textContent).toContain('No tickets match')
    press('#empty button')
    expect(cards()).toHaveLength(4)
    press('#mine')
    expect(cards()).toEqual(['ENG-1'])
  })

  it('says how to start when there are no tickets at all', async () => {
    server.board = { ...structuredClone(BOARD), tickets: [], totals: { ...BOARD.totals, repos: [], models: [] } }
    await tick()
    expect($('empty').textContent).toContain('No tickets yet')
    expect($('columns').hidden).toBe(true)
    press('[data-view="tokens"]')
    expect($('totals').textContent).toContain('No total is large enough')
  })

  it('shows totals by repository and model, with the rule that protects people', () => {
    press('[data-view="tokens"]')
    expect($('view-board').hidden).toBe(true)
    expect($('title').textContent).toBe('Tokens')
    expect($('rule').textContent).toContain('never per person')
    expect(all('.panel h2').map((h) => h.textContent)).toEqual(['By repository', 'By model'])
    expect($('totals').textContent).toContain('acme/app2.0M9 tickets')
    press('[data-view="board"]')
    expect($('view-board').hidden).toBe(false)
  })

  it('redraws only on a change, and keeps the keyboard where it was', async () => {
    const before = card('ENG-2')
    before.focus()
    await tick()
    expect(card('ENG-2')).toBe(before)
    server.board = { ...structuredClone(BOARD), days: 31 }
    await tick()
    expect(card('ENG-2')).not.toBe(before)
    expect(document.activeElement).toBe(card('ENG-2'))
    const repo = document.querySelector<HTMLElement>('[data-repo="github.com/acme/site"]')!
    repo.focus()
    server.board = { ...structuredClone(BOARD), days: 32 }
    await tick()
    expect(document.activeElement!.getAttribute('data-repo')).toBe('github.com/acme/site')
  })

  it('shortens a GitHub issue to its number on the card, not in its sheet', async () => {
    server.board = { ...structuredClone(BOARD), tickets: [ticket({ ticket: 'acme/app#12' })] }
    await tick()
    expect(card('acme/app#12').querySelector('strong')!.textContent).toBe('#12')
    card('acme/app#12').click()
    expect($('sheet-title').textContent).toBe('acme/app#12')
  })

  it('opens a ticket with its history, newest first, and closes it', async () => {
    const e = (type: string, over: object = {}) => ({ type, user: 'Omer', at: now, ...over })
    server.events = [
      e('ticket.claimed'),
      e('session.started'),
      e('session.status', { status: 'waiting' }),
      e('session.status', { status: 'running' }),
      e('pr.updated', { pr: { number: 7, state: 'open', checks: 'fail' } }),
      e('pr.updated', { pr: { number: 7, state: 'merged', checks: 'none' } }),
      e('session.ended'),
      e('ticket.released'),
      e('something.new')
    ]
    card('ENG-3').click()
    await settle()
    expect($<HTMLDialogElement>('sheet').open).toBe(true)
    expect(asked.at(-1)).toContain('v1/events?limit=1000&ticket=ENG-3')
    expect(all('#events li > span:last-child > span').map((s) => s.textContent)).toEqual([
      'Omer something.new',
      'Omer released the ticket',
      'Omer ended a session',
      'Omer pull request #7 is merged',
      'Omer pull request #7 is open, checks fail',
      'Omer is working',
      'Omer is waiting for a person',
      'Omer started a session',
      'Omer took the ticket'
    ])
    expect(document.querySelector<HTMLAnchorElement>('#sheet-facts a')!.href).toBe('https://github.com/acme/site/pull/7')
    press('#close')
    expect($<HTMLDialogElement>('sheet').open).toBe(false)
  })

  it('links a pull request only on GitHub, and names who holds the ticket', async () => {
    card('ENG-4').click()
    await settle()
    expect(document.querySelector('#sheet-facts a')).toBeNull()
    expect($('events').textContent).toBe('Nothing recorded yet.')
    card('ENG-1').click()
    await settle()
    expect($('sheet-facts').textContent).toContain('You hold this ticket')
  })

  it('says when a history cannot be read', async () => {
    server.fail['v1/events'] = 500
    card('ENG-1').click()
    await settle()
    expect($('events').textContent).toBe('no')
  })

  it('cycles the appearance and remembers it', () => {
    expect($('theme').title).toBe('Appearance: follows your system')
    press('#theme')
    expect(document.documentElement.dataset.theme).toBe('dark')
    press('#theme')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('theme')).toBe('light')
    press('#theme')
    expect($('theme').title).toBe('Appearance: follows your system')
  })
})

it('keeps the stylesheet honest about hidden parts and the preferences it follows', () => {
  const css = web('board.css')
  expect(css).toContain('[hidden] { display: none !important; }')
  for (const q of ['prefers-reduced-motion', 'prefers-reduced-transparency', 'prefers-contrast']) expect(css).toContain(q)
  // The policy the server sends allows no inline style and nothing from elsewhere.
  expect(web('board.html')).not.toMatch(/style=|<style|https?:/)
})

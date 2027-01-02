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

let server: { board: unknown; events: unknown[]; fail: Record<string, number | 'offline'>; more: Record<string, unknown>; etag?: string }
let sent: { path: string; method: string; body?: Record<string, unknown>; tag?: string }[]
let asked: string[]
let timers: (() => void)[]
/** How far the clock was moved on: a second press right after the first counts as a double-click. */
let later = 0
const pause = (ms = 1000): void => void (later += ms)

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
let listeners: [EventTarget, string, EventListenerOrEventListenerObject][] = []

beforeEach(() => {
  document.body.innerHTML = web('board.html').split('<body>')[1].split('<script')[0]
  sessionStorage.clear()
  localStorage.clear()
  server = { board: structuredClone(BOARD), events: [], fail: {}, more: {} }
  sent = []
  asked = []
  timers = []
  later = 0
  document.title = 'AgentDeck team console'
  const clock = Date.now.bind(Date)
  vi.spyOn(Date, 'now').mockImplementation(() => clock() + later)
  for (const target of [document, window]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.push([target, type, listener])
      add(type, listener)
    })
  }
  vi.stubGlobal('setInterval', (fn: () => void) => timers.push(fn))
  vi.stubGlobal('clearInterval', () => undefined)
  vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/[\\"]/g, '\\$&') })
  vi.stubGlobal('fetch', async (path: string, init: { method?: string; headers: { authorization?: string; 'if-none-match'?: string }; body?: string }) => {
    asked.push(`${path} ${init.headers.authorization}`)
    sent.push({ path, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body), ...(init.headers['if-none-match'] && { tag: init.headers['if-none-match'] }) })
    const key = path.split('?')[0]
    const failure = server.fail[key]
    if (failure === 'offline') throw new Error('Failed to fetch')
    if (failure) return { ok: false, status: failure, json: async () => ({ error: 'no' }) }
    const answers: Record<string, unknown> = { 'v1/board/session': { token: 'adb_session' }, 'v1/board': server.board, 'v1/events': { events: structuredClone(server.events) }, ...server.more }
    // A second page of lessons is empty.
    if (key === 'v1/board' && server.etag && init.headers['if-none-match'] === server.etag) return { ok: false, status: 304, json: async () => Promise.reject(new Error('no body')) }
    return { ok: true, status: 200, headers: { get: () => server.etag ?? null }, json: async () => (/after=./.test(path) ? [] : answers[key]) }
  })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

afterEach(() => {
  for (const [target, type, listener] of listeners) target.removeEventListener(type, listener)
  listeners = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('signing in', () => {
  it('keeps a sign-in of its own for each team on the same host', async () => {
    sessionStorage.setItem('board', 'adb_first')
    history.replaceState(null, '', '/t/mobile/board')
    new Function(web('board.js'))()
    await settle()
    // Nothing of the first team's is sent to this one, or lost.
    expect(asked.join(' ')).not.toContain('adb_first')
    expect(sessionStorage.getItem('board')).toBe('adb_first')
    history.replaceState(null, '', '/t/mobile/board#code=adl_once')
    new Function(web('board.js'))()
    await settle()
    expect(sessionStorage.getItem('mobile:board')).toBe('adb_session')
    expect(sessionStorage.getItem('board')).toBe('adb_first')
  })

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
    server.fail['v1/web/session'] = 401
    await open('')
    expect($('signin').hidden).toBe(false)
    expect(asked).toEqual([])
    type('code', `agentdeck://join?code=adk1_${btoa(JSON.stringify({ t: 'member-token' }))}`)
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(asked.slice(0, 2)).toEqual(['v1/web/session undefined', 'v1/board/session Bearer member-token'])
    expect($<HTMLInputElement>('code').value).toBe('')
    expect(cards()).toHaveLength(4)
    press('#out')
    expect(sessionStorage.getItem('board')).toBeNull()
    expect($('app').hidden).toBe(true)
  })

  it('says when a token is refused, or the server cannot be reached', async () => {
    await open('')
    for (const [failure, said] of [[401, 'That code or token was not accepted.'], ['offline', 'Cannot reach the server. Check your connection.']] as const) {
      server.fail['v1/web/session'] = failure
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
    expect($('signin-error').textContent).toContain('open the board from AgentDeck')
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
    expect($('subtitle').textContent).toBe('4 tickets in the last 30 days · 1 person working now, 1 waiting')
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
    expect(all('#totals .panel h2').map((h) => h.textContent)).toEqual(['By repository', 'By model'])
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
  // Nothing is loaded from elsewhere; the only outside address is a link the person follows.
    expect(web('board.html')).not.toMatch(/style=|<style|src="https?:|<link[^>]+https?:/)
})

describe('the console, signed in with a code', () => {
  const LESSONS = [
    { id: 'a', repo: 'github.com/acme/app', text: 'Run the seed first', author: 'Dana', status: 'suggested', createdAt: now },
    { id: 'b', repo: 'github.com/acme/site', text: '<img src=x onerror=alert(1)>', author: 'Omer', createdAt: now }
  ]
  const MEMBERS = [
    { id: '1', name: 'Dana', role: 'member', revoked: false, neverJoined: true },
    { id: '2', name: 'Omer', role: 'admin', revoked: false },
    { id: '3', name: 'Gone', role: 'member', revoked: true }
  ]
  const button = (within: string, label: string): HTMLButtonElement => all(`${within} button`).find((b) => b.textContent === label) as HTMLButtonElement
  const click = async (b: HTMLElement): Promise<void> => {
    b.click()
    await settle()
  }
  const signIn = async (who: Record<string, unknown>): Promise<void> => {
    server.more = {
      'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' },
      'v1/whoami': who,
      'v1/members': MEMBERS,
      'v1/members/invite': { token: 'inv_new', expiresAt: now },
      'v1/members/revoke': { ok: true },
      'v1/members/role': { ok: true },
      'v1/learnings/decide': { ok: true },
      'v1/session': { ok: true },
      'v1/learnings': LESSONS
    }
    await open('')
    type('code', 'inv_abc')
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    await settle()
  }

  it('reads the lessons again while they are open, and keeps what was typed, also when somebody else decided', async () => {
    await signIn({ role: 'admin', owner: true })
    await click(document.querySelector<HTMLElement>('[data-view="lessons"]')!)
    const typed = document.querySelector('textarea')!
    typed.focus()
    typed.value = 'My better words'
    typed.dispatchEvent(new Event('input'))
    const later = async (lessons: unknown[]): Promise<void> => {
      server.more['v1/learnings'] = lessons
      pause(61_000)
      await tick()
      await settle()
      await settle()
    }
    await later([...LESSONS, { ...LESSONS[0], id: 'c', text: 'Another agent’s idea' }])
    expect($('subtitle').textContent).toBe('2 waiting for review · 1 approved')
    expect([...document.querySelectorAll('textarea')].map((t) => t.value)).toEqual(expect.arrayContaining(['My better words', 'Another agent’s idea']))
    expect((document.activeElement as HTMLTextAreaElement).value).toBe('My better words')
    // Somebody else approves it meanwhile: the words stay until they are let go.
    await later([{ ...LESSONS[0], status: undefined }, LESSONS[1]])
    expect($('lessons').textContent).toContain('Decided while you were editing')
    expect($('lessons').textContent).toContain('My better words')
    await click(button('#lessons', 'Discard my edit'))
    expect($('lessons').textContent).not.toContain('My better words')
  })

  it('draws many lessons a page at a time, searches all of them, and keeps what was typed', async () => {
    await signIn({ role: 'admin', owner: true })
    const many = Array.from({ length: 250 }, (_, i) => ({ ...LESSONS[0], id: `l${i}`, text: `Lesson ${i}`, createdAt: new Date(Date.parse(now) - i * 1000).toISOString() }))
    server.more['v1/learnings'] = many
    await click(document.querySelector<HTMLElement>('[data-view="lessons"]')!)
    const drawn = (): number => all('#lessons .lesson').length
    const box = (id: string): HTMLTextAreaElement => document.querySelector(`#lessons [data-id="${id}"] textarea`)!
    expect(drawn()).toBe(100)
    expect($('lessons').textContent).toContain('100 of 250 shown')
    box('l99').value = 'My better words'
    box('l99').dispatchEvent(new Event('input'))
    await click(button('#lessons', 'Show more'))
    expect(drawn()).toBe(200)
    expect(box('l99').value).toBe('My better words')
    expect(document.activeElement).toBe(document.querySelector('#lessons [data-id="l100"]'))
    // One far down the list is found, and the count said is of all that match.
    $('search').focus()
    type('search', 'lesson 249')
    expect(drawn()).toBe(1)
    type('search', '')
    expect(drawn()).toBe(100)
    // Read again with newer ones on top: the one typed in stays although it is now past the page.
    server.more['v1/learnings'] = [{ ...LESSONS[0], id: 'new', text: 'Newest', createdAt: new Date(Date.parse(now) + 1000).toISOString() }, ...many]
    pause(61_000)
    await tick()
    await settle()
    await settle()
    expect(box('l99').value).toBe('My better words')
    expect(drawn()).toBe(101)
    expect($('lessons').textContent).toContain('101 of 251 shown')
  })

  it('says how many tickets there are when it shows only some', async () => {
    server.board = { ...BOARD, ticketsTotal: 900 }
    await open()
    expect($('subtitle').textContent).toContain('Showing 4 of 900 tickets in the last 30 days')
  })

  it('asks for the board only if it changed, and keeps showing it when it did not', async () => {
    server.etag = 'W/"one"'
    await open()
    await tick()
    expect(sent.filter((c) => c.path === 'v1/board').map((c) => c.tag)).toEqual([undefined, 'W/"one"'])
    expect(cards()).toContain('ENG-1')
    server.etag = 'W/"two"'
    server.board = { ...BOARD, tickets: [ticket({ ticket: 'ENG-9' })] }
    await tick()
    expect(cards()).toEqual(['ENG-9'])
  })

  it('shows an admin the lessons to review, and approves the edited text', async () => {
    await signIn({ role: 'admin', owner: true })
    await click(document.querySelector<HTMLElement>('[data-view="lessons"]')!)
    expect($('subtitle').textContent).toBe('1 waiting for review · 1 approved')
    const text = document.querySelector('textarea')!
    text.value = 'Run the seed, then test'
    text.dispatchEvent(new Event('input'))
    await click(button('#lessons', 'Approve'))
    expect(sent.find((x) => x.path === 'v1/learnings/decide')!.body).toEqual({ id: 'a', action: 'approve', read: expect.any(String), readDetails: {}, text: 'Run the seed, then test', seenStatus: 'suggested' })
    await click(document.querySelector<HTMLElement>('[data-kind="approved"]')!)
    expect($('lessons').textContent).toContain('<img src=x onerror=alert(1)>')
    expect(all('#lessons img')).toEqual([])
    await click(button('#lessons', 'Remove'))
    pause()
    await click(button('#lessons', 'Remove: sure?'))
    expect(sent.filter((x) => x.path === 'v1/learnings/decide').at(-1)!.body).toEqual({ id: 'b', action: 'reject', seenStatus: 'approved' })
  })

  it('invites people and asks twice before removing one', async () => {
    await signIn({ role: 'admin', owner: true })
    await click(document.querySelector<HTMLElement>('[data-view="people"]')!)
    expect(all('.member')).toHaveLength(3)
    await click(button('#members', 'New code'))
    const code = /adk1_[\w-]+/.exec($('code-box').querySelector('code')!.textContent!)![0]
    expect(JSON.parse(atob(code.slice(5).replace(/-/g, '+').replace(/_/g, '/')))).toMatchObject({ t: 'inv_new', k: 'selfhosted', n: 'Acme' })
    await click(button('#members', 'Make admin'))
    await click(button('#members', 'Remove'))
    expect(sent.some((x) => x.path === 'v1/members/revoke')).toBe(false)
    // The second half of a double-click is not a yes.
    await click(button('#members', 'Remove: sure?'))
    expect(sent.some((x) => x.path === 'v1/members/revoke')).toBe(false)
    pause()
    await click(button('#members', 'Remove: sure?'))
    expect(sent.find((x) => x.path === 'v1/members/revoke')!.body).toEqual({ id: '1' })
    await click($('out'))
    expect(sent.at(-1)).toMatchObject({ path: 'v1/session', method: 'DELETE' })
    expect(sessionStorage.getItem('refresh')).toBeNull()
    expect($('code-box').textContent).toBe('')
  })

  it('gives a member no member list and no approve button', async () => {
    await signIn({ role: 'member' })
    expect(document.querySelector<HTMLElement>('[data-view="people"]')!.hidden).toBe(true)
    await click(document.querySelector<HTMLElement>('[data-view="lessons"]')!)
    expect($('lessons').textContent).toContain('Run the seed first')
    expect(button('#lessons', 'Approve')).toBeUndefined()
  })
})

describe('the Connect tab', () => {
  const tab = () => document.querySelector<HTMLButtonElement>('[data-view="connect"]')!

  it('is there, except where the host decides who is in the team', async () => {
    await open()
    expect(tab().hidden).toBe(false)
    document.body.innerHTML = web('board.html').split('<body>')[1].split('<script')[0]
    sessionStorage.clear()
    server.board = { ...structuredClone(BOARD), hostMembers: true }
    await open()
    expect(tab().hidden).toBe(true)
  })

  it('is not linked from the sign-in page of a server whose host decides', async () => {
    // @ts-expect-error: the server is plain JavaScript
    const { teamServer } = await import('../../../server/core.mjs')
    const pages = { '/board': { type: 'text/html', text: web('board.html') } }
    const served = async (hostMembers: boolean): Promise<string> => (await (teamServer({ pool: {}, pages, hostMembers }).fetch(new Request('https://team.test/board')) as Promise<Response>)).text()
    expect(await served(false)).toContain('href="connect"')
    expect(await served(true)).not.toContain('href="connect"')
    expect(await served(true)).toContain('data-host-members')
  })

  it('asks for no invite or admin code where the host decides, and a token opens the board', async () => {
    document.body.dataset.hostMembers = ''
    server.fail['v1/web/session'] = 404
    await open('')
    const gate = document.querySelector('#signin')!
    expect(gate.textContent).not.toMatch(/invite|admin code|How to connect/i)
    expect($('code').getAttribute('placeholder')).toBe('Token')
    ;($('code') as HTMLInputElement).value = 'host-token'
    gate.dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect($('app').hidden).toBe(false)
    delete document.body.dataset.hostMembers
  })
})

describe('a host that signs browsers in', () => {
  afterEach(() => delete document.body.dataset.browserSignin)

  it('needs no code: it signs in by itself, stays out after Sign out, and back in with one press', async () => {
    document.body.dataset.browserSignin = ''
    server.more = { 'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' }, 'v1/whoami': { role: 'member' }, 'v1/learnings': [] }
    await open('')
    await settle()
    expect($('app').hidden).toBe(false)
    $('out').click()
    await settle()
    expect($('signin').hidden).toBe(false)
    expect($('code').hidden).toBe(true)
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    await settle()
    expect($('app').hidden).toBe(false)
  })

  it('says where to sign in when the host does not know the browser', async () => {
    document.body.dataset.browserSignin = ''
    server.fail['v1/web/session'] = 401
    await open('')
    await settle()
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    await settle()
    expect($('signin-error').textContent).toContain('in this browser first')
  })
})

describe('the Settings tab', () => {
  const LIMITS = { limits: { lessonsPerMinute: 30, lessonsPerDay: 1000, suggestionsWaiting: 200 }, maximums: { lessonsPerMinute: 1000, lessonsPerDay: 100000, suggestionsWaiting: 5000 }, historyDays: null, hostHistoryDays: null, minHistoryDays: 30 }
  const tab = () => document.querySelector<HTMLButtonElement>('[data-view="settings"]')!
  const field = (name: string) => document.querySelector<HTMLInputElement>(`#limits [name="${name}"]`)!
  const enter = (name: string, value: string): void => {
    field(name).value = value
    field(name).dispatchEvent(new Event('input', { bubbles: true }))
  }
  const fire = async (id: string, event = 'change'): Promise<void> => {
    $(id).dispatchEvent(new Event(event, { bubbles: true, cancelable: true }))
    await settle()
    await settle()
  }
  const posted = () => sent.filter((c) => c.method === 'POST' && !c.path.includes('session')).map((c) => [c.path, c.body])
  const signIn = async (who: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<void> => {
    server.more = {
      'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' },
      'v1/whoami': who,
      'v1/learnings': [],
      'v1/repos': { rules: ['github.com/acme/app', 'github.com/acme/*'] },
      'v1/repos/remove': { rules: [] },
      'v1/savers': { savers: ['github', 'later'] },
      'v1/settings/limits': LIMITS,
      'v1/settings/review': { ok: true },
      ...more
    }
    await open('')
    type('code', 'inv_abc')
    await fire('signin', 'submit')
  }
  const show = async (): Promise<void> => {
    tab().click()
    await settle()
    await settle()
  }
  const creator = { role: 'admin', owner: true, reviewBy: 'admin', secondPerson: false }

  it('is not there for a member', async () => {
    await signIn({ role: 'member', reviewBy: 'members' })
    expect(tab().hidden).toBe(true)
  })

  it('shows what is in force, with All for history that is never deleted', async () => {
    await signIn(creator)
    expect(tab().hidden).toBe(false)
    await show()
    expect(all('#repo-rules .member').map((r) => r.textContent)).toEqual(['github.com/acme/appRemove', 'github.com/acme/*every repository of this ownerRemove'])
    expect($<HTMLSelectElement>('review-by').value).toBe('admin')
    expect(field('lessonsPerDay').value).toBe('1000')
    expect(field('historyDays').placeholder).toBe('All')
    expect($<HTMLButtonElement>('save-limits').disabled).toBe(true)
    expect(all('#savers label').map((l) => [l.textContent, l.querySelector('input')!.checked])).toEqual([
      ['GitHub pull requests', true],
      ['Files and context', false],
      ['Linear issues', false],
      ['later', true]
    ])
  })

  it('sends each change to the server', async () => {
    await signIn(creator)
    await show()
    $<HTMLInputElement>('repo-pattern').value = ' gitlab.com/acme/* '
    await fire('add-repo', 'submit')
    expect($<HTMLInputElement>('repo-pattern').value).toBe('')
    all('#repo-rules button')[0].click()
    await settle()
    $<HTMLSelectElement>('review-by').value = 'members'
    await fire('review-by')
    $<HTMLInputElement>('second-person').checked = true
    await fire('second-person')
    all('#savers input')[1].click()
    await settle()
    // Nothing is saved until its Save button, and each changed setting says so.
    const warned = () => all('.unsaved').map((note) => note.previousElementSibling!.querySelector('input, select')!.id || (note.previousElementSibling!.querySelector('input') as HTMLInputElement).value)
    expect(warned()).toEqual(['review-by', 'second-person', 'files'])
    expect(posted().filter(([path]) => path !== 'v1/repos' && path !== 'v1/repos/remove')).toEqual([])
    await fire('review', 'submit')
    await fire('savers-form', 'submit')
    expect([$('review-saved').textContent, $('savers-saved').textContent]).toEqual(['Saved.', 'Saved.'])
    expect(posted()).toEqual([
      ['v1/repos', { pattern: 'gitlab.com/acme/*' }],
      ['v1/repos/remove', { pattern: 'github.com/acme/app' }],
      ['v1/settings/review', { reviewBy: 'members', secondPerson: true }],
      ['v1/savers', { id: 'files', on: true }]
    ])
  })

  it('asks before the last repository rule goes', async () => {
    await signIn(creator, { 'v1/repos': { rules: ['github.com/acme/app'] } })
    await show()
    const remove = all('#repo-rules button')[0]
    remove.click()
    await settle()
    expect(remove.textContent).toBe('Accept any repository?')
    expect(posted()).toEqual([])
  })

  it('saves only what changed, and warns only before a number of days that can be saved', async () => {
    await signIn(creator)
    await show()
    enter('historyDays', '5')
    expect($('history-warning').hidden).toBe(true)
    enter('historyDays', '90')
    enter('lessonsPerMinute', '')
    expect($('history-warning').textContent).toContain('older than 90 days will be deleted')
    expect($('save-limits').textContent).toBe('Save and delete older activity')
    await fire('limits', 'submit')
    expect($('save-limits').textContent).toBe('Delete older activity: sure?')
    await fire('limits', 'submit')
    expect(posted()).toEqual([])
    pause()
    await fire('limits', 'submit')
    expect(posted()).toEqual([['v1/settings/limits', { lessonsPerMinute: null, historyDays: 90 }]])
    expect($('limits-saved').textContent).toBe('Saved.')
  })

  it('does not warn past what the host keeps, and leaves the days to the creator', async () => {
    await signIn({ role: 'admin', owner: false, reviewBy: 'members' }, { 'v1/settings/limits': { ...LIMITS, historyDays: 60, hostHistoryDays: 90 } })
    await show()
    expect(field('historyDays').disabled).toBe(true)
    expect($<HTMLSelectElement>('review-by').disabled).toBe(true)
    expect($<HTMLInputElement>('second-person').disabled).toBe(true)
    expect($('history-note').textContent).toContain('at most 90 days')
    expect($('history-note').textContent).toContain('Only the team’s creator')
  })

  it('says why a change was refused, keeps what was typed, and still says it after the board refreshes', async () => {
    await signIn(creator)
    await show()
    server.fail['v1/settings/limits'] = 400
    enter('lessonsPerDay', '7')
    await fire('limits', 'submit')
    expect([$('limits-saved').textContent, $('limits-saved').className]).toEqual(['Not saved: no', 'result bad'])
    await tick()
    expect($('limits-saved').textContent).toBe('Not saved: no')
    expect(field('lessonsPerDay').value).toBe('7')
    server.fail = { 'v1/settings/review': 403 }
    $<HTMLSelectElement>('review-by').value = 'members'
    await fire('review-by')
    await fire('review', 'submit')
    expect($('review-saved').textContent).toBe('Not saved: no')
    expect($<HTMLSelectElement>('review-by').value).toBe('members')
  })

  it('keeps typed limits and the same boxes through another change', async () => {
    await signIn(creator)
    await show()
    enter('lessonsPerDay', '50')
    const box = all('#savers input')[1]
    box.click()
    await fire('savers-form', 'submit')
    expect(field('lessonsPerDay').value).toBe('50')
    expect($<HTMLButtonElement>('save-limits').disabled).toBe(false)
    expect(all('#savers input')[1]).toBe(box)
  })

  it('follows a limit somebody else changed, so saving does not undo it', async () => {
    await signIn(creator)
    await show()
    enter('lessonsPerMinute', '10')
    server.more['v1/settings/limits'] = { ...LIMITS, limits: { ...LIMITS.limits, lessonsPerDay: 500 }, historyDays: 60 }
    all('#savers input')[1].click()
    await fire('savers-form', 'submit')
    expect(field('lessonsPerDay').value).toBe('500')
    expect(field('historyDays').value).toBe('60')
    expect(field('lessonsPerMinute').value).toBe('10')
    await fire('limits', 'submit')
    expect(posted().at(-1)).toEqual(['v1/settings/limits', { lessonsPerMinute: 10 }])
  })

  it('warns when emptying the days box falls back to a shorter server standard', async () => {
    await signIn(creator, { 'v1/settings/limits': { ...LIMITS, historyDays: 365, standardHistoryDays: 90 } })
    await show()
    enter('historyDays', '')
    expect(document.getElementById('history-warning')!.textContent).toContain('older than 90 days')
  })

  it('gives the server’s owner the teams on it and what applies to every one', async () => {
    const SERVER = { teams: [{ slug: 'platform', name: 'Platform', closed: false, path: 't/platform' }, { slug: 'old', name: 'Old', closed: true, path: 't/old' }], defaults: { lessonsPerDay: 500 }, maximums: {}, most: { lessonsPerMinute: 1000, lessonsPerDay: 100000, suggestionsWaiting: 5000, historyDays: 36500 } }
    await signIn(creator, { 'v1/server': SERVER })
    await show()
    await settle()
    const teams = document.getElementById('teams')!
    expect(teams.textContent).toContain('Platform')
    expect(teams.textContent).toContain('closed, its data is kept')
    expect(teams.querySelector('a')!.getAttribute('href')).toBe('t/platform/board')
    const [close, reopen] = [...teams.querySelectorAll('button')]
    close.click()
    await settle()
    expect(close.textContent).toBe('Stop this team: sure?')
    pause()
    close.click()
    await settle()
    expect(reopen.textContent).toBe('Reopen')
    teams.querySelectorAll('button')[1].click()
    for (let i = 0; i < 6; i++) await settle()
    const box = (name: string) => document.querySelector<HTMLInputElement>(`#server-settings [name="${name}"]`)!
    const type = (name: string, value: string) => {
      box(name).value = value
      box(name).dispatchEvent(new Event('input', { bubbles: true }))
    }
    expect(box('defaults.lessonsPerDay').value).toBe('500')
    type('defaults.lessonsPerDay', '')
    type('maximums.historyDays', '90')
    await fire('server-settings', 'submit')
    expect(posted().filter(([p]) => p === 'v1/server/settings')).toEqual([])
    expect(document.getElementById('save-server')!.textContent).toBe('Delete older activity: sure?')
    pause()
    await fire('server-settings', 'submit')
    ;(document.getElementById('team-name') as HTMLInputElement).value = 'Mobile'
    ;(document.getElementById('team-slug') as HTMLInputElement).value = 'mobile'
    await fire('add-team', 'submit')
    expect(posted()).toEqual([
      ['v1/server/teams/close', { slug: 'platform', closed: true }],
      ['v1/server/teams/close', { slug: 'old', closed: false }],
      ['v1/server/settings', { defaults: { lessonsPerDay: null }, maximums: { historyDays: 90 } }],
      ['v1/server/teams', { slug: 'mobile', name: 'Mobile' }]
    ])
  })

  it('goes nowhere for a team name the server would not have', async () => {
    await signIn(creator)
    const before = posted().length
    const option = document.createElement('option')
    option.value = '../../evil'
    $('team-switch').append(option)
    $<HTMLSelectElement>('team-switch').value = option.value
    $('team-switch').dispatchEvent(new Event('change'))
    await settle()
    expect(posted()).toHaveLength(before)
  })

  it('shows the help tab as soon as the owner turns help on, and keeps passkeys when it is off', async () => {
    vi.stubGlobal('passkeys', { here: () => true })
    const SERVER = { teams: [], defaults: {}, maximums: {}, most: {}, help: false }
    await signIn(creator, { 'v1/server': SERVER })
    await show()
    await settle()
    const tab = (name: string) => document.querySelector<HTMLElement>(`[data-view="${name}"]`)!
    expect([tab('help').hidden, tab('account').hidden]).toEqual([true, false])
    server.more['v1/whoami'] = { ...creator, features: ['help'] }
    server.more['v1/server'] = { ...SERVER, help: true }
    const box = document.getElementById('help-on') as HTMLInputElement
    box.checked = true
    box.dispatchEvent(new Event('change'))
    expect(posted()).toEqual([])
    await fire('server-settings', 'submit')
    for (let i = 0; i < 8; i++) await settle()
    expect($('server-saved').textContent).toBe('Saved.')
    expect(posted()).toContainEqual(['v1/server/settings', { help: true }])
    expect([tab('help').hidden, box.checked]).toEqual([false, true])
  })

  it('lets the app approve only when you allow the code it shows', async () => {
    const hash = 'ab12cd34'.repeat(8)
    const HELP = { asked: [], toHelp: [], reported: [], apps: [{ id: 'x', name: 'Laptop', createdAt: new Date().toISOString() }], settings: { capabilities: [], askers: null, reads: false, prompts: false }, teammates: [] }
    server.more = { 'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' }, 'v1/whoami': { ...creator, features: ['help'] }, 'v1/help': HELP, 'v1/learnings': [], 'v1/repos': { rules: [] }, 'v1/savers': { savers: [] }, 'v1/settings/limits': LIMITS }
    await open(`#approve=${hash}&name=Laptop`)
    expect(document.getElementById('signin-app')!.hidden).toBe(false)
    expect(location.hash).toContain('approve=')
    type('code', 'inv_x')
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    for (let i = 0; i < 3; i++) await settle()
    expect(document.getElementById('app-ask')!.hidden).toBe(false)
    expect(document.getElementById('app-code')!.textContent).toBe('AB12-CD34-AB12-CD34')
    expect(document.getElementById('apps')!.textContent).toContain('Laptop')
    expect(sent.some((c) => c.path === 'v1/help/app')).toBe(false)
    press('#app-yes')
    await settle()
    expect(sent.find((c) => c.path === 'v1/help/app')?.body).toEqual({ hash, name: 'Laptop' })
  })

  it('offers somebody who only reads nothing the server would refuse', async () => {
    const HELP = { asked: [], toHelp: [], reported: [{ tag: 'aws', state: 'new', live: true }], settings: { capabilities: [], askers: null, reads: false, prompts: false }, teammates: [] }
    await signIn(creator, { 'v1/help': HELP, 'v1/whoami': { role: 'member', readOnly: true, features: ['help'] } })
    press('[data-view="help"]')
    for (let i = 0; i < 3; i++) await settle()
    expect($('help-status').textContent).toBe('Your sign-in only reads, so you cannot ask for help or offer it.')
    expect([$('help-change').hidden, $('help-new').hidden, $('help-settings').hidden, $('notify-panel').hidden]).toEqual([true, true, true, true])
    expect(all('#help-mine button')).toHaveLength(0)
  })

  it('stops offering another helper once a request is answered', async () => {
    const asked = (first: string) => [{ id: '1', repo: 'github.com/acme/shop', tags: ['figma'], need: 'x', hash: 'h', state: 'open', nobody: false, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), offers: [{ member_id: 'a', name: 'Noa', state: first }, { member_id: 'b', name: 'Omer', state: 'offered' }] }]
    const HELP = { asked: asked('offered'), toHelp: [], reported: [], settings: { capabilities: [], askers: null, reads: false, prompts: false }, teammates: [] }
    await signIn(creator, { 'v1/help': HELP, 'v1/whoami': { ...creator, features: ['help'] } })
    press('[data-view="help"]')
    await settle()
    const asks = () => all('#help-mine button').filter((b) => b.textContent?.startsWith('Ask '))
    expect(asks()).toHaveLength(2)
    server.more['v1/help'] = { ...HELP, asked: asked('sent') }
    press('[data-view="help"]')
    for (let i = 0; i < 3; i++) await settle()
    expect(asks()).toHaveLength(0)
  })

  it('asks everyone in the team unless you choose people, and takes capabilities one at a time', async () => {
    const HELP = { asked: [], toHelp: [], settings: { capabilities: ['figma'], askers: null, reads: false, prompts: false }, teammates: [{ id: 'a', name: 'Noa' }, { id: 'b', name: 'Omer' }] }
    await signIn(creator, { 'v1/help': HELP, 'v1/whoami': { ...creator, features: ['help'] } })
    press('[data-view="help"]')
    await settle()
    expect($('help-status').textContent).toBe('You help with figma. Everyone in this team can ask.')
    press('#help-change')
    for (let i = 0; i < 4; i++) await settle()
    expect($('view-account').hidden).toBe(false)
    expect($('help-askers').hidden).toBe(true)
    $<HTMLInputElement>('help-add').value = 'AWS, Product Spec'
    press('#help-add-button')
    // Saved as it is made, with no Save to remember.
    await settle()
    expect(posted().at(-1)).toEqual(['v1/help/settings', { capabilities: ['figma', 'aws', 'product-spec'], askers: null, reads: false, prompts: false }])
    for (let i = 0; i < 3; i++) await settle()
    press('#help-chips button')
    await settle()
    expect(posted().at(-1)![1]).toMatchObject({ capabilities: ['aws', 'product-spec'] })
    for (let i = 0; i < 3; i++) await settle()
    $<HTMLInputElement>('help-some').checked = true
    $('help-some').dispatchEvent(new Event('change'))
    expect($('help-askers').hidden).toBe(false)
    await settle()
    expect($('help-saved').textContent).toBe('Not saved yet: everyone can still ask. Pick at least one person.')
    all('#help-askers input')[1].click()
    await settle()
    expect(posted().at(-1)![1]).toMatchObject({ askers: ['b'] })
  })

  it('does not show a change made offline as saved', async () => {
    await signIn(creator)
    await show()
    server.fail = { 'v1/savers': 'offline', 'v1/whoami': 'offline' }
    const box = all('#savers input')[1] as HTMLInputElement
    box.click()
    await fire('savers-form', 'submit')
    expect($('savers-saved').className).toBe('result bad')
    expect($('savers-saved').textContent).toContain('Not saved: ')
  })

  it('shows nothing to change until the settings are read, and says why they could not be', async () => {
    await signIn(creator)
    server.fail['v1/repos'] = 500
    await show()
    expect($('settings-panels').hidden).toBe(true)
    expect($('settings-loading').hidden).toBe(true)
    expect($('settings-error').textContent).toBe('no')
    // Nothing is said about the team's repositories either.
    expect($('repo-note').textContent).toBe('')
  })

  it('names the token savers the app has', async () => {
    const { SAVERS } = await import('../savers')
    for (const saver of SAVERS) expect(web('board.js')).toContain(`${saver.id}: '${saver.title}'`)
  })
})

describe('what a review of the pages found', () => {
  const HELP = { asked: [], toHelp: [], reported: [], apps: [], settings: { capabilities: ['figma'], askers: null, reads: false, prompts: false }, teammates: [{ id: 'a', name: 'Noa' }, { id: 'b', name: 'Omer' }, { id: 'c', name: 'Gil' }] }
  const LESSONS = [
    { id: 'a', repo: 'github.com/acme/app', text: 'Run the seed first', author: 'Dana', status: 'suggested', createdAt: now },
    { id: 'b', repo: 'github.com/acme/app', text: 'Second', author: 'Dana', status: 'suggested', createdAt: now },
    { id: 'r', repo: 'github.com/acme/app', text: 'Turned down', author: 'Dana', status: 'rejected', createdAt: now }
  ]
  const day = (n: number, hour = 12): string => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, hour).toISOString()
  }
  const request = (over: Record<string, unknown>) => ({ id: 'q1', repo: 'github.com/acme/shop', tags: ['figma'], need: 'x', hash: 'h', state: 'open', nobody: false, expiresAt: day(3), offers: [], ...over })
  const nav = (view: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)!
  const button = (within: string, label: string): HTMLButtonElement => all(`${within} button`).find((b) => b.textContent === label) as HTMLButtonElement
  const long = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) await settle()
  }
  const go = async (view: string): Promise<void> => {
    nav(view).click()
    await long()
  }
  const submit = (id = 'signin'): boolean => $(id).dispatchEvent(new Event('submit', { cancelable: true }))
  const slash = (): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { key: '/', cancelable: true, bubbles: true })
    document.activeElement!.dispatchEvent(e)
    return e
  }
  const signIn = async (who: Record<string, unknown> = {}, more: Record<string, unknown> = {}, hash = ''): Promise<void> => {
    server.more = {
      'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' },
      'v1/whoami': { role: 'admin', owner: true, name: 'Dana', features: ['help'], reviewBy: 'admin', ...who },
      'v1/learnings': LESSONS,
      'v1/learnings/decide': { ok: true },
      'v1/members': [{ id: '1', name: 'Dana', role: 'member', revoked: false }],
      'v1/members/invite': { token: 'inv_new', expiresAt: now },
      'v1/help': structuredClone(HELP),
      'v1/session': { ok: true },
      ...more
    }
    await open(hash)
    type('code', 'inv_abc')
    submit()
    await long()
  }
  /** Holds every request until let go, one at a time. */
  const hold = (match: RegExp): { waiting: (() => void)[] } => {
    const was = globalThis.fetch
    const held = { waiting: [] as (() => void)[] }
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (match.test(path)) await new Promise<void>((r) => held.waiting.push(r))
      return was(path, init)
    })
    return held
  }

  it('spends a one-time code once, however often Sign in is pressed', async () => {
    await signIn()
    press('#out')
    const held = hold(/v1\/web\/session/)
    const before = sent.length
    type('code', 'inv_abc')
    submit()
    submit()
    await settle()
    expect(button('#signin', 'Signing in…')).toBeDefined()
    held.waiting.forEach((go) => go())
    await long()
    expect(sent.slice(before).filter((c) => c.path === 'v1/web/session')).toHaveLength(1)
    expect($('app').hidden).toBe(false)
    expect(document.activeElement).toBe($('title'))
  })

  it('leaves "/" to whoever is typing, and to views with no search', async () => {
    await signIn()
    await go('lessons')
    document.querySelector('textarea')!.focus()
    expect(slash().defaultPrevented).toBe(false)
    ;(document.activeElement as HTMLElement).blur()
    expect(slash().defaultPrevented).toBe(true)
    ;(document.activeElement as HTMLElement).blur()
    await go('help')
    expect(slash().defaultPrevented).toBe(false)
  })

  it('leaves a lesson being edited alone when the board changes', async () => {
    await signIn()
    await go('lessons')
    const text = document.querySelector('textarea')!
    text.focus()
    server.board = { ...structuredClone(BOARD), days: 31 }
    await tick()
    expect(document.querySelector('textarea')).toBe(text)
    expect(document.activeElement).toBe(text)
  })

  it('keeps the keyboard and the caret in one lesson while another is approved', async () => {
    await signIn()
    await go('lessons')
    const held = hold(/decide/)
    button('[data-id="a"]', 'Approve').click()
    const text = document.querySelector<HTMLTextAreaElement>('[data-id="b"] textarea')!
    text.focus()
    text.setSelectionRange(2, 3)
    server.more['v1/learnings'] = LESSONS.slice(1)
    held.waiting[0]()
    await long()
    const after = document.querySelector<HTMLTextAreaElement>('[data-id="b"] textarea')!
    expect(after).not.toBe(text)
    expect(document.activeElement).toBe(after)
    expect([after.selectionStart, after.selectionEnd]).toEqual([2, 3])
  })

  it('goes to the next lesson after one is approved, and never to another button', async () => {
    await signIn()
    await go('lessons')
    const approve = button('[data-id="a"]', 'Approve')
    approve.focus()
    approve.click()
    server.more['v1/learnings'] = LESSONS.slice(1)
    await long()
    expect((document.activeElement as HTMLElement).dataset.id).toBe('b')
  })

  it('does not add a skill the server would refuse, and says so beside the form', async () => {
    await signIn()
    await go('account')
    type('help-add', 'Figma Plugins!, aws')
    press('#help-add-button')
    await long()
    expect(sent.at(-1)!.path).toBe('v1/help')
    expect(sent.filter((c) => c.path === 'v1/help/settings').map((c) => c.body!.capabilities)).toEqual([['figma', 'aws']])
    expect($<HTMLInputElement>('help-add').value).toBe('figma-plugins!')
    expect($('help-saved').textContent).toContain('Not added: figma-plugins!')
  })

  it('goes back to what is saved when a change is refused', async () => {
    await signIn()
    await go('account')
    server.fail['v1/help/settings'] = 400
    $<HTMLInputElement>('help-reads').click()
    await long()
    expect($<HTMLInputElement>('help-reads').checked).toBe(false)
    expect($('help-saved').textContent).toBe('Not saved: no')
    expect($('live').textContent).toBe('Live')
  })

  it('saves every one of several quick ticks', async () => {
    await signIn()
    await go('account')
    const held = hold(/help\/settings/)
    $<HTMLInputElement>('help-some').click()
    const boxes = all('#help-askers input')
    boxes[0].click()
    boxes[1].click()
    await settle()
    // The first save answers while more are being ticked.
    held.waiting.shift()!()
    await long()
    all('#help-askers input')[2].click()
    await settle()
    for (let i = 0; i < 4; i++) {
      held.waiting.splice(0).forEach((go) => go())
      await long()
    }
    expect(sent.filter((c) => c.path === 'v1/help/settings').at(-1)!.body!.askers).toEqual(['a', 'b', 'c'])
    expect(all('#help-askers input')).toEqual(boxes)
    expect($('help-saved').textContent).toBe('Saved')
  })

  it('says why an action was refused in its own row, still after a refresh, with the board live', async () => {
    await signIn()
    await go('lessons')
    server.fail['v1/learnings/decide'] = 409
    button('[data-id="b"]', 'Approve').click()
    await long()
    await tick()
    expect(document.querySelector('[data-id="b"] [role="alert"]')!.textContent).toBe('no')
    expect($('live').textContent).toBe('Live')
    await go('board')
    expect(all('.said')).toEqual([])
  })

  it('brings a new code into view, with the keyboard on it', async () => {
    await signIn()
    await go('people')
    button('#members', 'New code').click()
    await long()
    expect(document.activeElement).toBe($('code-box'))
  })

  it('invites one person however often the button is pressed', async () => {
    await signIn()
    await go('people')
    const held = hold(/v1\/members$/)
    type('invitee', 'Gil')
    submit('invite')
    submit('invite')
    await settle()
    expect(held.waiting).toHaveLength(1)
  })

  it('says Copied only when something was copied', async () => {
    await signIn()
    new Function(web('connect.js'))()
    await go('connect')
    const copy = document.querySelector<HTMLButtonElement>('[data-copy="cli"]')!
    copy.click()
    await settle()
    expect(copy.textContent).toMatch(/^Press /)
    expect(getSelection()!.toString()).toContain('claude mcp add')
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { platform: 'MacIntel', clipboard: { writeText } })
    copy.click()
    await settle()
    expect(copy.textContent).toBe('Copied')
    expect(writeText).toHaveBeenCalledWith($('cli').textContent)
  })

  it('offers somebody who only reads just the way out of a request', async () => {
    const toHelp = [request({ id: 'o', from: 'Noa' }), request({ id: 'c', from: 'Noa', state: 'chosen' }), request({ id: 'd', from: 'Noa', state: 'drafted', report: 'done', reportHash: 'x' })]
    const asked = [request({ id: 'w', state: 'waiting' }), request({ id: 'p', offers: [{ member_id: 'a', name: 'Noa', state: 'offered' }] })]
    await signIn({ role: 'member', readOnly: true }, { 'v1/help': { ...HELP, toHelp, asked } })
    await go('help')
    expect(new Set(all('#help-mine button').map((b) => b.textContent))).toEqual(new Set(['Not for me', 'Decline', 'Discard report', 'Cancel request']))
    expect(nav('help').dataset.count).toBe('0')
    expect($('help-mine').textContent).not.toContain('Approving')
    expect(all('#help-mine h2').map((h) => h.firstChild!.textContent)).toEqual(['In progress'])
  })

  it('sets the direction of what people wrote from the text itself', async () => {
    await signIn({}, { 'v1/help': { ...HELP, toHelp: [request({ from: 'Noa', need: 'בקשה' })] } })
    await go('lessons')
    expect(document.querySelector('#lessons textarea')!.getAttribute('dir')).toBe('auto')
    await go('help')
    expect(document.querySelector('#help-mine pre')!.getAttribute('dir')).toBe('auto')
    expect(document.querySelector('#help-mine bdi')!.textContent).toBe('Noa')
  })

  const SERVER = { teams: [{ slug: 'mobile', name: 'Mobile', closed: false, path: 't/mobile' }], defaults: {}, maximums: {}, most: {} }

  it('names the team it is on after switching to another failed', async () => {
    await signIn({}, { 'v1/server': SERVER })
    server.fail['/v1/server/teams/enter'] = 500
    $<HTMLSelectElement>('team-switch').value = 'mobile'
    $('team-switch').dispatchEvent(new Event('change'))
    await long()
    expect($<HTMLSelectElement>('team-switch').value).toBe('')
    expect(all('.said').map((e) => e.textContent)).toEqual(['no'])
  })

  it('redraws all teams only on a change, and keeps the keyboard there', async () => {
    const team = (days: number) => ({ slug: 'mobile', name: 'Mobile', days, tickets: [ticket({ ticket: 'MOB-1', column: 'waiting' })] })
    await signIn({}, { 'v1/server': SERVER, 'v1/server/overview': { teams: [team(1)] } })
    await go('teams')
    const tile = document.querySelector<HTMLElement>('#team-cards button')!
    tile.focus()
    await tick()
    await long()
    expect(document.querySelector('#team-cards button')).toBe(tile)
    server.more['v1/server/overview'] = { teams: [team(2)] }
    await tick()
    await long()
    expect(document.querySelector('#team-cards button')).not.toBe(tile)
    expect((document.activeElement as HTMLElement).dataset.id).toBe('team:mobile')
  })

  it('says a damaged code is not complete', async () => {
    await open('')
    for (const code of ['adk1_%%%', `adk1_${btoa('{}')}`]) {
      type('code', code)
      submit()
      await long()
      expect($('signin-error').textContent).toBe('That code is not complete. Copy all of it and try again.')
    }
    expect(document.activeElement).toBe($('code'))
  })

  it('takes a link opened in a tab that is already here, and never leaves its code in the address', async () => {
    await open('')
    history.replaceState(null, '', '/board#code=adl_two')
    window.dispatchEvent(new Event('hashchange'))
    await long()
    expect(asked[0]).toBe('v1/board/session Bearer adl_two')
    expect([location.hash, $('app').hidden]).toEqual(['', false])
    await signIn()
    history.replaceState(null, '', '/board#code=adl_three')
    window.dispatchEvent(new Event('hashchange'))
    await long()
    expect(asked.some((a) => a.includes('adl_three'))).toBe(false)
    expect(location.hash).toBe('')
  })

  it('clears the person too with Clear filters', async () => {
    await open()
    press('#people-filter button')
    type('search', 'nothing like it')
    press('#empty button')
    expect(cards()).toHaveLength(4)
  })

  it('leaves nothing of one person for the next to sign in', async () => {
    await signIn()
    await go('lessons')
    await go('people')
    await go('board')
    type('search', 'ENG-1')
    press('#mine')
    press('[data-layout="list"]')
    press('#out')
    for (const id of ['lessons', 'members', 'list', 'columns', 'repos', 'totals', 'team', 'who']) expect($(id).textContent, id).toBe('')
    type('code', 'inv_abc')
    submit()
    await long()
    expect(cards()).toHaveLength(4)
    expect($<HTMLInputElement>('search').value).toBe('')
  })

  it('does not come back after Sign out when an answer was still on its way', async () => {
    await signIn()
    const held = hold(/v1\/board/)
    timers.at(-1)!()
    await settle()
    press('#out')
    held.waiting[0]()
    await long()
    expect($('app').hidden).toBe(true)
    expect($('signin-error').hidden).toBe(true)
  })

  it('keeps "ago" true on a board where nothing changes, and moves in only new cards', async () => {
    await open()
    expect(card('ENG-1').querySelector('time')!.textContent).toBe('just now')
    pause(5 * 60_000)
    await tick()
    expect(card('ENG-1').querySelector('time')!.textContent).toBe('5m ago')
    server.board = { ...structuredClone(BOARD), tickets: [...BOARD.tickets, ticket({ ticket: 'ENG-9' })] }
    await tick()
    expect(all('.card.fresh').map((c) => c.dataset.ticket)).toEqual(['ENG-9'])
  })

  it('makes each view a step for the Back button, with its own title, opened at the top', async () => {
    await signIn()
    const steps = history.length
    document.querySelector('.content')!.scrollTop = 300
    await go('help')
    expect([location.hash, history.length, document.querySelector('.content')!.scrollTop]).toEqual(['#help', steps + 1, 0])
    expect(document.title).toBe('Help · AgentDeck team console')
    expect(nav('help').getAttribute('aria-current')).toBe('page')
    history.replaceState(null, '', '/board')
    window.dispatchEvent(new Event('hashchange'))
    await long()
    expect($('view-board').hidden).toBe(false)
    expect(document.title).toBe('Board · AgentDeck team console')
  })

  it('shows an agent that waits beside one that works, on the card and in the ticket', async () => {
    server.board = { ...structuredClone(BOARD), tickets: [ticket({ holder: { user: 'Dana', mine: true }, sessions: [{ user: 'Dana', agent: 'claude', status: 'running' }, { user: 'Noa', agent: 'codex', status: 'waiting', reason: 'question' }] })] }
    await open()
    expect(card('ENG-1').textContent).toContain('needs a person')
    expect($('tiles').textContent).toContain('and 1 more in other columns')
    card('ENG-1').click()
    await settle()
    expect($('sheet-facts').textContent).toContain('codex · waiting for an answer')
  })

  it('finds a person’s pull requests after their session ended', async () => {
    server.board = { ...structuredClone(BOARD), tickets: [ticket({ column: 'review', people: ['Noa'], pr: { number: 7, state: 'open', checks: 'pass' } }), ticket({ ticket: 'ENG-2', people: ['Gil'] })] }
    await open()
    press('#people-filter [aria-label="Noa"]')
    expect(cards()).toEqual(['ENG-1'])
    expect(card('ENG-1').textContent).toContain('Noa')
  })

  it('names people in a menu once there are too many for initials', async () => {
    server.board = { ...structuredClone(BOARD), tickets: Array.from({ length: 9 }, (_, i) => ticket({ ticket: `ENG-${i}`, sessions: [{ user: `Extra Person ${i}`, agent: 'claude', status: 'running' }] })) }
    await open()
    const menu = $<HTMLSelectElement>('people-menu')
    expect([menu.hidden, menu.options.length, all('#people-filter button').length]).toEqual([false, 10, 0])
    menu.value = 'Extra Person 3'
    menu.dispatchEvent(new Event('change'))
    expect(cards()).toEqual(['ENG-3'])
  })

  it('says where each of your requests stands', async () => {
    const o = (name: string, state: string) => ({ member_id: name, name, state })
    const asked = [
      request({ id: '1', state: 'closed', offers: [o('Noa', 'sent')] }),
      request({ id: '2', offers: [o('Noa', 'chosen')] }),
      request({ id: '3', offers: [o('Noa', 'approved'), o('Omer', 'chosen')] }),
      request({ id: '4', nobody: true, offers: [o('Noa', 'declined')] }),
      request({ id: '5', state: 'closed' })
    ]
    await signIn({}, { 'v1/help': { ...HELP, asked } })
    await go('help')
    const status = (id: string): string => document.querySelector(`#help-mine [data-id="${id}"] summary .chip`)!.textContent!
    expect(['1', '2', '3', '4', '5'].map(status)).toEqual(['Answered', 'Waiting for their approval', 'Working', 'Nobody can help', 'Cancelled'])
    expect(document.querySelector('#help-mine section')!.textContent).toMatch(/^Needs you1.*Nobody can help/)
    expect(nav('help').dataset.count).toBe('1')
  })

  it('counts days to an end by the calendar', async () => {
    const at = (id: string, expiresAt: string) => request({ id, from: 'Noa', expiresAt })
    // Noon, whenever the test runs.
    later = Date.parse(day(0)) - Date.now()
    await signIn({}, { 'v1/help': { ...HELP, toHelp: [at('1', day(1, 1)), at('2', day(0, 23)), at('3', day(4, 1))] } })
    await go('help')
    expect(all('.ticket-head time').map((t) => t.textContent)).toEqual(['Expires tomorrow', 'Expires today', 'Expires in 4 days'])
  })

  it('reads on to the newest events of a long history', async () => {
    await open()
    const page = (user: string, next: number) => ({ events: [{ type: 'ticket.claimed', user, at: now }], next })
    const was = globalThis.fetch
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (!path.startsWith('v1/events')) return was(path, init)
      const after = Number(/after=(\d+)/.exec(path)?.[1] ?? 0)
      return { ok: true, status: 200, json: async () => (after === 0 ? page('Oldest', 1000) : after === 1000 ? page('Newest', 1500) : { events: [], next: after }) }
    })
    card('ENG-1').click()
    await long()
    expect(all('#events strong').map((e) => e.textContent)).toEqual(['Newest', 'Oldest'])
  })

  it('can approve a rejected lesson after all', async () => {
    await signIn()
    await go('lessons')
    press('[data-kind="rejected"]')
    button('#lessons', 'Approve after all').click()
    await long()
    expect(sent.find((c) => c.path === 'v1/learnings/decide')!.body).toEqual({ id: 'r', action: 'approve', read: LESSONS.find((l) => l.id === 'r')!.text, readDetails: {}, seenStatus: 'rejected' })
  })

  it('says that a lesson you changed waits for somebody else', async () => {
    await signIn({ secondPerson: true })
    await go('lessons')
    server.more['v1/learnings/decide'] = { ok: true, waiting: true }
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(document.querySelector('[data-id="b"] [role="status"]')!.textContent).toBe('Your change is saved. Somebody else has to approve it.')
    expect($('announce').textContent).not.toContain('done')
  })

  it('shows a lesson as it is now when it changed before the approval', async () => {
    await signIn()
    await go('lessons')
    server.fail['v1/learnings/decide'] = 409
    server.more['v1/learnings'] = LESSONS.map((l) => (l.id === 'b' ? { ...l, text: 'Other words' } : l))
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(document.querySelector<HTMLTextAreaElement>('[data-id="b"] textarea')!.value).toBe('Other words')
    expect(document.querySelector('[data-id="b"] [role="alert"]')!.textContent).toBe('no')
  })

  it('shows what somebody else wrote beside your edit, before a second Approve can replace it', async () => {
    await signIn()
    await go('lessons')
    const box = () => document.querySelector<HTMLTextAreaElement>('[data-id="b"] textarea')!
    box().value = 'My words'
    box().dispatchEvent(new Event('input'))
    expect(document.querySelector('[data-id="b"] .now-says')).toBeNull()
    server.fail['v1/learnings/decide'] = 409
    server.more['v1/learnings'] = LESSONS.map((l) => (l.id === 'b' ? { ...l, text: 'Their <b>words</b>' } : l))
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(document.querySelector('[data-id="b"] .now-says')!.textContent).toBe('Their <b>words</b>')
    expect(box().value).toBe('My words')
    // Typing on does not put it away.
    box().value = 'My words, and theirs'
    box().dispatchEvent(new Event('input'))
    server.more['v1/learnings'] = LESSONS.map((l) => (l.id === 'b' ? { ...l, text: 'Third words' } : l))
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(document.querySelector('[data-id="b"] .now-says')!.textContent).toBe('Third words')
    server.fail = {}
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(sent.filter((c) => c.path === 'v1/learnings/decide').map((c) => [c.body!.read, c.body!.text])).toEqual([['Second', 'My words'], ['Their <b>words</b>', 'My words, and theirs'], ['Third words', 'My words, and theirs']])
  })

  it('shows a lesson’s details, and what somebody else made of them while you edited its text', async () => {
    const had = { title: 'Exports', topics: ['billing', 'csv'] }
    const as = (more: object) => LESSONS.map((l) => (l.id === 'b' ? { ...l, ...more } : l))
    await signIn({}, { 'v1/learnings': as(had) })
    await go('lessons')
    const card = () => document.querySelector('[data-id="b"]')!
    expect(card().textContent).toContain('Title: Exports · Only for work on: billing, csv')
    const box = () => card().querySelector('textarea')!
    box().value = 'My words'
    box().dispatchEvent(new Event('input'))
    server.fail['v1/learnings/decide'] = 409
    server.more['v1/learnings'] = as({ title: '<b>Theirs</b>' })
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(card().textContent).toContain('Its details changed since you opened it.')
    expect([...card().querySelectorAll('.now-says')].map((e) => e.textContent)).toEqual(['Title: <b>Theirs</b>'])
    expect(box().value).toBe('My words')
    server.more['v1/learnings'] = LESSONS
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(card().querySelector('.now-says')!.textContent).toBe('Nothing')
    server.fail = {}
    button('[data-id="b"]', 'Approve').click()
    await long()
    expect(sent.filter((c) => c.path === 'v1/learnings/decide').map((c) => c.body!.readDetails)).toEqual([had, { title: '<b>Theirs</b>' }, {}])
  })

  it('has every team in the menu as soon as it is added, closed or opened again', async () => {
    const first = { teams: [] as object[], defaults: {}, maximums: {}, most: {} }
    const options = () => [...$<HTMLSelectElement>('team-switch').options].map((o) => o.value)
    await signIn({}, { 'v1/server': first, 'v1/repos': { rules: [] }, 'v1/savers': { savers: [] }, 'v1/settings/limits': { limits: {}, maximums: {}, historyDays: null, hostHistoryDays: null, minHistoryDays: 30 }, 'v1/server/teams': { ok: true }, 'v1/server/teams/close': { ok: true } })
    await go('server')
    expect($('team-switch').hidden).toBe(true)
    const add = async (...teams: object[]) => {
      server.more['v1/server'] = { ...first, teams }
      $<HTMLInputElement>('team-name').value = 'x'
      $<HTMLInputElement>('team-slug').value = 'xx'
      submit('add-team')
      await long()
    }
    const mobile = { slug: 'mobile', name: 'Mobile', closed: false, path: 't/mobile' }
    const web = { slug: 'web', name: 'Web', closed: false, path: 't/web' }
    await add(mobile)
    expect($('team-switch').hidden).toBe(false)
    expect(options()).toEqual(['', 'mobile'])
    await add(mobile, web)
    expect(options()).toEqual(['', 'mobile', 'web'])
    // What a further team's console offers.
    expect(JSON.parse(sessionStorage.getItem('teams')!).map((t: { slug: string }) => t.slug)).toEqual(['', 'mobile', 'web'])
    await add(mobile, { ...web, closed: true })
    expect(options()).toEqual(['', 'mobile'])
  })

  it('names the team on screen in its menu, also one the menu did not have yet', async () => {
    sessionStorage.setItem('teams', JSON.stringify([{ slug: '', name: 'First' }, { slug: 'mobile', name: 'Mobile' }]))
    sessionStorage.setItem('web:board', 'at_1')
    sessionStorage.setItem('web:refresh', 'rt_1')
    server.more = { 'v1/whoami': { role: 'admin', owner: true, name: 'Dana', features: [] }, 'v1/learnings': [] }
    history.replaceState(null, '', '/t/web/board')
    new Function(web('board.js'))()
    await long()
    const menu = $<HTMLSelectElement>('team-switch')
    expect([menu.value, menu.selectedOptions[0].textContent]).toEqual(['web', 'Acme'])
  })

  it('shows where the keyboard is on every kind of button', () => {
    const style = document.createElement('style')
    style.textContent = web('board.css')
    document.head.append(style)
    $('app').hidden = false
    $('people-filter').innerHTML = '<div class="faces"><button aria-pressed="false">D</button></div>'
    $('repos').innerHTML = '<button class="repo" aria-pressed="false">app</button>'
    // jsdom has no :focus-visible of its own for a script's focus, so the rule is read as written: nothing may take it off.
    const rules = [...style.sheet!.cssRules].filter((r): r is CSSStyleRule => 'selectorText' in r)
    const ring = rules.find((r) => r.selectorText === ':focus-visible')!
    expect(ring.style.outline).toMatch(/2px solid/)
    for (const b of all('.nav .repo, #mine, #repos .repo, .tabs button, .faces button')) {
      const against = rules.filter((r) => r !== ring && b.matches(r.selectorText.replaceAll(':focus-visible', '')) && (r.style.outline || r.style.outlineStyle || r.style.outlineWidth))
      expect(against.map((r) => r.selectorText)).toEqual([])
    }
    style.remove()
  })

  it('has a main landmark on the sign-in page, and names only what has a role', () => {
    expect($('signin').closest('main')).not.toBeNull()
    expect(web('board.css')).toContain('main:has(> .signin[hidden]) { display: none; }')
    expect(all('div[aria-label]:not([role]), span[aria-label]:not([role])').map((e) => e.id)).toEqual([])
  })

  it('ends a sign-in whose hour ran out when it signs out, in every team', async () => {
    await signIn()
    sessionStorage.setItem('beta:board', 'at_beta')
    sessionStorage.setItem('beta:refresh', 'rt_beta')
    const was = fetch as unknown as (path: string, init: object) => Promise<unknown>
    const ended: string[] = []
    vi.stubGlobal('fetch', async (path: string, init: { method?: string; headers: { authorization?: string }; body?: string }) => {
      if (path.endsWith('v1/session/refresh')) return { ok: true, status: 200, json: async () => ({ token: `new_${JSON.parse(init.body!).refreshToken}` }) }
      if (!path.endsWith('v1/session')) return was(path, init)
      if (!init.headers.authorization!.startsWith('Bearer new_')) return { ok: false, status: 401, json: async () => ({}) }
      ended.push(`${path} ${init.headers.authorization}`)
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    $('out').click()
    await long()
    expect(ended).toEqual(['v1/session Bearer new_rt_1', expect.stringMatching(/t\/beta\/v1\/session Bearer new_rt_beta$/)])
  })

  it('ends a sign-in that was being renewed at the moment of signing out', async () => {
    await signIn()
    const was = fetch as unknown as (path: string, init: object) => Promise<unknown>
    let renew = () => {}
    const ended: string[] = []
    vi.stubGlobal('fetch', async (path: string, init: { method?: string; headers: { authorization?: string } }) => {
      if (path === 'v1/board') return { ok: false, status: 401, json: async () => ({}) }
      if (path === 'v1/session/refresh') return new Promise((done) => (renew = () => done({ ok: true, status: 200, json: async () => ({ token: 'at_late', refreshToken: 'rt_late' }) })))
      if (path === 'v1/session') ended.push(init.headers.authorization!)
      return was(path, init)
    })
    await tick()
    $('out').click()
    renew()
    await long()
    expect(ended).toContain('Bearer at_late')
    expect(sessionStorage.getItem('board')).toBeNull()
  })

  it('stops waiting for a second press after a while', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await signIn()
    await go('people')
    const remove = button('#members', 'Remove')
    remove.click()
    await settle()
    expect(remove.textContent).toBe('Remove: sure?')
    vi.advanceTimersByTime(8000)
    expect(remove.textContent).toBe('Remove')
    vi.useRealTimers()
  })

  it('sends the owner to the first team’s page for a passkey', async () => {
    vi.stubGlobal('passkeys', { here: () => true })
    sessionStorage.setItem('mobile:board', 'at_1')
    sessionStorage.setItem('mobile:refresh', 'rt_1')
    server.more = { 'v1/whoami': { role: 'admin', owner: true, features: ['help'] }, 'v1/learnings': [], 'v1/help': HELP, 'v1/web/passkeys': [] }
    history.replaceState(null, '', '/t/mobile/board#account')
    new Function(web('board.js'))()
    await long()
    expect($('add-passkey').hidden).toBe(true)
    expect($('passkeys-note').textContent).toContain('first team’s page')
  })

  const HASH = 'ab12cd34'.repeat(8)

  it('keeps the app’s question when allowing it failed, and says when it is allowed', async () => {
    await signIn({}, {}, `#approve=${HASH}&name=Laptop`)
    server.fail['v1/help/app'] = 500
    press('#app-yes')
    await long()
    expect($('app-ask').hidden).toBe(false)
    expect(all('.said').map((e) => e.textContent)).toEqual(['no'])
    delete server.fail['v1/help/app']
    press('#app-yes')
    await long()
    expect([$('app-ask').hidden, $('app-done').textContent]).toEqual([true, 'Allowed. Go back to AgentDeck.'])
  })

  it('does not ask somebody who only reads about the app', async () => {
    await signIn({ readOnly: true }, {}, `#approve=${HASH}&name=Laptop`)
    expect($('app-ask').hidden).toBe(true)
    expect(all('.said')[0].textContent).toContain('can only read')
  })

  it('names a limit as the page does when the server refuses it', async () => {
    const LIMITS = { limits: { lessonsPerMinute: 30, lessonsPerDay: 1000, suggestionsWaiting: 200 }, maximums: {}, historyDays: null, hostHistoryDays: null, minHistoryDays: 30 }
    await signIn({}, { 'v1/repos': { rules: [] }, 'v1/savers': { savers: [] }, 'v1/settings/limits': LIMITS })
    await go('settings')
    const was = globalThis.fetch
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => (init.method === 'POST' ? { ok: false, status: 400, json: async () => ({ error: 'the standard historyDays cannot be above the maximum' }) } : was(path, init)))
    submit('limits')
    await long()
    expect($('limits-saved').textContent).toBe('Not saved: the standard “Days of activity history” cannot be above the maximum')
  })

  it('shows who only reads and whose code ran out', async () => {
    await signIn({}, { 'v1/members': [{ id: '1', name: 'Rita', role: 'member', revoked: false, readOnly: true }, { id: '2', name: 'Pat', role: 'member', revoked: false, neverJoined: true, inviteExpires: day(-2) }] })
    await go('people')
    expect(all('.member small').map((e) => e.textContent)).toEqual(['member · read-only', 'invited, not joined yet · code ran out'])
  })

  it('has a real button in each row of the list, and filters by repository from a menu', async () => {
    await open()
    press('[data-layout="list"]')
    const row = document.querySelector<HTMLButtonElement>('#list button[data-ticket="ENG-3"]')!
    row.click()
    await settle()
    expect($('sheet-title').textContent).toBe('ENG-3')
    const menu = $<HTMLSelectElement>('repo-menu')
    menu.value = 'github.com/acme/site'
    menu.dispatchEvent(new Event('change'))
    expect(all('#list tbody tr')).toHaveLength(1)
  })

  it('shows the board before anything else has answered', async () => {
    const held = hold(/learnings|help|server/)
    await signIn()
    expect(held.waiting.length).toBeGreaterThan(0)
    expect(cards()).toHaveLength(4)
  })

  it('tells people that a code works once, names each Copy button, and sets the theme before the page is drawn', () => {
    for (const page of ['board.html', 'connect.html']) {
      expect(web(page)).toContain('A code works once')
      expect(web(page).split('</head>')[0]).toContain('<script src="theme.js">')
      expect(web(page).match(/data-copy="[\w-]+"(?! aria-label="Copy the )/g)).toBeNull()
    }
  })
})

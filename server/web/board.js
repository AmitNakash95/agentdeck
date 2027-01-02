// The team console: board, lessons, people. Everything from the server is written as text, never as markup.
'use strict'

// Icons from AgentDeck's own set (src/renderer/src/Icon.tsx): one line style, in the text's colour.
const ICONS = {
  board: 'M5 3.75h4a1.25 1.25 0 0 1 1.25 1.25v14A1.25 1.25 0 0 1 9 20.25H5A1.25 1.25 0 0 1 3.75 19V5A1.25 1.25 0 0 1 5 3.75Z M15 3.75h4A1.25 1.25 0 0 1 20.25 5v7A1.25 1.25 0 0 1 19 13.25h-4A1.25 1.25 0 0 1 13.75 12V5A1.25 1.25 0 0 1 15 3.75Z',
  bolt: 'M13 2.75 5.25 13.5H11l-1 7.75 7.75-10.75H12Z',
  clock: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Z M12 7.5V12l3 2',
  pr: 'M7 4a2.25 2.25 0 1 1 0 4.5A2.25 2.25 0 0 1 7 4Z M7 15.5A2.25 2.25 0 1 1 7 20a2.25 2.25 0 0 1 0-4.5Z M17 15.5a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5Z M7 8.5v7 M17 15.5V10a3 3 0 0 0-3-3h-2.5 M14 4.5 11.5 7 14 9.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6.5 6.5l11 11 M17.5 6.5l-11 11',
  unassigned: 'M10 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z M3.5 19.5c0-3.4 2.8-5.75 6.5-5.75 1.5 0 2.8.4 3.9 1.05 M15.75 15.25l5 5 M20.75 15.25l-5 5',
  person: 'M12 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z M5 19.75c0-3.5 3.1-6 7-6s7 2.5 7 6',
  ticket: 'M4.5 5.5h15A1.5 1.5 0 0 1 21 7v2.75a2.25 2.25 0 0 0 0 4.5V17a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17v-2.75a2.25 2.25 0 0 0 0-4.5V7a1.5 1.5 0 0 1 1.5-1.5Z M14.5 5.5v13',
  play: 'M8 5.75v12.5a.75.75 0 0 0 1.15.63l9.6-6.25a.75.75 0 0 0 0-1.26l-9.6-6.25A.75.75 0 0 0 8 5.75Z',
  stop: 'M7.5 6h9A1.5 1.5 0 0 1 18 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 16.5v-9A1.5 1.5 0 0 1 7.5 6Z',
  tokens: 'M12 3c4.1 0 7.5 1.1 7.5 2.5S16.1 8 12 8 4.5 6.9 4.5 5.5 7.9 3 12 3Z M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13 M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5',
  popout: 'M14 4h6v6 M20 4l-8 8 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  leave: 'M9.5 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3.5 M15 16.5l4.5-4.5L15 7.5 M19.5 12H9.5',
  appearance: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Z',
  settings: 'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z M10.3 3.6a1.75 1.75 0 0 1 3.4 0l.2.8a1.75 1.75 0 0 0 2.6 1.1l.7-.45a1.75 1.75 0 0 1 2.4 2.4l-.45.7a1.75 1.75 0 0 0 1.1 2.6l.8.2a1.75 1.75 0 0 1 0 3.4l-.8.2a1.75 1.75 0 0 0-1.1 2.6l.45.7a1.75 1.75 0 0 1-2.4 2.4l-.7-.45a1.75 1.75 0 0 0-2.6 1.1l-.2.8a1.75 1.75 0 0 1-3.4 0l-.2-.8a1.75 1.75 0 0 0-2.6-1.1l-.7.45a1.75 1.75 0 0 1-2.4-2.4l.45-.7a1.75 1.75 0 0 0-1.1-2.6l-.8-.2a1.75 1.75 0 0 1 0-3.4l.8-.2a1.75 1.75 0 0 0 1.1-2.6l-.45-.7a1.75 1.75 0 0 1 2.4-2.4l.7.45a1.75 1.75 0 0 0 2.6-1.1Z',
  lesson: 'M12 3.5a6 6 0 0 1 3.5 10.9c-.6.45-1 1.1-1 1.85v.25h-5v-.25c0-.75-.4-1.4-1-1.85A6 6 0 0 1 12 3.5Z M10 19.5h4',
  helping: 'M13.5 10.75 10 7.4a2.3 2.3 0 0 1 3.5-3 2.3 2.3 0 0 1 3.5 3Z M2.75 12.5v8.75 M2.75 14.5l2.5-1c1.2-.5 2.4-.4 3.5.3l1.5.9h3a1.6 1.6 0 0 1 0 3.2H9.5 M13.25 17.9l5.4-2.6a1.7 1.7 0 0 1 1.7 2.9l-5.1 3.2c-.9.5-1.9.6-2.9.4l-9.6-2.3',
  people: 'M9 5a3.25 3.25 0 1 1 0 6.5A3.25 3.25 0 0 1 9 5Z M2.75 19c0-3.2 2.7-5.25 6.25-5.25s6.25 2.05 6.25 5.25 M16 5.25a3.25 3.25 0 0 1 0 6 M17.5 14c2.3.5 3.75 2.3 3.75 5',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'
}
const COLUMNS = [
  { id: 'waiting', name: 'Needs a person', icon: 'clock', tone: 'amber', hint: 'agents waiting', none: 'No agent is waiting.' },
  { id: 'working', name: 'Working', icon: 'bolt', tone: 'green', hint: 'tickets in progress', none: 'Nothing in progress.' },
  { id: 'review', name: 'In review', icon: 'pr', tone: 'blue', hint: 'open pull requests', none: 'Nothing to review.' },
  { id: 'merged', name: 'Merged', icon: 'check', tone: 'violet', hint: 'in the last 30 days', none: 'Nothing merged yet.' },
  { id: 'idle', name: 'No one on it', icon: 'unassigned', tone: 'gray', none: '' }
]

const $ = (id) => document.getElementById(id)
const el = (tag, className, ...children) => {
  const e = document.createElement(tag)
  if (className) e.className = className
  e.append(...children.filter((c) => c !== undefined && c !== null && c !== false))
  return e
}
function icon(name, size = 15) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, v)
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', ICONS[name])
  svg.append(path)
  if (name === 'appearance') {
    const half = document.createElementNS(ns, 'path')
    half.setAttribute('d', 'M12 3.5v17a8.5 8.5 0 0 0 0-17Z')
    half.setAttribute('fill', 'currentColor')
    svg.append(half)
  }
  return svg
}

const SIGNED_OUT = 'Signed out. Sign in again, or open the board from AgentDeck.'
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`
}
/** How long ago, kept true by `freshTimes`. */
function timeAgo(iso, className = '') {
  const t = el('time', className, ago(iso))
  t.dateTime = iso
  return t
}
function freshTimes() {
  for (const t of document.querySelectorAll('time[datetime]')) t.textContent = ago(t.dateTime)
}
/** Text a person wrote, in whichever direction its language runs. */
function written(tag, className, text) {
  const e = el(tag, className, text)
  e.dir = 'auto'
  return e
}
const nameOf = (name) => el('bdi', '', name)
const repoName = (repo) => repo.split('/').filter(Boolean).slice(-2).join('/')
/** The short name on the page, the whole one on hover. */
function repoLine(repo, ...before) {
  const line = el('span', 'card-repo', ...before, repoName(repo))
  line.title = repo
  return line
}
/** A GitHub issue's number is enough on a card that names its repository underneath. */
const shortId = (t) => (t.ticket.startsWith(`${repoName(t.repo)}#`) ? t.ticket.slice(repoName(t.repo).length) : t.ticket)
const avatarClass = (name) => `avatar c${[...name].reduce((n, c) => n + c.codePointAt(0), 0) % 6}`
const initials = (name) => name.split(/\s+/).map((w) => [...w][0]).slice(0, 2).join('').toUpperCase()

// Every team's console is on the same origin, so what is kept is kept under the team's own path.
const ROOT = location.pathname.replace(/(t\/[^/]+\/)?(board|review)$/, '')
const SLUG = /\/t\/([^/]+)\/(board|review)$/.exec(location.pathname)?.[1] ?? ''
const key = (name) => (SLUG ? `${SLUG}:${name}` : name)
let token = sessionStorage.getItem(key('board'))
// Held by a sign-in with a code: it may review lessons and manage people, and renews itself. A link from the app only reads.
let refreshToken = sessionStorage.getItem(key('refresh'))
let renewing
let me = null
let kind = sessionStorage.getItem(key('kind')) || 'selfhosted'
let lessons = null
let lessonKind = 'suggested'
/** What somebody typed into a lesson and has not sent, with the lesson's text and details as they were when they began. */
const edits = new Map()
let members = null
let timer
let data
let drawn = ''
let repo = ''
let mine = false
let face = ''
let layout = 'board'
let teams = null
let view = 'board'
let opened = 0
let seenBoard = null
// Goes up at each sign-out, so an answer still on its way cannot bring the last person's page back.
let epoch = 0

const failure = (r, answer) => Object.assign(new Error(answer.error || `The server answered ${r.status}`), { status: r.status })

// Addresses are relative, so a server published under a path still works.
async function send(path, method, bearer, body) {
  // The board is sent again only when it changed: kept in this page's memory alone, never in the browser's cache.
  const kept = path === 'v1/board' && method === 'GET'
  const r = await fetch(path, { method, headers: { ...(bearer && { authorization: `Bearer ${bearer}` }), ...(body && { 'content-type': 'application/json' }), ...(kept && seenBoard && { 'if-none-match': seenBoard.tag }) }, ...(body && { body: JSON.stringify(body) }), cache: 'no-store' }).catch(() => {
    throw new Error('Cannot reach the server. Check your connection.')
  })
  if (kept && seenBoard && r.status === 304) return seenBoard.answer
  const answer = await r.json().catch(() => ({}))
  if (!r.ok) throw failure(r, answer)
  const tag = kept && r.headers?.get('etag')
  if (kept) seenBoard = tag ? { tag, answer } : null
  return answer
}

function keep(pair) {
  token = pair.token
  refreshToken = pair.refreshToken ?? null
  sessionStorage.setItem(key('board'), token)
  if (refreshToken) sessionStorage.setItem(key('refresh'), refreshToken)
  else sessionStorage.removeItem(key('refresh'))
}

async function api(path, method = 'GET', body) {
  const at = epoch
  const used = token
  const current = (answer) => {
    if (at !== epoch) throw new Error('Signed out.')
    return answer
  }
  try {
    return current(await send(path, method, token, body))
  } catch (e) {
    if (e.status !== 401 || at !== epoch || (!refreshToken && !hostSignsIn())) throw e
    // Another call renewed it while this one was on its way.
    if (token !== used) return current(await send(path, method, token, body))
    // The hour-long token ran out: renew once, however many calls found out together. When the whole sign-in has
    // ended, a browser the host knows gets a new one.
    renewing ??= (refreshToken ? send('v1/session/refresh', 'POST', null, { refreshToken }) : Promise.reject(e))
      .catch((over) => {
        if (!hostSignsIn()) throw over
        return send('v1/web/session', 'POST')
      })
      .then((pair) => {
        // Signed out while this was on its way: what it opened ends too.
        if (at !== epoch) void send('v1/session', 'DELETE', pair.token).catch(() => {})
        keep(current(pair))
      })
      .finally(() => (renewing = null))
    await renewing
    return current(await send(path, method, token, body))
  }
}

/** Ends a sign-in on the server, also one whose hour-long token ran out: it is renewed once, to be ended. `at`: the team's address. */
async function endSignIn(bearer, refreshToken, at = '') {
  try {
    await send(`${at}v1/session`, 'DELETE', bearer)
  } catch (e) {
    if (e.status !== 401 || !refreshToken) return
    await send(`${at}v1/session/refresh`, 'POST', null, { refreshToken })
      .then((pair) => send(`${at}v1/session`, 'DELETE', pair.token))
      .catch(() => {})
  }
}

/** A token, or an invite code (which carries one). */
function tokenFrom(typed) {
  const code = typed.trim().replace(/^agentdeck:\/\/join\/?\??(code=)?/i, '')
  if (!code.startsWith('adk1_')) return code
  try {
    const { t } = JSON.parse(atob(code.slice(5).replace(/-/g, '+').replace(/_/g, '/')))
    if (typeof t === 'string' && t) return t
  } catch {
    // Said below.
  }
  throw new Error('That code is not complete. Copy all of it and try again.')
}

/** The one-time code from the app's link: a read-only board. */
async function signInFromLink(code) {
  keep({ token: (await send('v1/board/session', 'POST', code)).token })
}

/** What was typed: an invite or admin code opens the console; any other token the server knows, the board. */
async function signIn(given) {
  try {
    const pair = await send('v1/web/session', 'POST', null, { code: given })
    kind = pair.kind
    sessionStorage.setItem(key('kind'), kind)
    keep(pair)
  } catch (e) {
    // Where the host decides who is in the team, this server has no v1/web/session: a token still opens the board.
    if ((e.status !== 401 && e.status !== 404) || given.startsWith('inv_')) throw e
    await signInFromLink(given)
  }
}

// What a sign-out empties: nothing of one person stays in the page for the next.
const LISTS = ['tiles', 'people-filter', 'people-menu', 'columns', 'list', 'empty', 'repos', 'repo-menu', 'totals', 'lessons', 'members', 'code-box', 'help-new', 'help-mine', 'help-status', 'help-chips', 'help-askers', 'help-reported', 'help-saved', 'notify-token', 'notify-state', 'apps', 'app-code', 'app-name', 'passkeys', 'passkey-added', 'team-cards', 'all-columns', 'team-switch', 'teams', 'repo-rules', 'savers', 'sheet-title', 'sheet-repo', 'sheet-facts', 'events', 'team', 'who', 'avatar', 'crumb', 'subtitle', 'announce']

function showSignIn(message) {
  clearInterval(timer)
  epoch++
  clearSaid()
  // An app asking to approve keeps its place: sign in first, then answer it. A used code never stays in the address.
  const forApp = location.hash.startsWith('#approve=')
  $('signin-app').hidden = !forApp
  if (location.hash && !forApp) history.replaceState(null, '', location.pathname)
  if (data) asked = forApp ? location.hash.slice(1) : ''
  token = refreshToken = null
  data = me = lessons = members = settings = help = teams = seenBoard = null
  drawn = helpDrawn = overviewDrawn = ''
  view = layout = 'board'
  helpLost = false
  lessonKind = 'suggested'
  lessonsChoice = ''
  repo = face = ''
  mine = false
  appAsking = undefined
  capabilities = []
  filled = {}
  serverFilled = {}
  for (const kept of [edits, rows, unfolded, seen]) kept.clear()
  for (const id of LISTS) $(id).replaceChildren()
  for (const id of ['repo-menu', 'people-menu', 'team-switch']) delete $(id).dataset.drawn
  for (const id of ['search', 'invitee', 'help-add', 'repo-pattern', 'team-name', 'team-slug']) $(id).value = ''
  for (const id of ['limits', 'server-settings']) $(id).reset()
  for (const note of document.querySelectorAll('.unsaved')) note.remove()
  for (const id of ['code-box', 'notify-new', 'app-ask', 'app-done']) $(id).hidden = true
  sessionStorage.removeItem(key('board'))
  sessionStorage.removeItem(key('refresh'))
  if ($('sheet').open) $('sheet').close()
  // Which of these the next person has is theirs to find out.
  for (const name of ['lessons', 'help', 'people', 'settings', 'account', 'teams', 'server']) document.querySelector(`[data-view="${name}"]`).hidden = true
  $('server-title').hidden = $('team-switch').hidden = true
  $('app').hidden = true
  $('signin').hidden = false
  $('signin-error').textContent = message || ''
  $('signin-error').hidden = !message
  badge(0)
  ;($('code').hidden ? $('signin').querySelector('[type="submit"]') : $('code')).focus()
}

/** The board cannot be read: said at the top until it can. What an action was refused for is `refuse`. */
function fail(message) {
  $('error').textContent = message || ''
  $('error').hidden = !message
  $('live').className = message ? 'live off' : 'live'
  $('live').lastElementChild.textContent = message ? 'Not updating' : 'Live'
}

/** Why an action was refused, or what it left to do: beside what it was about, until the next action. */
let said
function clearSaid() {
  said?.line.remove()
  said = undefined
}
function refuse(control, message) {
  // Read now: the list may be drawn again, and the control with it.
  sayBeside(message, control?.closest('[data-id]')?.dataset.id, control)
}
/** `control`: what was pressed, when it was refused. Without one it is news, not a problem. */
function sayBeside(message, id, control) {
  if (!data) return
  clearSaid()
  const line = el('p', control === undefined ? 'said' : 'error said', message)
  line.setAttribute('role', control === undefined ? 'status' : 'alert')
  said = { line, control, id }
  placeSaid()
  line.scrollIntoView?.({ block: 'nearest' })
}
function placeSaid() {
  if (!said || said.line.isConnected) return
  const { line, control, id } = said
  const row = id && document.querySelector(`#app [data-id="${CSS.escape(id)}"]`)
  const near = control?.isConnected && control.closest('.row, .save, .copy, form, .panel')
  if (row) row.append(line)
  else if (near) near.after(line)
  else $('error').after(line)
}

/** For people who hear the page rather than see it. */
function announce(text) {
  $('announce').textContent = $('announce').textContent === text ? `${text}\u00a0` : text
}

const CONTROLS = 'button, summary, input, select, textarea, a[href]'
function focusOn(e) {
  if (!e.matches(CONTROLS)) e.tabIndex = -1
  e.focus()
}

/**
 * Draws a list again without taking the keyboard away: it goes back to the same control in the same row, else to that
 * row, else to the row now in its place. Never to a different button, which a second press would set off.
 */
function redraw(box, drawAgain) {
  const had = box.contains(document.activeElement) ? document.activeElement : null
  const row = had?.closest('[data-id]')
  const all = () => [...box.querySelectorAll('[data-id]')]
  const label = (e) => e.dataset.label ?? e.textContent
  const place = row && all().indexOf(row)
  const alike = (r) => [...r.querySelectorAll(had.tagName)].filter((e) => had.tagName !== 'BUTTON' || label(e) === label(had))
  const nth = row && alike(row).indexOf(had)
  const caret = typeof had?.selectionStart === 'number' && [had.selectionStart, had.selectionEnd, had.scrollTop]
  drawAgain()
  placeSaid()
  if (!had || had.isConnected) return
  const now = all()
  const same = row && now.find((r) => r.dataset.id === row.dataset.id)
  if (!same) return focusOn((row && now[Math.min(place, now.length - 1)]) || $('title'))
  let next = had === row ? same : (alike(same)[nth] ?? same.querySelector('summary') ?? same)
  if (next.closest('details:not([open])')) next = same.querySelector('summary')
  focusOn(next)
  if (caret && next.setSelectionRange) {
    next.setSelectionRange(caret[0], caret[1])
    next.scrollTop = caret[2]
  }
}

/** Fills a menu, unless it already says the same: an open one would close. */
function fillMenu(select, options, value) {
  const text = JSON.stringify(options)
  if (select.dataset.drawn !== text) {
    select.dataset.drawn = text
    select.replaceChildren(
      ...options.map(([v, name]) => {
        const option = el('option', '', name)
        option.value = v
        return option
      })
    )
  }
  select.value = value
}

/** Why a session waits, when its agent said. */
const WAITS = { approval: 'waiting for approval', question: 'waiting for an answer', error: 'stopped on an error', access: 'missing access', checks: 'blocked by failing checks', dependency: 'waiting for other work' }

function person(name, detail, status) {
  const a = el('span', avatarClass(name), initials(name))
  a.setAttribute('aria-hidden', 'true')
  return el('span', `person ${status || ''}`, a, el('span', '', nameOf(name), el('small', '', detail)))
}

function chip(tone, iconName, text) {
  return el('span', `chip ${tone}`, iconName && icon(iconName, 12), text)
}

function prChip(pr) {
  const [tone, checks] = { pass: ['green', 'checks pass'], fail: ['amber', 'checks failing'], pending: ['amber', 'checks running'], none: ['blue', ''] }[pr.checks]
  const merged = pr.state === 'merged'
  const state = merged ? 'merged' : pr.state === 'open' ? '' : pr.state
  const c = chip(merged ? 'violet' : pr.state === 'closed' || pr.state === 'draft' ? 'gray' : tone, 'pr', [`#${pr.number}`, state, merged ? '' : checks].filter(Boolean).join(' · '))
  if (!merged && pr.checks === 'fail') c.style.setProperty('--tone', 'var(--t-red)')
  return c
}

const working = (s) => s.status === 'running'
/** Who is on a ticket and what each agent is doing. */
const peopleLines = (t) => t.sessions.map((s) => person(s.user, `${s.agent}${s.model ? ` · ${s.model}` : ''} · ${working(s) ? 'working' : (WAITS[s.reason] ?? 'waiting')}`, s.status))
/** An agent that waits while a colleague's works: the ticket is in another column, so it says so itself. */
const alsoWaits = (t) => (t.column === 'working' || t.column === 'review') && t.sessions.some((s) => !working(s))
const waitsChip = (t) => alsoWaits(t) && chip('amber', 'clock', 'needs a person')

/** Cards already shown: only a new one moves in. */
const seen = new Set()
function arrives(card, id) {
  if (!seen.has(id)) card.classList.add('fresh')
  seen.add(id)
  return card
}

function card(t) {
  const people = peopleLines(t)
  if (!people.length && t.holder) people.push(person(t.holder.user, t.holder.mine ? 'yours' : 'on it', ''))
  if (!people.length && t.people?.length) people.push(el('span', 'card-repo', ...joined(t.people)))
  const chips = [waitsChip(t), t.pr && prChip(t.pr), t.myTokens && chip('gray', 'tokens', `${short(t.myTokens)} yours`)].filter(Boolean)
  const b = el('button', 'card', el('span', 'card-head', el('strong', '', shortId(t)), timeAgo(t.lastAt)), repoLine(t.repo), ...people, chips.length ? el('span', 'chips', ...chips) : null)
  b.type = 'button'
  b.dataset.ticket = b.dataset.id = t.ticket
  b.addEventListener('click', () => openSheet(t))
  return arrives(b, t.ticket)
}

const EVENT = {
  'session.started': ['play', 'green', 'started a session'],
  'session.status': ['bolt', 'green', ''],
  'session.ended': ['stop', 'gray', 'ended a session'],
  'ticket.claimed': ['ticket', 'blue', 'took the ticket'],
  'ticket.released': ['unassigned', 'gray', 'released the ticket'],
  'pr.updated': ['pr', 'violet', 'pull request']
}

function eventRow(e) {
  let [name, tone, text] = EVENT[e.type] || ['ticket', 'gray', e.type]
  if (e.type === 'session.status') [name, tone, text] = e.status === 'running' ? ['bolt', 'green', 'is working'] : ['clock', 'amber', e.reason in WAITS ? `${e.reason === 'error' ? '' : 'is '}${WAITS[e.reason]}` : 'is waiting for a person']
  if (e.type === 'pr.updated' && e.pr) text = `pull request #${Number(e.pr.number)} is ${e.pr.state}${e.pr.checks === 'none' ? '' : `, checks ${e.pr.checks}`}`
  const time = el('small', '', when(e.at))
  return el('li', '', el('span', `mark ${tone}`, icon(name, 14)), el('span', '', el('span', '', el('strong', '', nameOf(e.user)), ` ${text}`), time))
}

/** The newest thousand events of a ticket, newest first. The server gives them oldest first, a page at a time. */
async function pastOf(ticket) {
  let events = []
  for (let after = 0, page = 0; page < 50; page++) {
    const got = await api(`v1/events?limit=1000&ticket=${encodeURIComponent(ticket)}${after ? `&after=${after}` : ''}`)
    events = [...events, ...got.events].slice(-1000)
    if (!got.next || got.next === after) break
    after = got.next
  }
  return events.reverse()
}

async function openSheet(t) {
  // Another ticket may be opened before this one's history arrives.
  const mineToFill = ++opened
  $('sheet-title').textContent = t.ticket
  $('sheet-repo').textContent = t.repo
  const column = COLUMNS.find((c) => c.id === t.column)
  const facts = [el('span', 'chips', chip(column.tone, column.icon, column.name), t.pr && prChip(t.pr))]
  if (t.holder) facts.push(person(t.holder.user, t.holder.mine ? 'You hold this ticket' : 'Holds this ticket', ''))
  facts.push(...peopleLines(t))
  if (!t.sessions.length && t.people?.length) facts.push(el('p', 'muted', 'Worked on it: ', ...joined(t.people)))
  if (t.pr && /^github\.com\/[\w.-]+\/[\w.-]+$/.test(t.repo)) {
    const a = el('a', '', icon('popout'), `Open pull request #${Number(t.pr.number)} on GitHub`)
    a.href = `https://${t.repo}/pull/${Number(t.pr.number)}`
    a.rel = 'noreferrer'
    a.target = '_blank'
    facts.push(a)
  }
  $('sheet-facts').replaceChildren(...facts)
  $('events').replaceChildren(el('li', 'skeleton'))
  $('sheet').showModal()
  try {
    const events = await pastOf(t.ticket)
    if (mineToFill !== opened) return
    // Newest first: what just happened is what you opened this for.
    $('events').replaceChildren(...(events.length ? events.map(eventRow) : [el('li', '', el('span', 'mark', icon('clock', 14)), 'Nothing recorded yet.')]))
  } catch (e) {
    if (mineToFill !== opened) return
    $('events').replaceChildren(el('li', '', el('span', 'mark amber', icon('clock', 14)), e.message))
  }
}

/** Also who worked on it before: a pull request outlives the session that made it. */
const peopleOn = (t) => [...new Set([t.holder?.user, ...t.sessions.map((s) => s.user), ...(t.people ?? [])].filter(Boolean))]

const joined = (names) => names.flatMap((name, i) => [i ? ', ' : null, nameOf(name)])
/** More people than this and their initials stop telling them apart: a menu with names instead. */
const FACES = 8

function filterBy(change) {
  change()
  draw()
  const n = view === 'lessons' ? lessonsFound : shown().length
  announce(`${n} ${view === 'lessons' ? 'lesson' : 'ticket'}${n === 1 ? '' : 's'}`)
}

/** The people with work on the board, to show one of them at a time. */
function drawFaces() {
  const names = [...new Set(data.tickets.flatMap(peopleOn))].sort()
  if (!names.includes(face)) face = ''
  const menu = names.length > FACES
  $('people-menu').hidden = !menu
  $('people-filter').hidden = menu
  if (menu) fillMenu($('people-menu'), [['', 'Everyone'], ...names.map((n) => [n, n])], face)
  redraw($('people-filter'), () =>
    $('people-filter').replaceChildren(
      ...(menu ? [] : names).map((name) => {
        const b = el('button', '', el('span', avatarClass(name), initials(name)))
        b.type = 'button'
        b.title = name
        b.dataset.id = `face:${name}`
        b.setAttribute('aria-label', name)
        b.setAttribute('aria-pressed', String(face === name))
        b.addEventListener('click', () => filterBy(() => (face = face === name ? '' : name)))
        return b
      })
    )
  )
}

function drawList(list) {
  const head = el('tr', '', ...['Ticket', 'Status', 'Who', 'Repository', 'Updated'].map((t) => el('th', '', t)))
  const rows = list.map((t) => {
    const column = COLUMNS.find((c) => c.id === t.column)
    // The whole row opens the ticket; the button in it is what the keyboard and a screen reader find.
    const open = el('button', 'open', t.ticket)
    open.type = 'button'
    open.dataset.ticket = t.ticket
    const row = el('tr', '', el('td', '', open), el('td', '', el('span', 'chips', chip(column.tone, column.icon, column.name), waitsChip(t))), el('td', '', ...joined(peopleOn(t))), el('td', 'muted', repoLine(t.repo)), el('td', 'muted', timeAgo(t.lastAt)))
    row.dataset.id = t.ticket
    row.addEventListener('click', () => openSheet(t))
    return row
  })
  return el('table', 'list', el('thead', '', head), el('tbody', '', ...rows))
}

let overviewDrawn = ''

/** Every team at once, for the server's owner. */
async function loadOverview() {
  teams = (await api('v1/server/overview')).teams
  const text = JSON.stringify(teams)
  if (text === overviewDrawn) return freshTimes()
  overviewDrawn = text
  drawOverview()
}

function drawOverview() {
  if (!teams) return
  const counted = (t, column) => t.tickets.filter((x) => x.column === column).length
  const enter = (b, id, ...to) => {
    b.type = 'button'
    b.dataset.id = id
    b.addEventListener('click', () => void enterTeam(...to).catch((e) => refuse(b, e.message)))
    return b
  }
  redraw($('team-cards'), () =>
    $('team-cards').replaceChildren(
      ...teams.map((t) => enter(el('button', 'tile team-tile', written('strong', '', t.name), el('small', '', `${counted(t, 'waiting')} ${counted(t, 'waiting') === 1 ? 'needs' : 'need'} a person · ${counted(t, 'working')} working · ${counted(t, 'review')} in review`)), `team:${t.slug}`, t.slug))
    )
  )
  redraw($('all-columns'), () =>
    $('all-columns').replaceChildren(
      ...COLUMNS.filter((c) => c.id !== 'idle').map((c) => {
        const cards = teams.flatMap((t) =>
          t.tickets
            .filter((x) => x.column === c.id)
            .map((x) => {
              const id = `${t.slug}:${x.ticket}`
              const waits = waitsChip(x)
              return arrives(enter(el('button', 'card', el('span', 'card-head', el('strong', '', x.ticket), timeAgo(x.lastAt)), repoLine(x.repo, nameOf(t.name), ' · '), el('span', 'card-repo', ...joined(peopleOn(x))), waits && el('span', 'chips', waits)), id, t.slug, x.ticket), id)
            })
        )
        return el('section', `column ${c.tone}`, el('h2', '', icon(c.icon), c.name, el('span', 'count', String(cards.length))), ...(cards.length ? cards : [el('p', '', c.none)]))
      })
    )
  )
}

/** Skills the agent reported: nothing is offered until it is approved here, once. */
function drawReported() {
  const decide = (tag, state) => () => helpDo('skill', { tag, state }).then(() => drawReported())
  const listed = help.reported ?? []
  redraw($('help-reported'), () =>
    $('help-reported').replaceChildren(
      ...(listed.length ? [el('p', 'muted', 'Your agent says it can help with')] : []),
      ...listed.map((r) => {
        const row = el(
          'div',
          'skill',
          el('span', '', r.tag, ' ', el('small', 'muted', r.state === 'offered' ? (r.live ? 'offered · a session has it now' : 'offered · when a session has it') : r.state === 'never' ? 'hidden' : 'not offered yet')),
          el('div', 'row', r.state !== 'offered' && action('Offer', 'primary', decide(r.tag, 'offered')), r.state !== 'never' && action('Hide', '', decide(r.tag, 'never')))
        )
        row.dataset.id = `skill:${r.tag}`
        return row
      })
    )
  )
  $('notify-state').textContent = help.notify ? `On until ${when(help.notify.until)}.` : 'Off.'
  $('notify-off').hidden = !help.notify
  $('notify-on').textContent = help.notify ? 'Get a new token' : 'Get a token'
  // A sign-in that only reads is offered nothing the server would refuse; what is already on can still be turned off.
  const reader = !!me?.readOnly
  $('help-settings').hidden = reader
  $('help-change').hidden = reader
  $('notify-on').hidden = reader
  $('notify-panel').hidden = reader && !help.notify
}

async function newNotifyToken() {
  const { token: made } = await api('v1/help/notify', 'POST', {})
  const server = new URL('.', location.href).href.replace(/\/$/, '')
  $('notify-token').textContent = made
  $('notify-command').textContent = `curl -fsS ${server}/notify.mjs -o agentdeck-notify.mjs && node agentdeck-notify.mjs install ${server}`
  $('notify-new').hidden = false
  await loadHelp()
  drawReported()
}

function shown() {
  const words = $('search').value.trim().toLowerCase()
  return data.tickets.filter(
    (t) =>
      (!repo || t.repo === repo) &&
      (!mine || t.holder?.mine || t.myTokens || t.sessions.some((s) => s.user === data.you)) &&
      (!face || peopleOn(t).includes(face)) &&
      (!words || `${t.ticket} ${t.repo} ${peopleOn(t).join(' ')}`.toLowerCase().includes(words))
  )
}

function empty(filtered) {
  const img = el('img')
  img.src = 'mark.svg'
  img.alt = ''
  img.width = img.height = 96
  const parts = [img, el('h2', '', filtered ? 'No tickets match' : 'No tickets yet'), el('p', '', filtered ? 'Try another search, or show everything.' : 'Work started in AgentDeck or by a connected assistant appears here.')]
  if (filtered) {
    const b = el('button', '', 'Clear filters')
    b.type = 'button'
    b.addEventListener('click', () => {
      $('search').value = ''
      filterBy(() => {
        repo = face = ''
        mine = false
      })
      $('search').focus()
    })
    parts.push(b)
  }
  return parts
}

function drawRepos() {
  const items = view === 'lessons' ? ofKind(lessonKind) : data.tickets
  const counts = new Map()
  for (const t of items) counts.set(t.repo, (counts.get(t.repo) || 0) + 1)
  const row = (value, label, n) => {
    const b = el('button', 'repo', icon(value ? 'ticket' : 'board'), el('span', '', label), el('span', 'count', String(n)))
    b.type = 'button'
    b.title = value || label
    b.dataset.repo = value
    b.dataset.id = `repo:${value}`
    b.setAttribute('aria-pressed', String(repo === value))
    b.addEventListener('click', () => filterBy(() => (repo = value)))
    return b
  }
  const listed = [['', 'All repositories', items.length], ...[...counts].sort().map(([r, n]) => [r, repoName(r), n])]
  redraw($('repos'), () => $('repos').replaceChildren(...listed.map((r) => row(...r))))
  // A narrow screen has no room for the list.
  fillMenu($('repo-menu'), listed.map(([value, label, n]) => [value, `${label} (${n})`]), repo)
}

function drawTotals() {
  const { repos, models, minTickets, minPeople } = data.totals
  $('rule').textContent = `Your own tokens show on your tickets. Totals appear only for ${minTickets} or more tickets from ${minPeople} or more people, and never per person. Sharing is each person's choice in AgentDeck.`
  const panel = (title, rows, label) => {
    const most = Math.max(...rows.map((r) => r.tokens), 1)
    return el(
      'section',
      'panel',
      el('h2', '', title),
      ...rows.map((r) => {
        const bar = el('i')
        bar.style.setProperty('--share', `${Math.max(2, Math.round((r.tokens / most) * 100))}%`)
        return el('div', 'meter', el('span', '', label(r.name)), el('b', '', short(r.tokens)), el('small', '', `${r.tickets} tickets`), bar)
      })
    )
  }
  const panels = [repos.length && panel('By repository', repos, repoName), models.length && panel('By model', models, (m) => m)].filter(Boolean)
  $('totals').replaceChildren(...(panels.length ? panels : [el('p', 'note', 'No total is large enough to show yet.')]))
}

const TITLES = { teams: 'All teams', board: 'Board', lessons: 'Lessons', help: 'Help', people: 'People', tokens: 'Tokens', settings: 'Team settings', connect: 'Connect', account: 'My account', server: 'Teams & server' }
const admin = () => me?.role === 'admin'
/** An admin whose sign-in may also save. */
const manages = () => admin() && !me.readOnly
const reviews = () => !me?.readOnly && (admin() || me?.reviewBy === 'members')

const busy = (b) => b.getAttribute('aria-disabled') === 'true'
/** Not `disabled`, which would take the keyboard off the button. */
const setBusy = (b, on) => (on ? b.setAttribute('aria-disabled', 'true') : b.removeAttribute('aria-disabled'))

/** What a button's work answers when it did nothing yet, or already said why it could not. */
const NOT_DONE = false

/** One press at a time; what went wrong is said beside the button. */
function wire(b, run, label = b.textContent) {
  b.dataset.label = label
  b.addEventListener('click', async () => {
    if (busy(b)) return
    clearSaid()
    setBusy(b, true)
    try {
      if ((await run()) !== NOT_DONE) announce(`${label}: done`)
    } catch (e) {
      // Closing the browser's own passkey window is not an error.
      if (e.name !== 'NotAllowedError') refuse(b, e.message)
    }
    setBusy(b, false)
  })
  return b
}

function action(label, className, run) {
  const b = el('button', className, label)
  b.type = 'button'
  return wire(b, run, label)
}

/** A second press this soon is the end of a double-click, not an answer. */
const TOO_SOON = 500
/** How long a button waits for its second press. */
const ARMED_FOR = 8000

/** While the lessons are on screen they are read again this often: one person's decision shows to the others. */
const LESSONS_EVERY = 60_000
let lessonsAt = 0
/** Only the latest read counts: a slower, older one must not put back what was decided meanwhile. */
let lessonsRead = 0

async function loadLessons() {
  const read = ++lessonsRead
  lessonsAt = Date.now()
  const all = []
  for (let after = ''; ; ) {
    const page = await api(`v1/learnings?all=1&review=1&after=${after}`)
    if (!page.length) break
    all.push(...page)
    after = page[page.length - 1].id
  }
  if (read !== lessonsRead) return
  // Rejected ones are kept for an admin only: their text is still stored, and can be erased.
  lessons = all.filter((l) => l.status !== 'rejected' || admin()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

const ofKind = (k) => (lessons || []).filter((l) => (l.status || 'approved') === k)

const erased = (l) => l.status === 'rejected' && /^Erased by /.test(l.text)

async function erase(lesson) {
  await api('v1/erase', 'POST', { kind: 'lesson', id: lesson.id })
  await loadLessons()
  draw()
}

/** What a lesson says besides its text, in the server's words for it. */
const DETAILS = { title: 'Title', source: 'Learned at', commit: 'Commit', checkedOn: 'Checked on', repos: 'Also for', topics: 'Only for work on' }
const detailsOf = (l) => Object.fromEntries(Object.keys(DETAILS).filter((k) => l[k] !== undefined).map((k) => [k, l[k]]))
const saidDetails = (l) => Object.entries(detailsOf(l)).map(([k, v]) => `${DETAILS[k]}: ${[v].flat().join(', ')}`).join(' · ')

async function decide(lesson, decision, text) {
  let done
  try {
    // With the text and details as they were read here, so that one changed meanwhile is not approved unseen.
    done = await api('v1/learnings/decide', 'POST', { id: lesson.id, action: decision, ...(decision === 'approve' && { read: lesson.text, readDetails: detailsOf(lesson) }), ...(text !== undefined && { text }), seenStatus: lesson.status ?? 'approved' })
  } catch (e) {
    // It may have changed: shown as it is now, beside why. What was typed stays.
    if (e.status === 409) await loadLessons().then(() => draw(), () => {})
    throw e
  }
  edits.delete(lesson.id)
  await loadLessons()
  draw()
  if (!done.waiting) return
  sayBeside('Your change is saved. Somebody else has to approve it.', lesson.id)
  return NOT_DONE
}

/** The same lessons read again: drawn only when something changed, and what was typed stays. */
async function refreshLessons() {
  const before = JSON.stringify(lessons)
  await loadLessons()
  if (view !== 'lessons' || JSON.stringify(lessons) === before) return
  drawLessons()
  $('subtitle').textContent = subtitle()
}

/** As tall as its text, so nobody approves what they have not seen. */
function fit(text) {
  text.style.height = 'auto'
  if (text.scrollHeight) text.style.height = `${text.scrollHeight + 2}px`
}

function lessonCard(l) {
  const by = repoLine(l.repo)
  by.append(' · ', nameOf(l.author))
  const box = el('article', 'panel lesson', el('div', 'card-head', by, timeAgo(l.createdAt, 'muted')))
  box.dataset.id = l.id
  if (l.status === 'suggested' && reviews()) {
    const text = written('textarea', '')
    const edit = edits.get(l.id)
    text.value = edit?.text ?? l.text
    text.rows = 3
    text.maxLength = 4000
    text.setAttribute('aria-label', 'Lesson text')
    text.addEventListener('input', () => {
      edits.set(l.id, { text: text.value, read: edits.get(l.id)?.read ?? l.text, details: edits.get(l.id)?.details ?? saidDetails(l) })
      fit(text)
    })
    // An edit stays in its box, so what somebody else wrote meanwhile is shown above it: approving replaces their words.
    if (edit && edit.read !== l.text) box.append(el('p', 'muted', 'Changed since you opened it. It now says:'), written('p', 'now-says', l.text))
    if (edit && edit.details !== saidDetails(l)) box.append(el('p', 'muted', 'Its details changed since you opened it. They now say:'), written('p', 'now-says', saidDetails(l) || 'Nothing'))
    else if (saidDetails(l)) box.append(written('p', 'muted', saidDetails(l)))
    box.append(text, el('div', 'row', action('Approve', 'primary', () => decide(l, 'approve', text.value)), action('Reject', '', () => decide(l, 'reject'))))
  } else {
    box.append(written('p', '', l.text))
    if (saidDetails(l)) box.append(written('p', 'muted', saidDetails(l)))
    const edit = edits.get(l.id)
    if (edit && reviews()) box.append(el('p', 'muted', 'Decided while you were editing. What you typed:'), written('p', 'now-says', edit.text), el('div', 'row', action('Discard my edit', '', () => (edits.delete(l.id), drawLessons()))))
    if (!l.status && manages()) box.append(el('div', 'row', confirmed('Remove', () => decide(l, 'reject'))))
    if (l.status === 'rejected' && manages() && !erased(l)) box.append(el('div', 'row', action('Approve after all', '', () => decide(l, 'approve'))))
  }
  if (manages() && !erased(l)) box.append(el('div', 'row', confirmed('Erase text', () => erase(l), 'Erase for good?')))
  return box
}

/** A button that asks once more before it does something that cannot be taken back. */
function confirmed(label, run, ask = `${label}: sure?`) {
  let armed = 0
  let later
  const calm = () => {
    clearTimeout(later)
    armed = 0
    b.textContent = label
  }
  const b = action(label, 'danger', async () => {
    if (armed && Date.now() - armed < TOO_SOON) return NOT_DONE
    if (!armed) {
      armed = Date.now()
      b.textContent = ask
      announce(ask)
      later = setTimeout(calm, ARMED_FOR)
      return NOT_DONE
    }
    try {
      return await run()
    } finally {
      calm()
    }
  })
  return b
}

/** Thousands of cards make every keystroke slow, so they are drawn this many at a time. The search reads all of them. */
const LESSON_PAGE = 100
let lessonsShown = LESSON_PAGE
/** What the cards on screen were chosen by: another choice starts again from the first page. */
let lessonsChoice = ''
let lessonsFound = 0

function drawLessons() {
  const words = $('search').value.trim().toLowerCase()
  // One somebody else decided while you were editing it stays among the waiting ones until you let your edit go.
  const kind = lessonKind === 'suggested' && reviews() ? (lessons || []).filter((l) => l.status === 'suggested' || edits.has(l.id)) : ofKind(lessonKind)
  const list = kind.filter((l) => (!repo || l.repo === repo) && (!words || `${l.text} ${l.repo} ${l.author}`.toLowerCase().includes(words)))
  for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === lessonKind))
  const none = { suggested: 'Nothing is waiting. What an assistant suggests shows up here, and reaches nobody until approved.', approved: 'No approved lessons yet.', rejected: 'Nothing was rejected or removed.' }[lessonKind]
  document.querySelector('[data-kind="rejected"]').hidden = !admin()
  const choice = JSON.stringify([lessonKind, repo, words])
  if (choice !== lessonsChoice) lessonsShown = LESSON_PAGE
  lessonsChoice = choice
  lessonsFound = list.length
  // Newer ones push older ones off the page: one being typed in, or under the keyboard, stays.
  const held = document.activeElement?.closest('#lessons [data-id]')?.dataset.id
  const page = list.filter((l, i) => i < lessonsShown || edits.has(l.id) || l.id === held)
  redraw($('lessons'), () => {
    $('lessons').replaceChildren(...(list.length ? page.map(lessonCard) : [el('p', 'note', lessons ? none : 'Loading…')]))
    if (page.length < list.length) $('lessons').append(moreLessons(page.length, list.length))
    for (const text of $('lessons').querySelectorAll('textarea')) fit(text)
  })
}

function moreLessons(drawnNow, found) {
  const b = action('Show more', '', () => {
    const had = $('lessons').querySelectorAll('.lesson').length
    lessonsShown += LESSON_PAGE
    drawLessons()
    // The keyboard goes on to the first of the new ones.
    const next = $('lessons').querySelectorAll('.lesson')[had]
    if (next) focusOn(next)
    return NOT_DONE
  })
  const row = el('div', 'row', b, el('span', 'muted', `${drawnNow} of ${found} shown`))
  row.dataset.id = 'more-lessons'
  return row
}

async function loadMembers() {
  members = await api('v1/members')
}

function showCode(name, invite) {
  const code = 'adk1_' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ u: new URL('.', location.href).href.replace(/\/$/, ''), t: invite.token, k: kind, n: data.team })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const message = `Join ${data.team} on AgentDeck: open ${new URL('connect', location.href).href} and use this code (works once, until ${when(invite.expiresAt)}):\n${code}`
  const text = el('code', '', message)
  const copy = el('button', 'primary', 'Copy message')
  copy.type = 'button'
  copy.addEventListener('click', () => void window.copyFrom(copy, text))
  $('code-box').replaceChildren(el('h2', '', 'Invite for ', nameOf(name)), el('p', 'muted', 'Send it privately. It is shown only now.'), el('div', 'copy tall', text, copy))
  $('code-box').hidden = false
  // Above the list, and so perhaps above the screen.
  focusOn($('code-box'))
  $('code-box').scrollIntoView?.({ block: 'nearest' })
}

async function change(path, body) {
  await api(path, 'POST', body)
  await loadMembers()
  draw()
}

function memberRow(m) {
  const code = m.inviteExpires && (Date.parse(m.inviteExpires) > Date.now() ? `code works until ${when(m.inviteExpires)}` : 'code ran out')
  const state = m.revoked ? 'removed' : [m.neverJoined ? 'invited, not joined yet' : m.role, m.readOnly && 'read-only', code].filter(Boolean).join(' · ')
  const row = el('div', 'member', el('span', avatarClass(m.name), initials(m.name)), el('span', 'who', nameOf(m.name), el('small', 'muted', state)))
  row.dataset.id = m.id
  if (m.revoked || me.readOnly) return row
  // The server decides who may; these only keep what it would refuse out of sight.
  if (me.owner || (m.role !== 'admin' && m.neverJoined))
    row.append(
      action('New code', '', async () => {
        showCode(m.name, await api('v1/members/invite', 'POST', { id: m.id }))
      })
    )
  if (me.owner) row.append(action(m.role === 'admin' ? 'Make member' : 'Make admin', '', () => change('v1/members/role', { id: m.id, role: m.role === 'admin' ? 'member' : 'admin' })))
  if (me.owner || m.role !== 'admin') row.append(confirmed('Remove', () => change('v1/members/revoke', { id: m.id })))
  return row
}

function drawPeople() {
  $('invite').hidden = !!me?.readOnly
  redraw($('members'), () => $('members').replaceChildren(...(members?.length ? members.map(memberRow) : [el('p', 'note', members ? 'Nobody has been invited yet.' : 'Loading…')])))
}

// The token savers are built into the app; the server keeps only their ids.
const SAVER_TITLES = { github: 'GitHub pull requests', files: 'Files and context', linear: 'Linear issues' }
const LIMIT_NAMES = ['lessonsPerMinute', 'lessonsPerDay', 'suggestionsWaiting']
const LIMIT_LABELS = { lessonsPerMinute: 'Lessons a person can add a minute', lessonsPerDay: 'Lessons a person can add a day', suggestionsWaiting: 'Suggestions waiting for review', historyDays: 'Days of activity history' }
/** The server names a limit as the code does; the page calls it something else. */
const inWords = (message) => message.replace(new RegExp(`\\b(${Object.keys(LIMIT_LABELS).join('|')})\\b`, 'g'), (name) => `“${LIMIT_LABELS[name]}”`)
let settings

/** Its own line, which the board's refresh leaves alone; it stays until the next change. `near`: what was refused. */
function refused(message = '', near = null) {
  const server = view === 'server'
  const line = $(server ? 'server-error' : 'settings-error')
  line.textContent = inWords(message)
  line.hidden = !message
  if (!message) return
  if (near) near.after(line)
  else $(server ? 'view-server' : 'view-settings').prepend(line)
  line.scrollIntoView?.({ block: 'nearest' })
}

async function loadSettings() {
  me = await api('v1/whoami')
  const [repos, savers, limits] = await Promise.all([api('v1/repos'), api('v1/savers'), api('v1/settings/limits')])
  // Only the owner of a server that can hold several teams has these; a further team's console answers 404.
  const server = me.owner
    ? await api('v1/server').catch((e) => {
        if (e.status === 404) return null
        throw e
      })
    : null
  settings = { rules: repos.rules, savers: savers.savers, limits, server }
}

/**
 * Sends one change and shows what is in force afterwards. The limits form is left as typed. Offline or refused, the page
 * goes back to what was last read and says why.
 */
async function set(path, body, near) {
  refused()
  let done = false
  try {
    await api(path, 'POST', body)
    done = true
    await loadSettings()
  } catch (e) {
    refused(e.message, near)
    await loadSettings().catch(() => {})
  }
  drawSettings()
  return done
}

const UNSAVED = 'Not saved yet. It takes effect only once you save.'

/** A warning under each setting that was changed and not saved, so a ticked box is never taken for one in force. */
function markUnsaved(form, changed) {
  for (const row of $(form).querySelectorAll('.setting')) {
    const note = row.nextElementSibling?.classList.contains('unsaved') ? row.nextElementSibling : null
    if (!changed.some((control) => row.contains(control))) note?.remove()
    else if (!note) {
      const added = el('p', 'unsaved', UNSAVED)
      added.setAttribute('role', 'status')
      row.after(added)
    }
  }
}

/** The line beside a Save button: green once saved, red with the reason when not. */
function saved(id, message = '', ok = true) {
  const line = $(id)
  line.textContent = message
  line.className = `result ${message ? (ok ? 'ok' : 'bad') : ''}`.trim()
}

/**
 * Sends what one form changed, and says how it went beside its button. Refused or offline, what was chosen stays on
 * screen to correct or try again.
 */
async function saveSettings(form, requests) {
  refused()
  saved(`${form}-saved`)
  let sent = 0
  try {
    for (const [path, body] of requests) {
      await api(path, 'POST', body)
      sent++
    }
    await loadSettings()
    // The saved form shows what is now in force, so an emptied box shows the standard value.
    for (const control of $(FORMS[form]).querySelectorAll('input, select')) delete control.dataset.filled
    if (form === 'limits') filled = {}
    if (form === 'server') serverFilled = {}
    drawSettings()
    saved(`${form}-saved`, 'Saved.')
    return true
  } catch (error) {
    await loadSettings().catch(() => {})
    drawSettings()
    saved(`${form}-saved`, `${sent ? 'Not all changes were saved' : 'Not saved'}: ${inWords(error.message)}`, false)
    return false
  }
}
const FORMS = { review: 'review', limits: 'limits', savers: 'savers-form', server: 'server-settings' }

/** `limitsToo` refills the limits form: on opening the tab and after saving it, never while something is typed in it. */
function drawSettings(limitsToo = false) {
  $('settings-loading').hidden = !!settings
  $('settings-panels').hidden = !settings
  if (!settings) return
  const { rules, savers, limits } = settings
  $('repo-note').textContent = rules.length
    ? 'The team accepts only these repositories: sessions, lessons and tickets on any other stay off the server.'
    : 'The team accepts any repository. List the ones it may hold to keep the rest off the server.'
  const ruleRows = () =>
    rules.map((r) => {
      const remove = () => set('v1/repos/remove', { pattern: r }, $('repo-rules'))
      // Removing the last one opens the team to every repository, so it asks first.
      const button = rules.length === 1 ? confirmed('Remove', remove, 'Accept any repository?') : action('Remove', '', remove)
      const row = el('div', 'member', el('span', 'who', el('span', '', r), el('small', 'muted', r.endsWith('/*') ? 'every repository of this owner' : '')), button)
      row.dataset.id = `rule:${r}`
      return row
    })
  redraw($('repo-rules'), () => $('repo-rules').replaceChildren(...ruleRows()))

  $('review-note').textContent = me.owner ? 'A lesson an AI agent writes waits as a suggestion until a person approves it.' : 'Only the team’s creator can change these.'
  showUnlessChanged($('review-by'), me.reviewBy, !limitsToo)
  showUnlessChanged($('second-person'), !!me.secondPerson, !limitsToo)
  showUnlessChanged($('personal-data'), me.personalData ?? 'warn', !limitsToo)
  $('personal-data').closest('.setting').hidden = !me.personalData
  $('review-by').disabled = $('second-person').disabled = $('personal-data').disabled = !me.owner
  $('save-review').hidden = !me.owner
  reviewChanged()

  fillLimits(!limitsToo)
  drawServer(!limitsToo)
  drawSavers(!limitsToo)
}

/** A control somebody changed and has not saved keeps what they chose; the others show what is in force. */
function showUnlessChanged(control, value, keepTyped) {
  const field = control.type === 'checkbox' ? 'checked' : 'value'
  if (!keepTyped || control.dataset.filled === undefined || String(control[field]) === control.dataset.filled) control[field] = value
  control.dataset.filled = String(value)
}

function reviewChange() {
  const change = {}
  if ($('review-by').value !== me.reviewBy) change.reviewBy = $('review-by').value
  if ($('second-person').checked !== !!me.secondPerson) change.secondPerson = $('second-person').checked
  if (me.personalData && $('personal-data').value !== me.personalData) change.personalData = $('personal-data').value
  return change
}

function reviewChanged() {
  const change = reviewChange()
  const controls = { reviewBy: $('review-by'), secondPerson: $('second-person'), personalData: $('personal-data') }
  markUnsaved('review', Object.keys(change).map((name) => controls[name]))
  $('save-review').disabled = !Object.keys(change).length
}

/** What each box was last filled with: a box that differs from it was typed in. */
let filled = {}

/** With `keepTyped`, a box somebody typed in stays, and the others follow what is in force now. */
function fillLimits(keepTyped) {
  const { limits } = settings
  const form = $('limits').elements
  const put = (name, value) => {
    if (!keepTyped || !(name in filled) || form[name].value === filled[name]) form[name].value = value
    filled[name] = String(value)
  }
  for (const name of LIMIT_NAMES) {
    put(name, limits.limits[name])
    form[name].max = limits.maximums[name]
  }
  put('historyDays', limits.historyDays ?? '')
  form.historyDays.min = limits.minHistoryDays
  form.historyDays.max = limits.hostHistoryDays ?? 36_500
  form.historyDays.placeholder = String(limits.hostHistoryDays ?? 'All')
  form.historyDays.disabled = !me.owner
  $('history-note').textContent = `${limits.hostHistoryDays ? `This server keeps at most ${limits.hostHistoryDays} days.` : 'Left at All, nothing is deleted.'} Lessons and the decision history are always kept.${me.owner ? '' : ' Only the team’s creator can change the days.'}`

  limitsChanged()
}

/** Boxes are kept between redraws, so the keyboard stays where it was. */
function drawSavers(keepTyped) {
  const on = settings.savers
  const ids = Object.keys({ ...SAVER_TITLES, ...Object.fromEntries(on.map((id) => [id, id])) })
  if (ids.join() !== [...$('savers').querySelectorAll('input')].map((i) => i.value).join()) {
    $('savers').replaceChildren(
      ...ids.map((id) => {
        const box = el('input')
        box.type = 'checkbox'
        box.value = id
        return el('label', 'setting check', box, el('span', '', SAVER_TITLES[id] ?? id))
      })
    )
  }
  for (const box of $('savers').querySelectorAll('input')) showUnlessChanged(box, on.includes(box.value), keepTyped)
  saversChanged()
}

function saversChange() {
  return [...$('savers').querySelectorAll('input')].filter((box) => box.checked !== settings.savers.includes(box.value)).map((box) => ({ id: box.value, on: box.checked }))
}

function saversChanged() {
  const changed = saversChange().map((change) => change.id)
  markUnsaved('savers-form', [...$('savers').querySelectorAll('input')].filter((box) => changed.includes(box.value)))
  $('save-savers').disabled = !changed.length
}

/** What the limits form would change: only what differs, so an untouched limit keeps following the standard one. */
let serverFilled = {}

function drawServer(keepTyped) {
  const { server } = settings
  $('teams-panel').hidden = $('server-settings').hidden = !server?.teams
  if (!server?.teams) return
  drawTeamMenu(server)
  showUnlessChanged($('help-on'), !!server.help, keepTyped)
  const teamRows = () =>
    server.teams.map((t) => {
      const close = () => set('v1/server/teams/close', { slug: t.slug, closed: !t.closed }, $('teams'))
      const open = el('a', '', 'Manage')
      open.href = `${t.path}/board`
      open.addEventListener('click', (e) => {
        e.preventDefault()
        void enterTeam(t.slug).catch((err) => refused(err.message, $('teams')))
      })
      const row = el('div', 'member', el('span', 'who', nameOf(t.name), t.closed ? el('small', 'muted', 'closed, its data is kept') : open), t.closed ? action('Reopen', '', close) : confirmed('Close', close, 'Stop this team: sure?'))
      row.dataset.id = `team:${t.slug}`
      return row
    })
  redraw($('teams'), () => $('teams').replaceChildren(...teamRows()))
  const form = $('server-settings').elements
  for (const kind of ['defaults', 'maximums']) {
    for (const name of [...LIMIT_NAMES, 'historyDays']) {
      const box = `${kind}.${name}`
      const value = String(server[kind][name] ?? '')
      if (!keepTyped || !(box in serverFilled) || form[box].value === serverFilled[box]) form[box].value = value
      serverFilled[box] = value
      form[box].max = server.most[name]
      form[box].placeholder = name === 'historyDays' ? 'All' : 'Built in'
    }
  }
  serverChanged()
}

function serverChange() {
  const form = $('server-settings').elements
  const change = {}
  for (const kind of ['defaults', 'maximums']) {
    for (const name of [...LIMIT_NAMES, 'historyDays']) {
      const typed = form[`${kind}.${name}`].value
      if (typed === String(settings.server[kind][name] ?? '')) continue
      change[kind] = { ...change[kind], [name]: typed === '' ? null : Number(typed) }
    }
  }
  if ($('help-on').checked !== !!settings.server.help) change.help = $('help-on').checked
  return change
}

/** Setting a number of days for every team deletes history, so it takes a second press. */
let sureForAll = 0

function serverChanged() {
  sureForAll = 0
  const change = serverChange()
  // Only a shorter time than before deletes anything: raising it, or emptying the box, keeps more.
  const days = ['defaults', 'maximums'].flatMap((kind) => {
    const next = change[kind]?.historyDays
    return next && next < (settings.server[kind].historyDays ?? Infinity) ? [next] : []
  })
  $('server-warning').textContent = days.length ? `Teams can lose activity older than ${Math.min(...days)} days within an hour. This cannot be undone.` : ''
  $('server-warning').hidden = !days.length
  const boxes = $('server-settings').elements
  markUnsaved('server-settings', [
    ...['defaults', 'maximums'].flatMap((kind) => Object.keys(change[kind] ?? {}).map((name) => boxes[`${kind}.${name}`])),
    ...(change.help === undefined ? [] : [$('help-on')])
  ])
  $('save-server').textContent = 'Save changes'
  $('save-server').disabled = !Object.keys(change).length
}

function limitsChange() {
  const { limits, historyDays } = settings.limits
  const form = $('limits').elements
  const change = {}
  for (const name of LIMIT_NAMES) if (form[name].value !== String(limits[name])) change[name] = form[name].value === '' ? null : Number(form[name].value)
  const days = form.historyDays.value === '' ? null : Number(form.historyDays.value)
  if (me.owner && days !== historyDays) change.historyDays = days
  return change
}

/** Saving a number that deletes history takes a second press. */
let sureToDelete = 0

function limitsChanged() {
  sureToDelete = 0
  const change = limitsChange()
  const { historyDays, hostHistoryDays, minHistoryDays, standardHistoryDays } = settings.limits
  // An emptied box falls back to the server's standard, which can be shorter than what the team keeps now.
  const days = change.historyDays === null ? standardHistoryDays : change.historyDays
  const kept = [historyDays, hostHistoryDays].filter(Boolean)
  // No warning for a number that cannot be saved.
  const deletes = !!days && Number.isInteger(days) && days >= minHistoryDays && days <= (hostHistoryDays ?? 36_500) && (!kept.length || days < Math.min(...kept))
  $('history-warning').textContent = deletes ? `Activity older than ${days} days will be deleted within an hour. This cannot be undone.` : ''
  $('history-warning').hidden = !deletes
  $('save-limits').textContent = deletes ? 'Save and delete older activity' : 'Save changes'
  markUnsaved('limits', Object.keys(change).map((name) => $('limits').elements[name]))
  $('save-limits').disabled = !Object.keys(change).length
  return deletes
}

function subtitle() {
  if (view === 'settings') return `Only for ${data.team}.`
  if (view === 'server') return 'What applies to the whole server.'
  if (view === 'account') return 'Yours in this team.'
  if (view === 'teams') return 'Work across every team on this server.'
  if (view === 'lessons') return `${ofKind('suggested').length} waiting for review · ${ofKind('approved').length} approved`
  if (view === 'people') return 'Each person gets their own one-time code.'
  if (view === 'help') return 'What your agent asked for, and what teammates ask of you.'
  if (view === 'connect') return 'Add this team to Claude. No app needed.'
  const live = data.tickets.flatMap((t) => t.sessions)
  const at = new Set(live.filter(working).map((s) => s.user))
  // Somebody with one agent at work and one waiting is counted once, as working.
  const waiting = new Set(live.map((s) => s.user).filter((user) => !at.has(user))).size
  // The server sends the latest 500; an older one does not say how many there are.
  const count = data.ticketsTotal > data.tickets.length ? `Showing ${data.tickets.length} of ${data.ticketsTotal} tickets` : `${data.tickets.length} ticket${data.tickets.length === 1 ? '' : 's'}`
  return `${count} in the last ${data.days} days · ${at.size} ${at.size === 1 ? 'person' : 'people'} working now${waiting ? `, ${waiting} waiting` : ''}`
}

// Asking the team for help. Everything others wrote is put on the page as text, never as HTML.
let help = null
let helpDrawn = ''

async function loadHelp(fill) {
  help = await api('v1/help')
  if (fill) fillHelpSettings()
  if (JSON.stringify(help) !== helpDrawn) drawHelp()
}

async function helpDo(path, body) {
  let why
  await api(`v1/help/${path}`, 'POST', body).catch((e) => (why = e))
  // Also after a refusal: what changed meanwhile has to be read again. Not empty, so the buttons that moved wait.
  helpDrawn = 'again'
  // Reading it again can fail by itself: what was asked for is done all the same, and the next refresh reads it.
  await loadHelp().catch(() => {})
  if (why) throw why
}

let capabilities = []

function drawChips() {
  $('help-chips').replaceChildren(
    ...capabilities.map((name) => {
      const chip = el('button', 'pick on', `${name} ×`)
      chip.type = 'button'
      chip.setAttribute('aria-label', `Remove ${name}`)
      chip.addEventListener('click', () => {
        capabilities = capabilities.filter((c) => c !== name)
        drawChips()
        // The keyboard goes to the next one, or to Add.
        focusOn($('help-chips').querySelector('button') ?? $('help-add-button'))
        autosave()
      })
      return chip
    })
  )
}

/** What the server takes as a skill's name (`TAG` and `cleanTags` in server/help.mjs). */
const SKILL = /^[a-z0-9][a-z0-9.+-]{0,39}$/
const MOST_SKILLS = 20

/** Adds what was typed. A name the server would refuse stays in the box, with the reason. */
function addCapability() {
  const names = $('help-add').value.split(',').map((c) => c.trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean)
  const bad = names.filter((n) => !SKILL.test(n))
  const good = [...new Set([...capabilities, ...names.filter((n) => SKILL.test(n))])]
  if (good.length > MOST_SKILLS) return helpSaid(`You can list up to ${MOST_SKILLS}.`, true)
  const added = good.length > capabilities.length
  capabilities = good
  $('help-add').value = bad.join(', ')
  drawChips()
  if (added) autosave()
  if (bad.length) helpSaid(`Not added: ${bad.join(', ')}. Use up to 40 letters, digits, “.”, “+” and “-”.`, true)
}

function helpStatus() {
  if (me?.readOnly) return 'Your sign-in only reads, so you cannot ask for help or offer it.'
  const s = help.settings
  const offered = [...new Set([...s.capabilities, ...(help.reported ?? []).filter((r) => r.state === 'offered').map((r) => r.tag)])]
  if (!offered.length) return 'You are not offering help to teammates.'
  const who = s.askers ? `${s.askers.length} ${s.askers.length === 1 ? 'person' : 'people'} you chose` : 'everyone in this team'
  return `You help with ${offered.join(', ')}. ${who[0].toUpperCase()}${who.slice(1)} can ask.`
}

function fillHelpSettings() {
  const s = help.settings
  capabilities = [...s.capabilities]
  drawChips()
  drawReported()
  $('help-reads').checked = s.reads
  $('help-prompts').checked = s.prompts
  $('help-some').checked = !!s.askers
  $('help-everyone').checked = !s.askers
  $('help-askers').hidden = !s.askers
  $('help-askers').replaceChildren(
    ...help.teammates.map((p) => {
      const box = el('input')
      box.type = 'checkbox'
      box.value = p.id
      box.checked = !!s.askers?.includes(p.id)
      return el('label', 'pick', box, el('span', '', nameOf(p.name)))
    })
  )
}

/** Beside the form. A problem is louder than "Saved", and scrolled to. */
function helpSaid(text, problem = false) {
  const line = $('help-saved')
  line.textContent = text
  line.className = problem ? 'warn' : 'muted'
  if (problem) line.scrollIntoView?.({ block: 'nearest' })
}

let saving = false
let changedMeanwhile = false

/** One save at a time, always of what the form says now; the form itself is refilled only when a save was refused. */
async function autosave() {
  // Nobody ticked would mean nobody can ask: said, not saved.
  if ($('help-some').checked && !$('help-askers').querySelector('input:checked'))
    return helpSaid(`Not saved yet: ${help.settings.askers ? 'the people you chose before' : 'everyone'} can still ask. Pick at least one person.`, true)
  changedMeanwhile = true
  if (saving) return
  saving = true
  const at = epoch
  helpSaid('Saving…')
  try {
    while (changedMeanwhile) {
      changedMeanwhile = false
      await helpDo('settings', {
        capabilities,
        // Everyone also means people who join later.
        askers: $('help-some').checked ? [...$('help-askers').querySelectorAll('input')].filter((b) => b.checked).map((b) => b.value) : null,
        reads: $('help-reads').checked,
        prompts: $('help-prompts').checked
      })
    }
    drawReported()
    if ($('help-saved').textContent === 'Saving…') helpSaid('Saved')
  } catch (e) {
    if (at !== epoch) return
    // Shown as they are on the server, so nothing looks saved that is not.
    fillHelpSettings()
    helpSaid(`Not saved: ${e.message}`, true)
  } finally {
    saving = changedMeanwhile = false
  }
}

/** Rows the person opened or closed, so a refresh does not undo it. */
const rows = new Map()

/** By the calendar: ten hours from now can be tomorrow. */
function expiry(iso) {
  const at = new Date(iso)
  if (at <= Date.now()) return 'Expired'
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const days = Math.round((day(at) - day(new Date())) / 86_400_000)
  return days === 0 ? 'Expires today' : days === 1 ? 'Expires tomorrow' : `Expires in ${days} days`
}

/** One request as a row you can scan, opening to what exactly, where it stands, and what you can do about it. */
function helpCard({ who, name = who, says, status: [tone, status], r, text, full }, ...body) {
  const head = el('summary', 'ticket-head', el('span', avatarClass(who), initials(who)),
    el('span', 'ticket-who', el('span', '', el('strong', '', nameOf(name)), ' ', el('small', '', says)), text && written('small', 'preview', text)),
    chip(tone, '', status), el('time', '', ['Report sent', 'Answered', 'Cancelled'].includes(status) ? '' : expiry(r.expiresAt)), el('span', 'chev', '›'))
  const chips = el('span', 'chips quiet', ...r.tags.map((t) => chip('blue', '', t)), chip('gray', '', repoName(r.repo)))
  const card = el('article', `ticket ${tone}`, el('details', '', head, el('div', 'ticket-body', chips, text && words(text, full, r.id), ...body.filter(Boolean))))
  card.dataset.id = r.id
  return card
}

/** Which long texts the person opened, so a refresh does not fold them again. */
const unfolded = new Set()

/** Exactly what was written. Before an approval all of it shows; otherwise a long one folds until asked. */
function words(text, full, id) {
  const pre = written('pre', 'exact', text)
  if (full || (text.length < 140 && text.split('\n').length < 4)) return pre
  const key = `${id} ${text}`
  const more = el('button', 'more')
  more.type = 'button'
  const set = (open) => {
    unfolded[open ? 'add' : 'delete'](key)
    pre.classList.toggle('folded', !open)
    more.textContent = open ? 'Show less' : 'Show all'
  }
  set(unfolded.has(key))
  more.addEventListener('click', () => set(pre.classList.contains('folded')))
  return el('div', 'words', pre, more)
}

/** A sentence to paste to your agent, for the steps only it can take. */
function tell(text) {
  const copy = el('button', '', 'Copy')
  copy.type = 'button'
  copy.setAttribute('aria-label', 'Copy what to tell your agent')
  const code = el('code', '', text)
  copy.addEventListener('click', () => void window.copyFrom(copy, code))
  return el('div', 'tell', el('small', 'muted', 'Tell your agent:'), el('div', 'copy', code, copy))
}

const CANNOT_APPROVE = 'Your sign-in can only read, so you cannot approve this.'
const note = (text) => el('p', 'muted', text)

/** Offering yourself: only a name and how sure you are reach the asker. */
function offering(r) {
  const sure = el('select', '', ...['high', 'medium', 'low'].map((v) => {
    const option = el('option', '', `${v} confidence`)
    option.value = v
    return option
  }))
  sure.value = 'medium'
  sure.setAttribute('aria-label', 'How sure are you')
  return el('div', 'row', action('Offer to help', 'primary', () => helpDo('offer', { id: r.id, confidence: sure.value })), sure)
}

function toHelpCard(r) {
  const stop = () => helpDo('cancel', { id: r.id })
  // A written report is lost by declining, so that asks twice.
  const decline = r.state === 'drafted' ? confirmed('Discard report', stop) : action(r.state === 'open' ? 'Not for me' : 'Decline', '', stop)
  const reader = !!me?.readOnly
  const card = (says, status, text, full, ...body) => helpCard({ who: r.from, says, status, r, text, full }, ...body)
  if (r.state === 'chosen')
    return card('asks for your help', ['amber', 'Needs your approval'], r.need, true, reader ? note(CANNOT_APPROVE) : note('Approving lets your agent do this, on your account and with your tools. It sends nothing back without asking you again.'),
      el('div', 'row', !reader && action('Approve', 'primary', () => helpDo('approve', { id: r.id, what: 'task', hash: r.hash })), decline))
  if (r.state === 'drafted')
    return card('is waiting for your report', ['amber', 'Check your report'], r.need, false, el('small', 'muted', 'Your report'), words(r.report, true, r.id), note(reader ? CANNOT_APPROVE : `Approving sends this text to ${r.from}.`),
      el('div', 'row', !reader && action('Send report', 'primary', () => helpDo('approve', { id: r.id, what: 'report', hash: r.reportHash })), decline))
  const [status, next] = {
    approved: [['green', 'Approved'], !reader && tell(`Do the help I approved for ${r.from}: help_task ${r.id}, in a subagent.`)],
    sent: [['violet', 'Report sent'], null],
    offered: [['blue', 'You offered'], note(`Waiting for ${r.from} to choose.`)],
    open: [['blue', 'Open'], !reader && offering(r)]
  }[r.state] ?? [['blue', 'Open'], null]
  return card('asks the team', status, r.need, false, next, r.state !== 'sent' && el('div', 'row', decline))
}

const OFFER = { offered: ['blue', 'offered'], chosen: ['amber', 'waiting for their approval'], approved: ['green', 'working on it'], sent: ['violet', 'reported'], declined: ['gray', 'declined'], unavailable: ['gray', 'no longer available'] }

function askedCard(r) {
  const reader = !!me?.readOnly
  const answered = r.offers.some((o) => o.state === 'sent')
  const offers = r.offers.map((o) =>
    el('div', 'offer',
      el('div', 'offer-head', el('span', avatarClass(o.name), initials(o.name)), el('strong', '', nameOf(o.name)), chip(OFFER[o.state][0], '', OFFER[o.state][1]), o.confidence && el('small', 'muted', `${o.confidence} confidence`)),
      // Once answered, the page stops suggesting another helper.
      !reader && r.state === 'open' && !answered && o.state === 'offered' && action(`Ask ${o.name}`, 'primary', () => helpDo('choose', { id: r.id, member: o.member_id })),
      o.report && words(o.report, false, r.id)))
  // Once answered there is still something to cancel while another chosen helper has not reported.
  const cancel = r.state !== 'closed' && (!answered || r.offers.some((o) => o.state === 'chosen' || o.state === 'approved')) && confirmed('Cancel request', () => helpDo('cancel', { id: r.id }))
  const card = (says, status, full, ...body) => helpCard({ who: me?.name ?? 'You', name: 'You', says, status, r, text: r.need, full }, ...body)
  if (r.state === 'waiting')
    return card('Your agent wants to ask the team', ['amber', 'Needs your approval'], true, note(reader ? CANNOT_APPROVE : 'Teammates with these skills see this text once you approve it.'),
      el('div', 'row', !reader && action('Show the team', 'primary', () => helpDo('open', { id: r.id, hash: r.hash })), cancel))
  const has = (state) => r.offers.some((o) => o.state === state)
  const status = answered ? ['violet', 'Answered']
    : r.state === 'closed' ? ['gray', 'Cancelled']
    : pickable(r) ? ['amber', 'Pick a helper']
    : has('approved') ? ['green', 'Working']
    : has('chosen') ? ['blue', 'Waiting for their approval']
    : refusedByAll(r) ? ['amber', 'Nobody can help']
    : ['blue', 'Waiting for offers']
  return card('Your request', status, false, refusedByAll(r) && note('Everyone with these skills said no or is not available. Cancel this one, and ask your agent to try other skills.'), ...offers, cancel && el('div', 'row', cancel))
}

/** Offers came in and nobody is chosen yet. */
const pickable = (r) => r.state === 'open' && !!r.offers && r.offers.some((o) => o.state === 'offered') && r.offers.every((o) => o.state === 'offered' || o.state === 'declined' || o.state === 'unavailable')
const refusedByAll = (r) => r.state === 'open' && !!r.nobody && !r.offers.some((o) => o.state === 'sent')

/** The count beside Help in the menu and in the tab's title. */
const PAGE_TITLE = document.title
let waiting = 0
function badge(n) {
  document.querySelector('[data-view="help"]').dataset.count = String(n)
  waiting = n
  drawTitle()
}
/** The view's name too, so the browser's own history and tabs can tell them apart. */
function drawTitle() {
  document.title = `${waiting ? `(${waiting}) ` : ''}${data ? `${TITLES[view]} · ` : ''}${PAGE_TITLE}`
}

function drawHelp() {
  const changed = !!helpDrawn
  helpDrawn = JSON.stringify(help)
  // What waits for you comes first.
  const waits = (r) => !me?.readOnly && (r.state === 'waiting' || r.state === 'chosen' || r.state === 'drafted' || pickable(r) || (!!r.offers && refusedByAll(r)) || (!!r.from && (r.state === 'open' || r.state === 'approved')))
  const done = (r) => r.state === 'closed' || r.state === 'sent' || r.offers?.some((o) => o.state === 'sent')
  const group = (r) => (waits(r) ? 'Needs you' : done(r) ? 'Done' : 'In progress')
  const cards = [...help.asked.map((r) => [group(r), askedCard(r)]), ...help.toHelp.map((r) => [group(r), toHelpCard(r)])]
  badge(cards.filter((c) => c[0] === 'Needs you').length)
  const fresh = (help.reported ?? []).filter((r) => r.state === 'new')
  $('help-new').hidden = !fresh.length || !!me?.readOnly
  const skillRow = (r) => {
    const row = el('div', 'skill', el('span', '', 'Your agent can also help with ', el('strong', '', r.tag)), el('div', 'row', action('Offer', 'primary', () => helpDo('skill', { tag: r.tag, state: 'offered' })), action('Hide', '', () => helpDo('skill', { tag: r.tag, state: 'never' }))))
    row.dataset.id = `new:${r.tag}`
    return row
  }
  redraw($('help-new'), () => $('help-new').replaceChildren(...fresh.map(skillRow)))
  const start = el('button', 'primary', 'Choose what you help with')
  start.type = 'button'
  start.addEventListener('click', () => go('account', start))
  const sections = !cards.length ? [el('div', 'panel start', el('h2', '', 'No requests yet'), !me?.readOnly && el('p', 'muted', 'To get help, tell your agent: “Ask the team to help with…”. To give help, choose what you can do.'), !me?.readOnly && start)]
    : ['Needs you', 'In progress', 'Done'].map((name) => {
      const these = cards.filter((c) => c[0] === name).map((c) => c[1])
      for (const card of these) {
        const details = card.querySelector('details')
        // What waits for you starts open.
        details.open = rows.get(card.dataset.id) ?? name === 'Needs you'
        card.querySelector('summary').addEventListener('click', () => rows.set(card.dataset.id, !details.open))
      }
      return these.length ? el('section', '', el('h2', '', name, el('span', 'count', String(these.length))), el('div', 'panel help-rows', ...these)) : null
    }).filter(Boolean)
  if (cards.length && !me?.readOnly) sections.unshift(tell('Ask the team to help with…'))
  redraw($('help-mine'), () => $('help-mine').replaceChildren(...sections))
  $('help-status').textContent = helpStatus()
  $('apps-panel').hidden = !help.apps?.length
  redraw($('apps'), () => $('apps').replaceChildren(...(help.apps ?? []).map((a) => {
    const row = el('div', 'row passkey', el('span', '', `${a.name} · allowed ${when(a.createdAt)}`), confirmed('Remove', () => helpDo('app/remove', { id: a.id })))
    row.dataset.id = `app:${a.id}`
    return row
  })))
  // Cards that moved or changed under the pointer cannot be approved by a click already on its way.
  if (!changed) return
  const buttons = [...$('help-mine').querySelectorAll('button.primary')]
  for (const b of buttons) setBusy(b, true)
  setTimeout(() => buttons.forEach((b) => setBusy(b, false)), 1500)
}

// Passkeys: only where the server has its own members, and the browser can.
const passkeysHere = () => !!window.passkeys?.here() && !document.body.hasAttribute('data-browser-signin') && !me?.hostMembers

async function loadPasskeys() {
  $('passkeys-panel').hidden = !passkeysHere()
  if (!passkeysHere()) return
  // On a further team's page the server refuses the owner a passkey: theirs is on the first one.
  const elsewhere = !!SLUG && !!me?.owner
  $('add-passkey').hidden = elsewhere
  $('passkeys-note').textContent = elsewhere ? 'Add your passkey on the first team’s page. You can switch to this team from there.' : 'Sign in to this page with Touch ID, your phone or a security key, with no invite code.'
  const mine = await api('v1/web/passkeys')
  const keyRow = (k) => {
    const row = el('div', 'row passkey', el('span', '', `${k.name} · ${k.site} · added ${when(k.createdAt)}`), confirmed('Remove', async () => {
        await api('v1/web/passkeys/remove', 'POST', { id: k.id })
        await loadPasskeys()
      }))
    row.dataset.id = `passkey:${k.id}`
    return row
  }
  redraw($('passkeys'), () => $('passkeys').replaceChildren(...mine.map(keyRow)))
}

async function addPasskey() {
  $('passkey-added').textContent = ''
  const options = await api('v1/web/passkeys/options', 'POST', {})
  const made = await window.passkeys.create(options, `${me.name} · ${me.team}`)
  await api('v1/web/passkeys', 'POST', { ...made, name: navigator.platform || 'Passkey' })
  $('passkey-added').textContent = 'Added'
  await loadPasskeys()
}

async function signInWithPasskey() {
  const { challenge, rpId } = await send('v1/web/passkeys/challenge', 'POST', null, {})
  const pair = await send('v1/web/passkeys/signin', 'POST', null, await window.passkeys.get(challenge, rpId))
  kind = pair.kind
  sessionStorage.setItem(key('kind'), kind)
  keep(pair)
  await start()
}

// Several teams on one server. The server's owner moves between their consoles without typing the admin code again.
const ownerToken = () => sessionStorage.getItem('board')

/** The owner's token, renewed if its hour ran out while they were on another team's page. */
async function asOwner(path, body) {
  try {
    return await send(path, 'POST', ownerToken(), body)
  } catch (e) {
    const refreshToken = sessionStorage.getItem('refresh')
    if (e.status !== 401 || !refreshToken) throw e
    const pair = await send(`${ROOT}v1/session/refresh`, 'POST', null, { refreshToken })
    sessionStorage.setItem('board', pair.token)
    if (pair.refreshToken) sessionStorage.setItem('refresh', pair.refreshToken)
    return send(path, 'POST', pair.token, body)
  }
}

function endOtherTeams() {
  const slugs = ['', ...JSON.parse(sessionStorage.getItem('teams') || '[]').map((t) => t.slug).filter(Boolean)]
  for (const k of Object.keys(sessionStorage)) if (k.endsWith(':board')) slugs.push(k.slice(0, -':board'.length))
  for (const slug of new Set(slugs)) {
    if (slug === SLUG) continue
    const at = slug ? `${slug}:` : ''
    const held = sessionStorage.getItem(`${at}board`)
    if (held) void endSignIn(held, sessionStorage.getItem(`${at}refresh`), `${ROOT}${slug ? `t/${slug}/` : ''}`)
    for (const name of ['board', 'refresh', 'kind']) sessionStorage.removeItem(at + name)
    sessionStorage.setItem(`${at}signed-out`, '1')
  }
  sessionStorage.removeItem('teams')
}

async function enterTeam(slug, ticket) {
  // The name goes into the address: only what the server accepts as one.
  if (slug && !/^[a-z][a-z0-9-]{1,30}$/.test(slug)) return
  if (slug) {
    const pair = await asOwner(`${ROOT}v1/server/teams/enter`, { slug })
    sessionStorage.setItem(`${slug}:board`, pair.token)
    sessionStorage.setItem(`${slug}:refresh`, pair.refreshToken)
    sessionStorage.setItem(`${slug}:kind`, pair.kind)
  }
  const at = ticket ? `#ticket=${encodeURIComponent(ticket)}` : ''
  if (slug === SLUG) {
    await show('board')
    const t = data.tickets.find((x) => x.ticket === ticket)
    if (t) await openSheet(t)
    return
  }
  location.assign(`${ROOT}${slug ? `t/${encodeURIComponent(slug)}/` : ''}board${at}`)
}

/** The team menu, and the server's own page: only for its owner, on a server that holds several teams. */
async function loadTeams() {
  if (!SLUG && me.owner) return drawTeamMenu(await api('v1/server').catch(() => null))
  const list = SLUG && me.owner ? JSON.parse(sessionStorage.getItem('teams') || 'null') : null
  // A team made since the menu was last read: it is the one on screen, so it is in the menu.
  if (list && !list.some((t) => t.slug === SLUG)) list.push({ slug: SLUG, name: data.team || SLUG })
  fillTeamMenu(list)
}

/** The first team's menu, from what the server says now: also after a team is added, closed or opened again. */
function drawTeamMenu(server) {
  if (!server?.teams) return fillTeamMenu(null)
  const list = [{ slug: '', name: me.team ?? 'First team' }, ...server.teams.filter((t) => !t.closed).map((t) => ({ slug: t.slug, name: t.name }))]
  // Names only, so a further team's console can offer the same menu.
  sessionStorage.setItem('teams', JSON.stringify(list))
  fillTeamMenu(list)
}

function fillTeamMenu(list) {
  document.querySelector('[data-view="server"]').hidden = document.querySelector('[data-view="teams"]').hidden = $('server-title').hidden = !list
  $('team-switch').hidden = !list || list.length < 2
  fillMenu($('team-switch'), (list ?? []).map((t) => [t.slug, t.name]), SLUG)
}

/** Where this address opens: `/review` is the lessons, for who may read them. */
const home = () => (me && location.pathname.endsWith('/review') ? 'lessons' : 'board')
const addressOf = (v) => (v === home() ? location.pathname : `#${v}`)

/** Opens a view because `control` was pressed, which is where a problem is said. */
const go = (next, control) => void show(next).catch((e) => refuse(control, e.message))

async function show(next, how = 'pushState') {
  asked = ''
  clearSaid()
  if (next !== view) {
    // Each view is a step for the Back button, unless the address already says it.
    if (new URL(addressOf(next), location.href).href !== location.href) history[how](null, '', addressOf(next))
    // On a phone the page scrolls, elsewhere its panel does.
    document.querySelector('.content').scrollTop = document.documentElement.scrollTop = 0
    if (next !== 'account') $('app-ask').hidden = $('app-done').hidden = true
  }
  view = next
  repo = ''
  if ($('sheet').open) $('sheet').close()
  draw()
  if (next === 'lessons') await loadLessons()
  else if (next === 'people') await loadMembers()
  else if (next === 'help') {
    helpDrawn = ''
    return loadHelp(true)
  } else if (next === 'teams') return loadOverview()
  else if (next === 'account') {
    $('notify-new').hidden = true
    $('notify-token').textContent = ''
    $('notify-panel').hidden = !me.features?.includes('help')
    $('help-settings').hidden = !me.features?.includes('help') || !!me.readOnly
    $('help-add').value = ''
    helpSaid('')
    await loadPasskeys()
    if (me.features?.includes('help')) await loadHelp(true)
  }
  else if (next === 'settings' || next === 'server') {
    refused()
    drawSettings()
    try {
      await loadSettings()
    } catch (e) {
      $('settings-loading').hidden = true
      return refused(e.message)
    }
    // Filled here and after a save, not on each refresh, so a number being typed stays.
    drawSettings(true)
    return
  } else return
  draw()
}

/** `refreshed`: the board changed by itself, which is no reason to redraw a lesson being edited. */
function draw(refreshed = false) {
  const list = shown()
  const filtered = !!(repo || mine || face || $('search').value.trim())
  // Where the host decides who is in the team there are no invite codes, and so nothing to connect with here.
  document.querySelector('[data-view="connect"]').hidden = !!data.hostMembers
  drawRepos()
  drawTotals()
  $('mine').setAttribute('aria-pressed', String(mine))
  for (const b of document.querySelectorAll('[data-view]')) b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')
  if (!refreshed) showCurrent()
  drawTitle()
  for (const name of Object.keys(TITLES)) $(`view-${name}`).hidden = view !== name
  $('title').textContent = TITLES[view]
  $('crumb').textContent = view === 'teams' || view === 'server' ? 'Server' : `Teams / ${data.team}`
  $('subtitle').textContent = subtitle()
  // Search and the repository list belong to the board and the lessons.
  const searches = view === 'board' || view === 'lessons'
  $('search').parentElement.hidden = !searches
  $('search').placeholder = document.querySelector('label[for="search"]').textContent = view === 'lessons' ? 'Search lessons' : 'Search tickets'
  $('mine').hidden = view !== 'board'
  $('repos-title').hidden = $('repos').hidden = $('repo-menu').hidden = !searches
  if (view === 'lessons' && !refreshed) drawLessons()
  if (view === 'people' && !refreshed) drawPeople()

  const columns = COLUMNS.map((c) => ({ ...c, tickets: list.filter((t) => t.column === c.id) }))
  const others = list.filter(alsoWaits).length
  const hint = (c) => (c.id === 'waiting' && others ? `${c.hint}, and ${others} more in other columns` : c.hint)
  $('tiles').replaceChildren(...columns.slice(0, 4).map((c) => el('div', `tile ${c.tone} ${c.tickets.length ? 'some' : ''}`, el('b', '', String(c.tickets.length)), el('strong', '', c.name), el('small', '', hint(c)))))
  drawFaces()
  for (const b of document.querySelectorAll('[data-layout]')) b.setAttribute('aria-pressed', String(b.dataset.layout === layout))
  $('list').hidden = layout !== 'list' || !list.length
  // Only the layout in use is drawn.
  redraw($('list'), () => $('list').replaceChildren(...(layout === 'list' && list.length ? [drawList(list)] : [])))
  $('columns').hidden = layout !== 'board' || !list.length
  $('empty').hidden = !!list.length
  if (!list.length) $('empty').replaceChildren(...empty(filtered && !!data.tickets.length))
  // "No one on it" is shown only when it holds something.
  const drawColumn = (c) => {
    const s = el('section', `column ${c.tone}`, el('h2', '', icon(c.icon), c.name, el('span', 'count', String(c.tickets.length))), ...(c.tickets.length ? c.tickets.map(card) : [el('p', '', c.none)]))
    s.setAttribute('aria-label', c.name)
    return s
  }
  redraw($('columns'), () => $('columns').replaceChildren(...(layout === 'board' ? columns : []).filter((c) => c.id !== 'idle' || c.tickets.length).map(drawColumn)))
}

/** On a phone the menu is one row that scrolls: the current view is brought into it, and an edge with more behind it fades. */
function showCurrent() {
  const nav = document.querySelector('.nav')
  const now = nav.querySelector('[aria-current]')
  if (now && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = now.offsetLeft - (nav.clientWidth - now.offsetWidth) / 2
  fadeEdges()
}
function fadeEdges() {
  const nav = document.querySelector('.nav')
  nav.classList.toggle('more-before', nav.scrollLeft > 4)
  nav.classList.toggle('more-after', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4)
}

/** Signed in just now with the form: the keyboard starts at the title. */
let arriving = false
/** Whether the page says that the requests could not be read. */
let helpLost = false

async function load() {
  const at = epoch
  const first = !!refreshToken && !me
  // The board first, by itself: the rest can take its time.
  const [who, next] = await Promise.all([first ? api('v1/whoami') : me, api('v1/board')])
  if (at !== epoch) return
  if (first) {
    me = who
    for (const name of ['lessons', 'people']) document.querySelector(`[data-view="${name}"]`).hidden = name === 'people' && (!admin() || !!me.hostMembers)
    document.querySelector('[data-view="settings"]').hidden = !manages()
    showHelpTabs()
    view = home()
  }
  data = next
  $('signin').hidden = true
  $('app').hidden = false
  fail()
  $('team').textContent = data.team || 'Team board'
  $('who').textContent = data.you
  $('avatar').className = avatarClass(data.you)
  $('avatar').textContent = initials(data.you)
  // Redraw only when something changed, so nothing jumps under the pointer every few seconds.
  const text = JSON.stringify(next)
  if (text !== drawn || first) {
    drawn = text
    draw(!first)
  }
  freshTimes()
  if (arriving) {
    arriving = false
    focusOn($('title'))
    announce(`Signed in to ${data.team || 'the team board'}`)
  }
  await Promise.all([
    first && loadTeams().then(showCurrent),
    me && !lessons ? loadLessons().then(() => view === 'lessons' && draw()) : me && view === 'lessons' && Date.now() - lessonsAt >= LESSONS_EVERY && refreshLessons(),
    // Help's own failure must not stop the board.
    me?.features?.includes('help') && loadHelp().then(
      () => helpLost && ((helpLost = false), clearSaid()),
      (e) => {
        if (at !== epoch || view !== 'help' || helpLost) return
        helpLost = true
        refuse(null, e.message)
      }
    ),
    view === 'teams' && loadOverview()
  ])
  if (at === epoch) await goWhereAsked()
}

/** A reload, or a link from the all-teams view, lands where the address says. */
/** Help’s tabs, where it is on. My account also holds passkeys, so it stays where those work. */
function showHelpTabs() {
  const help = !!me.features?.includes('help')
  document.querySelector('[data-view="help"]').hidden = !help
  document.querySelector('[data-view="account"]').hidden = !help && !passkeysHere()
}

let asked = location.hash.startsWith('#code=') ? '' : location.hash.slice(1)
async function goWhereAsked() {
  const at = asked
  asked = ''
  if (at.startsWith('approve=')) await askAboutApp(new URLSearchParams(at))
  else if (at.startsWith('ticket=')) {
    // The address is anyone's to write: compared encoded, so a broken one simply matches nothing.
    const t = data.tickets.find((x) => encodeURIComponent(x.ticket) === at.slice(7))
    if (t) await openSheet(t)
  } else if (at && at !== view) {
    if (document.querySelector(`[data-view="${CSS.escape(at)}"]:not([hidden])`)) await show(at)
    else history.replaceState(null, '', addressOf(view))
  }
}

/** The app asks to approve. The code is the start of what it sent, to compare with what the app itself shows. */
let appAsking
async function askAboutApp(at) {
  const hash = at.get('approve')
  if (!/^[0-9a-f]{64}$/.test(hash)) return
  await show('account', 'replaceState')
  $('app-done').hidden = true
  if (me?.readOnly) return refuse(null, 'Your sign-in can only read, so the app cannot approve for you.')
  appAsking = { hash, name: (at.get('name') || 'this computer').slice(0, 60) }
  $('app-code').textContent = hash.slice(0, 16).toUpperCase().replace(/(.{4})(?!$)/g, '$1-')
  $('app-name').textContent = appAsking.name
  $('app-ask').hidden = false
}
async function answerApp(allow) {
  if (!appAsking) return NOT_DONE
  // Refused, it stays to be tried again: the app would have to ask from the start.
  if (allow) await helpDo('app', appAsking)
  appAsking = undefined
  $('app-ask').hidden = true
  $('app-done').textContent = allow ? 'Allowed. Go back to AgentDeck.' : 'Not allowed. The app cannot approve for you.'
  $('app-done').hidden = false
  focusOn($('app-done'))
}

const THEMES = ['system', 'dark', 'light']
function applyTheme(theme) {
  const system = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  document.documentElement.dataset.theme = theme === 'system' ? system : theme
  const label = `Appearance: ${theme === 'system' ? 'follows your system' : theme}`
  $('theme').title = label
  $('theme').setAttribute('aria-label', label)
}
let theme = THEMES.includes(localStorage.getItem('theme')) ? localStorage.getItem('theme') : 'system'

async function start() {
  // The app opens the board with a one-time code after #: it is never sent to a server log, and is removed at once.
  const code = new URLSearchParams(location.hash.slice(1)).get('code')
  if (code) history.replaceState(null, '', location.pathname)
  try {
    if (code) await signInFromLink(code)
    if (!token) return showSignIn()
    if (!data) {
      $('app').hidden = false
      $('signin').hidden = true
      $('tiles').replaceChildren(...[0, 1, 2, 3].map(() => el('div', 'skeleton')))
    }
  } catch (e) {
    // A used or old link does not end a sign-in that still works.
    if (!token) return showSignIn(e.status === 401 ? SIGNED_OUT : e.message)
  }
  clearInterval(timer)
  timer = setInterval(() => document.hidden || refresh(), 15_000)
  await refresh()
}

/** A server that cannot be reached keeps the session: only its refusal signs you out. */
function refresh() {
  const at = epoch
  return load().catch((e) => {
    if (at !== epoch) return
    if (e.status === 401) return showSignIn(SIGNED_OUT)
    if (!data) $('tiles').replaceChildren()
    fail(e.message)
  })
}

applyTheme(theme)
window.matchMedia?.('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme(theme))
for (const [name, glyph] of [['board', 'board'], ['lessons', 'lesson'], ['help', 'helping'], ['people', 'people'], ['tokens', 'tokens'], ['settings', 'settings'], ['connect', 'link'], ['account', 'people'], ['server', 'settings'], ['teams', 'board']]) document.querySelector(`[data-view="${name}"]`).append(icon(glyph), el('span', '', TITLES[name]))
$('passkey-signin').hidden = !passkeysHere()

/** One sign-in at a time: a code works once, so a second press would be refused and end what the first one opened. */
let signingIn = false
async function signingInWith(run) {
  if (signingIn) return
  signingIn = arriving = true
  const submit = $('signin').querySelector('[type="submit"]')
  const both = [submit, $('passkey-signin')]
  for (const b of both) setBusy(b, true)
  submit.textContent = 'Signing in…'
  $('signin-error').hidden = true
  try {
    await run()
  } catch (e) {
    showSignIn(e.name === 'NotAllowedError' ? '' : e.message)
  } finally {
    signingIn = arriving = false
    for (const b of both) setBusy(b, false)
    submit.textContent = 'Sign in'
  }
}
$('passkey-signin').addEventListener('click', () => void signingInWith(signInWithPasskey))
wire($('add-passkey'), addPasskey)
for (const b of document.querySelectorAll('[data-layout]'))
  b.addEventListener('click', () => {
    layout = b.dataset.layout
    if (data) draw()
  })
/** A button that says what will stop working first, and acts on the second press. */
function twice(id, warn, run) {
  const b = $(id)
  let armed = 0
  let later
  let label
  const calm = () => {
    clearTimeout(later)
    armed = 0
    if (b.textContent === warn) b.textContent = label
  }
  wire(b, async () => {
    if (help?.notify && !armed) {
      label = b.textContent
      armed = Date.now()
      b.textContent = warn
      announce(warn)
      later = setTimeout(calm, ARMED_FOR)
      return NOT_DONE
    }
    if (armed && Date.now() - armed < TOO_SOON) return NOT_DONE
    try {
      await run()
    } finally {
      calm()
    }
  })
}
twice('notify-on', 'The old token stops: sure?', newNotifyToken)
twice('notify-off', 'Notifications stop: sure?', async () => {
  await helpDo('notify/off', {})
  $('notify-new').hidden = true
  drawReported()
  $('notify-on').focus()
})
/** A form sends once at a time. */
function onSubmit(id, run) {
  const button = $(id).querySelector('[type="submit"]')
  let running = false
  $(id).addEventListener('submit', async (e) => {
    e.preventDefault()
    if (running) return
    running = true
    clearSaid()
    setBusy(button, true)
    try {
      await run()
    } catch (error) {
      refuse(button, error.message)
    }
    running = false
    setBusy(button, false)
  })
}
$('team-switch').addEventListener('change', () => void enterTeam($('team-switch').value).catch((e) => {
  // Still on this team's page, so the menu says so.
  $('team-switch').value = SLUG
  refuse(null, e.message)
}))
wire($('app-yes'), () => answerApp(true))
wire($('app-no'), () => answerApp(false))
$('help-change').addEventListener('click', () => go('account', $('help-change')))
$('help-add-button').addEventListener('click', addCapability)
for (const id of ['help-everyone', 'help-some', 'help-askers', 'help-reads', 'help-prompts']) $(id).addEventListener('change', () => void autosave())
$('help-add').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return
  e.preventDefault()
  addCapability()
})
for (const id of ['help-everyone', 'help-some']) $(id).addEventListener('change', () => ($('help-askers').hidden = !$('help-some').checked))
$('help-settings').addEventListener('submit', (e) => {
  e.preventDefault()
  addCapability()
})
onSubmit('add-repo', async () => {
  if (await set('v1/repos', { pattern: $('repo-pattern').value.trim() }, $('add-repo'))) $('repo-pattern').value = ''
})
onSubmit('review', () => saveSettings('review', [['v1/settings/review', reviewChange()]]))
onSubmit('savers-form', () => saveSettings('savers', saversChange().map((change) => ['v1/savers', change])))
for (const [form, changed, line] of [['review', reviewChanged, 'review-saved'], ['savers-form', saversChanged, 'savers-saved']]) {
  for (const type of ['input', 'change']) $(form).addEventListener(type, () => (saved(line), changed()))
}
onSubmit('add-team', async () => {
  if (await set('v1/server/teams', { slug: $('team-slug').value.trim(), name: $('team-name').value.trim() }, $('add-team'))) $('add-team').reset()
})
for (const type of ['input', 'change']) $('server-settings').addEventListener(type, () => (saved('server-saved'), serverChanged()))
onSubmit('server-settings', async () => {
  if (sureForAll && Date.now() - sureForAll < TOO_SOON) return
  if (!sureForAll && !$('server-warning').hidden) {
    sureForAll = Date.now()
    $('save-server').textContent = 'Delete older activity: sure?'
    return
  }
  const change = serverChange()
  if (!(await saveSettings('server', [['v1/server/settings', change]]))) return
  if (change.help === undefined) return
  // What this server offers changed: ask again, so the tabs follow without a reload.
  me = await api('v1/whoami').catch(() => me)
  showHelpTabs()
})
for (const type of ['input', 'change']) $('limits').addEventListener(type, () => (saved('limits-saved'), limitsChanged()))
onSubmit('limits', async () => {
  if (sureToDelete && Date.now() - sureToDelete < TOO_SOON) return
  if (!sureToDelete && !$('history-warning').hidden) {
    sureToDelete = Date.now()
    $('save-limits').textContent = 'Delete older activity: sure?'
    return
  }
  await saveSettings('limits', [['v1/settings/limits', limitsChange()]])
})
onSubmit('invite', async () => {
  const name = $('invitee').value.trim()
  showCode(name, await api('v1/members', 'POST', { name }))
  $('invitee').value = ''
  await loadMembers()
  draw()
})
for (const b of document.querySelectorAll('[data-kind]')) b.addEventListener('click', () => filterBy(() => ((lessonKind = b.dataset.kind), (repo = ''))))
$('mine').append(icon('person'), 'Only mine')
$('theme').append(icon('appearance', 16))
$('out').append(icon('leave', 16))
$('close').append(icon('close', 16))

$('signin').addEventListener('submit', (e) => {
  e.preventDefault()
  void signingInWith(async () => {
    if (document.body.dataset.browserSignin !== undefined) {
      sessionStorage.removeItem(key('signed-out'))
      await signInFromHost()
      if (token) await start()
      else showSignIn('Sign in to your team’s service in this browser first, then press Sign in.')
      return
    }
    try {
      await signIn(tokenFrom($('code').value))
    } catch (error) {
      throw error.status === 401 ? new Error('That code or token was not accepted.') : error
    }
    $('code').value = ''
    await start()
  })
})
$('out').addEventListener('click', () => {
  if (token) void endSignIn(token, refreshToken)
  endOtherTeams()
  // Otherwise a browser the host knows would sign straight back in.
  sessionStorage.setItem(key('signed-out'), '1')
  showSignIn()
})
$('theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
  localStorage.setItem('theme', theme)
  applyTheme(theme)
})
for (const b of document.querySelectorAll('[data-view]'))
  b.addEventListener('click', () => {
    if (!data) return
    // Those two are the server's: from another team's page they are on the first one.
    if (SLUG && (b.dataset.view === 'teams' || b.dataset.view === 'server')) return location.assign(`${ROOT}board#${b.dataset.view}`)
    go(b.dataset.view, null)
  })
$('mine').addEventListener('click', () => data && filterBy(() => (mine = !mine)))
$('people-menu').addEventListener('change', () => filterBy(() => (face = $('people-menu').value)))
$('repo-menu').addEventListener('change', () => filterBy(() => (repo = $('repo-menu').value)))
document.querySelector('.nav').addEventListener('scroll', fadeEdges)
window.addEventListener('resize', () => {
  fadeEdges()
  for (const text of $('lessons').querySelectorAll('textarea')) fit(text)
})
$('search').addEventListener('input', () => data && ((view = view === 'lessons' ? 'lessons' : 'board'), draw()))
$('close').addEventListener('click', () => $('sheet').close())
// A click beside the sheet closes it, as Escape does.
$('sheet').addEventListener('click', (e) => e.target === $('sheet') && e.offsetX < 0 && $('sheet').close())
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || !data || $('sheet').open || $('search').parentElement.hidden) return
  // Where something can be typed or chosen, it is only a character.
  if (document.activeElement?.closest('input, textarea, select, [contenteditable]')) return
  e.preventDefault()
  $('search').focus()
})
// The Back button, or a link opened in a tab that is already here.
window.addEventListener('hashchange', () => {
  const at = location.hash.slice(1)
  if (at.startsWith('code=')) {
    // The app's link only reads: somebody signed in with a code already has more.
    if (data && refreshToken) return history.replaceState(null, '', addressOf(view))
    return void start()
  }
  asked = at
  if (!data) return void ($('signin-app').hidden = !at.startsWith('approve='))
  asked ||= home()
  void goWhereAsked().catch((e) => refuse(null, e.message))
})
/** The host knows this server's browser users, and this tab has not been signed out. */
function hostSignsIn() {
  return document.body.dataset.browserSignin !== undefined && !sessionStorage.getItem(key('signed-out'))
}

/** Where the host signs browsers in itself, ask it; if it does not know this one, the sign-in form stays. */
async function signInFromHost() {
  if (token || !hostSignsIn()) return
  try {
    const pair = await send('v1/web/session', 'POST')
    kind = pair.kind
    sessionStorage.setItem(key('kind'), kind)
    keep(pair)
  } catch {
    // Not signed in there.
  }
}
// Nor where the host only decides who is in the team: what signs in there is the app's link, or a token.
if (document.body.dataset.hostMembers !== undefined) {
  document.querySelector('#signin .muted').textContent = 'Open the team board from AgentDeck, or paste a token from the service that hosts your team.'
  document.querySelector('label[for="code"]').textContent = $('code').placeholder = 'Token'
}
// There are no invite codes where the host signs people in: the form is one button.
if (document.body.dataset.browserSignin !== undefined) {
  $('code').required = false
  $('code').hidden = true
  document.querySelector('label[for="code"]').hidden = true
  document.querySelector('#signin .muted').hidden = true
}
signInFromHost().then(start)

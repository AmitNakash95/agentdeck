// The team board. Everything from the server is written as text, never as markup.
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
  appearance: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Z'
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

const SIGNED_OUT = 'Signed out. Open the board from AgentDeck again.'
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`
}
const repoName = (repo) => repo.split('/').filter(Boolean).slice(-2).join('/')
/** A GitHub issue's number is enough on a card that names its repository underneath. */
const shortId = (t) => (t.ticket.startsWith(`${repoName(t.repo)}#`) ? t.ticket.slice(repoName(t.repo).length) : t.ticket)
const avatarClass = (name) => `avatar c${[...name].reduce((n, c) => n + c.codePointAt(0), 0) % 6}`
const initials = (name) => name.split(/\s+/).map((w) => [...w][0]).slice(0, 2).join('').toUpperCase()

let token = sessionStorage.getItem('board')
let timer
let data
let drawn = ''
let repo = ''
let mine = false
let view = 'board'
let opened = 0

async function api(path, method = 'GET', bearer = token) {
  // A relative address, so a server published under a path still works.
  const r = await fetch(path, { method, headers: { authorization: `Bearer ${bearer}` }, cache: 'no-store' })
  const answer = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(answer.error || `The server answered ${r.status}`), { status: r.status })
  return answer
}

/** A token, or an invite code (which carries one). */
function tokenFrom(typed) {
  const code = typed.trim().replace(/^agentdeck:\/\/join\/?\??(code=)?/i, '')
  if (!code.startsWith('adk1_')) return code
  return JSON.parse(atob(code.slice(5).replace(/-/g, '+').replace(/_/g, '/'))).t
}

async function signIn(given) {
  token = (await api('v1/board/session', 'POST', given)).token
  sessionStorage.setItem('board', token)
}

function showSignIn(message) {
  clearInterval(timer)
  token = null
  data = null
  drawn = ''
  sessionStorage.removeItem('board')
  if ($('sheet').open) $('sheet').close()
  $('app').hidden = true
  $('signin').hidden = false
  $('signin-error').textContent = message || ''
  $('signin-error').hidden = !message
}

function fail(message) {
  $('error').textContent = message || ''
  $('error').hidden = !message
  $('live').className = message ? 'live off' : 'live'
  $('live').lastElementChild.textContent = message ? 'Not updating' : 'Live'
}

function person(name, detail, status) {
  const a = el('span', avatarClass(name), initials(name))
  a.setAttribute('aria-hidden', 'true')
  return el('span', `person ${status || ''}`, a, el('span', '', el('span', '', name), el('small', '', detail)))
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

function card(t) {
  const people = t.sessions.map((s) => person(s.user, `${s.agent} · ${s.status === 'running' ? 'working' : 'waiting'}`, s.status))
  if (!people.length && t.holder) people.push(person(t.holder.user, t.holder.mine ? 'yours' : 'on it', ''))
  const time = el('time', '', ago(t.lastAt))
  time.dateTime = t.lastAt
  const chips = [t.pr && prChip(t.pr), t.myTokens && chip('gray', 'tokens', `${short(t.myTokens)} yours`)].filter(Boolean)
  const b = el('button', 'card', el('span', 'card-head', el('strong', '', shortId(t)), time), el('span', 'card-repo', repoName(t.repo)), ...people, chips.length ? el('span', 'chips', ...chips) : null)
  b.type = 'button'
  b.dataset.ticket = t.ticket
  b.addEventListener('click', () => openSheet(t))
  return b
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
  if (e.type === 'session.status') [name, tone, text] = e.status === 'running' ? ['bolt', 'green', 'is working'] : ['clock', 'amber', 'is waiting for a person']
  if (e.type === 'pr.updated' && e.pr) text = `pull request #${Number(e.pr.number)} is ${e.pr.state}${e.pr.checks === 'none' ? '' : `, checks ${e.pr.checks}`}`
  const time = el('small', '', when(e.at))
  return el('li', '', el('span', `mark ${tone}`, icon(name, 14)), el('span', '', el('span', '', el('strong', '', e.user), ` ${text}`), time))
}

async function openSheet(t) {
  // Another ticket may be opened before this one's history arrives.
  const mineToFill = ++opened
  $('sheet-title').textContent = t.ticket
  $('sheet-repo').textContent = t.repo
  const column = COLUMNS.find((c) => c.id === t.column)
  const facts = [el('span', 'chips', chip(column.tone, column.icon, column.name), t.pr && prChip(t.pr))]
  if (t.holder) facts.push(person(t.holder.user, t.holder.mine ? 'You hold this ticket' : 'Holds this ticket', ''))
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
    const { events } = await api(`v1/events?limit=1000&ticket=${encodeURIComponent(t.ticket)}`)
    if (mineToFill !== opened) return
    // Newest first: what just happened is what you opened this for.
    $('events').replaceChildren(...(events.length ? events.reverse().map(eventRow) : [el('li', '', el('span', 'mark', icon('clock', 14)), 'Nothing recorded yet.')]))
  } catch (e) {
    if (mineToFill !== opened) return
    $('events').replaceChildren(el('li', '', el('span', 'mark amber', icon('clock', 14)), e.message))
  }
}

function shown() {
  const words = $('search').value.trim().toLowerCase()
  return data.tickets.filter(
    (t) =>
      (!repo || t.repo === repo) &&
      (!mine || t.holder?.mine || t.myTokens || t.sessions.some((s) => s.user === data.you)) &&
      (!words || `${t.ticket} ${t.repo} ${t.holder?.user ?? ''} ${t.sessions.map((s) => s.user).join(' ')}`.toLowerCase().includes(words))
  )
}

function empty(filtered) {
  const img = el('img')
  img.src = 'mark.svg'
  img.alt = ''
  img.width = img.height = 96
  const parts = [img, el('h2', '', filtered ? 'No tickets match' : 'No tickets yet'), el('p', '', filtered ? 'Try another search, or show every repository.' : 'Start a session from a ticket in AgentDeck and it appears here.')]
  if (filtered) {
    const b = el('button', '', 'Clear filters')
    b.type = 'button'
    b.addEventListener('click', () => {
      repo = ''
      mine = false
      $('search').value = ''
      draw()
    })
    parts.push(b)
  }
  return parts
}

function drawRepos() {
  const counts = new Map()
  for (const t of data.tickets) counts.set(t.repo, (counts.get(t.repo) || 0) + 1)
  const row = (value, label, n) => {
    const b = el('button', 'repo', icon(value ? 'ticket' : 'board'), el('span', '', label), el('span', 'count', String(n)))
    b.type = 'button'
    b.title = value || label
    b.dataset.repo = value
    b.setAttribute('aria-pressed', String(repo === value))
    b.addEventListener('click', () => {
      repo = value
      draw()
    })
    return b
  }
  $('repos').replaceChildren(row('', 'All repositories', data.tickets.length), ...[...counts].sort().map(([r, n]) => row(r, repoName(r), n)))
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

function draw() {
  const list = shown()
  const filtered = !!(repo || mine || $('search').value.trim())
  const focused = document.activeElement?.dataset?.ticket
  const focusedRepo = document.activeElement?.dataset?.repo
  drawRepos()
  drawTotals()
  $('mine').setAttribute('aria-pressed', String(mine))
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === view))
  $('view-board').hidden = view !== 'board'
  $('view-tokens').hidden = view !== 'tokens'
  $('title').textContent = view === 'board' ? 'Board' : 'Tokens'
  const live = data.tickets.flatMap((t) => t.sessions)
  const people = new Set(live.map((s) => s.user)).size
  $('subtitle').textContent = `${data.tickets.length} ticket${data.tickets.length === 1 ? '' : 's'} in the last ${data.days} days · ${people} ${people === 1 ? 'person' : 'people'} working now`

  const columns = COLUMNS.map((c) => ({ ...c, tickets: list.filter((t) => t.column === c.id) }))
  $('tiles').replaceChildren(...columns.slice(0, 4).map((c) => el('div', `tile ${c.tone} ${c.tickets.length ? 'some' : ''}`, el('b', '', String(c.tickets.length)), el('strong', '', c.name), el('small', '', c.hint))))
  $('columns').hidden = !list.length
  $('empty').hidden = !!list.length
  if (!list.length) $('empty').replaceChildren(...empty(filtered && !!data.tickets.length))
  // "No one on it" is shown only when it holds something.
  $('columns').replaceChildren(
    ...columns
      .filter((c) => c.id !== 'idle' || c.tickets.length)
      .map((c) => {
        const s = el('section', `column ${c.tone}`, el('h2', '', icon(c.icon), c.name, el('span', 'count', String(c.tickets.length))), ...(c.tickets.length ? c.tickets.map(card) : [el('p', '', c.none)]))
        s.setAttribute('aria-label', c.name)
        return s
      })
  )
  // A refresh must not take the keyboard away from where it was.
  if (focused) document.querySelector(`[data-ticket="${CSS.escape(focused)}"]`)?.focus()
  else if (focusedRepo !== undefined) document.querySelector(`[data-repo="${CSS.escape(focusedRepo)}"]`)?.focus()
}

async function load() {
  const next = await api('v1/board')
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
  if (text !== drawn) {
    drawn = text
    draw()
  }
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
    if (code) await signIn(code)
    if (!token) return showSignIn()
    if (!data) {
      $('app').hidden = false
      $('signin').hidden = true
      $('tiles').replaceChildren(...[0, 1, 2, 3].map(() => el('div', 'skeleton')))
    }
  } catch (e) {
    return showSignIn(e.status === 401 ? SIGNED_OUT : e.message)
  }
  clearInterval(timer)
  timer = setInterval(() => document.hidden || refresh(), 15_000)
  await refresh()
}

/** A server that cannot be reached keeps the session: only its refusal signs you out. */
function refresh() {
  return load().catch((e) => {
    if (e.status === 401) return showSignIn(SIGNED_OUT)
    if (!data) $('tiles').replaceChildren()
    fail(e.message)
  })
}

applyTheme(theme)
window.matchMedia?.('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme(theme))
document.querySelector('[data-view="board"]').append(icon('board'), 'Board')
document.querySelector('[data-view="tokens"]').append(icon('tokens'), 'Tokens')
$('mine').append(icon('person'), 'Only mine')
$('theme').append(icon('appearance', 16))
$('out').append(icon('leave', 16))
$('close').append(icon('close', 16))

$('signin').addEventListener('submit', async (e) => {
  e.preventDefault()
  try {
    await signIn(tokenFrom($('code').value))
    $('code').value = ''
    await start()
  } catch (error) {
    showSignIn(error.status === 401 ? 'That code or token was not accepted.' : error.message)
  }
})
$('out').addEventListener('click', () => showSignIn())
$('theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
  localStorage.setItem('theme', theme)
  applyTheme(theme)
})
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => data && ((view = b.dataset.view), draw()))
$('mine').addEventListener('click', () => data && ((mine = !mine), draw()))
$('search').addEventListener('input', () => data && ((view = 'board'), draw()))
$('close').addEventListener('click', () => $('sheet').close())
// A click beside the sheet closes it, as Escape does.
$('sheet').addEventListener('click', (e) => e.target === $('sheet') && e.offsetX < 0 && $('sheet').close())
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && data && !$('sheet').open && document.activeElement?.tagName !== 'INPUT') {
    e.preventDefault()
    $('search').focus()
  }
})
start()

// @vitest-environment jsdom
import { act, render, screen, within, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { stubApi } from './test/dom'
import { DEFAULT_SETTINGS } from '../../shared/types'
vi.mock('./terminals', () => ({ disposeTerminal: vi.fn(), getTerminal: vi.fn(() => ({ el: document.createElement('div'), fit: { fit() {} }, term: { focus() {} } })), setTerminalTheme: vi.fn() }))
vi.mock('./Tools', () => ({ ToolsPanel: () => null }))
vi.mock('./GivenLessons', () => ({ GivenLessons: () => null }))
vi.mock('./Dashboard', () => ({ Dashboard: () => null }))
vi.hoisted(() => void ((window as any).api = { platform: 'darwin' }))
const { App } = await import('./App')
const T = (identifier: string, title: string) => ({ id: identifier, identifier, title, url: 'https://github.com/a/b/issues/7', state: 'To do', stateType: 'unstarted', team: 'a', project: 'a/b', assignee: '', mine: true, createdAt: '2026-01-01', updatedAt: new Date().toISOString(), priority: 0, description: '' })
const S = (id: string, over = {}) => ({ id, title: id, agent: 'claude', status: 'running', repo: '/a', repoKey: 'github.com/a/b', worktree: '/w', branch: 'x', baseBranch: 'main', createdAt: 1, ...over })
let send: any = () => {}
let api: any
const setup = (over = {}) => {
  api = stubApi({
    settings: vi.fn(async () => ({ settings: DEFAULT_SETTINGS })), setSettings: vi.fn(async (p: any) => ({ ...structuredClone(DEFAULT_SETTINGS), ...p })),
    listSessions: vi.fn(async () => [S('old')]), learnings: vi.fn(async () => []), agentRuns: vi.fn(async () => []), teams: vi.fn(async () => ({ user: 'A', teams: [{ id: 'personal', name: 'Personal', ok: true, pending: 0 }] })),
    teamPresence: vi.fn(async () => []), queue: vi.fn(async () => ({ tasks: [], paused: false, spentTokens: 0 })), overviewWindowOpen: vi.fn(async () => false),
    onSettings: () => () => {}, onSessions: () => () => {}, onCommand: (cb: any) => ((send = cb), () => {}), onOverviewWindow: () => () => {}, onNotices: () => () => {}, notices: vi.fn(async () => []), sessionShown: () => {},
    agents: vi.fn(async () => ({ claude: '/c', codex: '/x', ollama: '/o', shell: '/s' })), models: vi.fn(async () => []), listBranches: vi.fn(async () => ['main']),
    projects: vi.fn(async () => [{ path: '/a', name: 'b', key: 'github.com/a/b', published: true }]),
    githubStatus: vi.fn(async () => ({ state: 'ready', login: 'x', name: 'x' })), githubIssues: vi.fn(async () => ({ issues: [T('a/b#7', 'Crash')], more: false })),
    createSession: vi.fn(async () => S('new')), queueAdd: vi.fn(async () => {}), ...over })
}
beforeEach(() => {
  localStorage.clear(); localStorage.setItem('agentdeck.recentRepos', JSON.stringify(['/a']))
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
const newDialog = async () => { act(() => send({ type: 'new-session' })); return screen.findByRole('dialog', { name: 'New session' }) }

it('queueing tickets inside New session does not also start a session', async () => {
  setup(); render(<App />); await screen.findByTitle('New session from a ticket')
  const d = await newDialog()
  await userEvent.click(within(d).getByRole('button', { name: 'From a ticket' }))
  const b = await screen.findByRole('dialog', { name: 'Tickets' })
  await userEvent.click(await within(b).findByRole('checkbox', { name: 'Select a/b#7' }))
  fireEvent.keyDown(within(b).getByRole('searchbox'), { key: 'Enter', ctrlKey: true })
  const go = await within(b).findByRole('button', { name: /Queue them|need a project/ })
  if (/need/.test(go.textContent!)) await userEvent.selectOptions(within(b).getByLabelText('Project for a/b#7'), '/a')
  await userEvent.click(await within(b).findByRole('button', { name: 'Queue them' }))
  await waitFor(() => expect(api.queueAdd).toHaveBeenCalled())
  expect(api.createSession).not.toHaveBeenCalled()
})
it('a late model list of Ollama is not used for Claude', async () => {
  let give: any; setup({ models: vi.fn((a: string) => a === 'ollama' ? new Promise((r) => (give = r)) : Promise.resolve([])) })
  render(<App />); const d = await newDialog()
  const sel = await within(d).findByLabelText('Agent'); await waitFor(() => expect(api.agents).toHaveBeenCalled()); await act(async () => {})
  await userEvent.selectOptions(sel, 'ollama'); await userEvent.selectOptions(sel, 'claude')
  await act(async () => give(['qwen3-coder']))
  expect((d.querySelector('#ns-model') as HTMLInputElement).value).toBe('')
})
it('"Turn it on for every new session" keeps a typed model', async () => {
  setup(); render(<App />); const d = await newDialog(); await act(async () => {})
  const m = d.querySelector('#ns-model') as HTMLInputElement
  fireEvent.change(m, { target: { value: 'opus' } }); expect(m.value).toBe('opus')
  await act(async () => { fireEvent.click(within(d).getAllByRole('button', { name: /Make default/ })[0]) })
  expect(api.setSettings).toHaveBeenCalledWith({ favoriteAgent: 'claude' })
  expect(m.value).toBe('opus')
})
it('trying again after the queue step fails does not make a second session', async () => {
  setup({ queueAdd: vi.fn(async () => { throw new Error('nope') }) }); render(<App />); const d = await newDialog(); await act(async () => {})
  const q = [...d.querySelectorAll('textarea')].map((x) => x.id || x.placeholder); expect(q.length).toBeGreaterThan(0)
  fireEvent.change(d.querySelector('#ns-queue')!, { target: { value: 'more work' } })
  await act(async () => { fireEvent.submit(d) }); const tasks = await screen.findByRole('dialog', { name: 'Add tasks' })
  expect(tasks.textContent).toMatch(/nope/)
  expect((tasks.querySelector('textarea') as HTMLTextAreaElement).value).toBe('more work')
  expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull()
  expect(api.createSession).toHaveBeenCalledTimes(1)
})
it('a ticket left through "Several tasks" does not come back in the next New session', async () => {
  setup(); render(<App />); await userEvent.click(await screen.findByTitle('New session from a ticket'))
  const b = await screen.findByRole('dialog', { name: 'Tickets' })
  await userEvent.dblClick(await within(b).findByRole('option', { name: /Crash/ }))
  const d = await screen.findByRole('dialog', { name: 'New session' })
  await userEvent.click(within(d).getByRole('button', { name: 'Several tasks' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull())
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Add tasks' })).getByRole('button', { name: 'Cancel' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))
  const again = await newDialog()
  expect((again.querySelector('#ns-task') as HTMLInputElement).value).toBe('')
})
it('Personal has no gear, so it cannot open another team', async () => {
  setup({ teams: vi.fn(async () => ({ user: 'A', teams: [{ id: 'personal', name: 'Personal', ok: true, pending: 0 }, { id: 't1', name: 'Acme', ok: true, pending: 0, backend: 'selfhosted' }] })), listSessions: vi.fn(async () => [S('one')]), teamInfo: vi.fn(async () => ({ ok: true, role: 'admin', name: 'A', team: 'Acme' })), members: vi.fn(async () => []), repoRules: vi.fn(async () => []) })
  render(<App />)
  expect(await screen.findByTitle('Acme settings')).toBeTruthy()
  expect(screen.queryByTitle('Personal settings')).toBeNull()
})
it('Cmd+1 opens the first session shown', async () => {
  setup({ listSessions: vi.fn(async () => [S('done', { resolved: true }), S('open')]) }); const { container } = render(<App />)
  await waitFor(() => expect(container.querySelectorAll('.session').length).toBe(2))
  const rows = () => [...container.querySelectorAll('.session')]
  fireEvent.keyDown(window, { key: '1', metaKey: true })
  await act(async () => {})
  expect(rows()[0].className).toContain('active')
})
it('branches of a project left behind are ignored', async () => {
  const slow: any = {}; setup({ projects: vi.fn(async () => [{ path: '/a', name: 'b', key: 'k/a', published: true }, { path: '/z', name: 'z', key: 'k/z', published: true }]), listBranches: vi.fn((r: string) => new Promise((ok) => (slow[r] = ok))) })
  render(<App />); const d = await newDialog(); await act(async () => {})
  const p = d.querySelector('#ns-repo') as HTMLSelectElement
  await userEvent.selectOptions(p, '/z')
  await act(async () => slow['/z'](['main'])); await act(async () => slow['/a'](['old-master']))
  expect((d.querySelector('#ns-base') as HTMLSelectElement).value).toBe('main')
})
it('a double click on Resume starts the session once', async () => {
  setup({ listSessions: vi.fn(async () => [S('old', { status: 'exited' })]), restart: vi.fn(() => new Promise(() => {})) }); render(<App />)
  const b = (await screen.findAllByRole('button', { name: 'Resume' }))[0]; await userEvent.dblClick(b); expect(api.restart).toHaveBeenCalledTimes(1)
})

const two = async () => ({ user: 'A', teams: [{ id: 'personal', name: 'Personal', ok: true, pending: 0 }, { id: 't1', name: 'Acme', ok: true, pending: 0, backend: 'selfhosted' }] })
it('Hide from teammates is sent also while the project’s team is not known', async () => {
  setup({ teams: vi.fn(two), teamForRepo: vi.fn(() => new Promise(() => {})) }); render(<App />); const d = await newDialog(); await act(async () => {})
  await userEvent.selectOptions(within(d).getByLabelText('Share with'), 't1'); await userEvent.click(within(d).getByRole('checkbox', { name: /Hide/ })); await userEvent.selectOptions(within(d).getByLabelText('Share with'), '')
  await act(async () => { fireEvent.submit(d) }); expect(api.createSession.mock.calls[0][0]).toMatchObject({ hidden: true })
})
it('Share with names the team of last time', async () => {
  setup({ teams: vi.fn(two), teamForRepo: vi.fn(async () => 't1') }); render(<App />); const d = await newDialog()
  expect(await within(d).findByRole('option', { name: 'As last time: Acme' })).toBeTruthy()
})
it('a folder that is not a repository says what to do', async () => {
  setup({ listBranches: vi.fn(async () => { throw new Error('x') }) }); render(<App />); const d = await newDialog()
  expect(await within(d).findByText('This folder is not a git repository. Choose another, or make a project with New.')).toBeTruthy()
})
it('a repository on a detached HEAD without a branch says to make one', async () => {
  const why = 'This repository is on a detached HEAD and has no branch. Run git switch -c main in it, then start a session.'
  setup({ listBranches: vi.fn(async () => { throw new Error(why) }) }); render(<App />); const d = await newDialog()
  expect(await within(d).findByText(why)).toBeTruthy()
})
it('Escape asks before New session loses what you typed', async () => {
  setup(); render(<App />); const d = await newDialog(); await act(async () => {}); fireEvent.change(d.querySelector('#ns-task')!, { target: { value: 'Fix it' } })
  await userEvent.keyboard('{Escape}'); await userEvent.click(await screen.findByRole('button', { name: 'Keep editing' })); expect((d.querySelector('#ns-task') as HTMLInputElement).value).toBe('Fix it')
})
it('a session error has a button that dismisses it', async () => {
  setup({ listSessions: vi.fn(async () => [S('old', { status: 'exited' })]), restart: vi.fn(async () => { throw new Error('no agent') }) }); render(<App />)
  await userEvent.click((await screen.findAllByRole('button', { name: 'Resume' }))[0]); expect(await screen.findByText('no agent')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss' })); expect(screen.queryByText('no agent')).toBeNull()
})
it('a team that is out of reach does not look empty', async () => {
  setup({ listSessions: vi.fn(async () => []), teams: vi.fn(async () => ({ user: 'A', teams: [{ id: 't1', name: 'Acme', ok: false, pending: 0, backend: 'selfhosted' }] })) }); render(<App />)
  expect(await screen.findByText('Offline. Teammates’ sessions are not shown.')).toBeTruthy()
})
it('names written in Hebrew with English in them set their own direction', async () => {
  setup({ listSessions: vi.fn(async () => [S('a', { title: 'תיקון login' })]) }); render(<App />)
  await waitFor(() => expect(screen.getAllByText('תיקון login').every((e) => e.getAttribute('dir') === 'auto')).toBe(true))
})
it('the terminal does not take the keys while a dialog is open', async () => {
  const focus = vi.fn(); const { getTerminal } = await import('./terminals'); vi.mocked(getTerminal).mockReturnValue({ el: document.createElement('div'), fit: { fit() {} }, term: { focus } } as any)
  setup({ listSessions: vi.fn(async () => [S('a'), S('b')]) }); render(<App />); await newDialog(); focus.mockClear()
  act(() => send({ type: 'open-session', id: 'b' })); await act(async () => { await new Promise((r) => setTimeout(r, 60)) }); expect(focus).not.toHaveBeenCalled()
})
it('changing the session scrolls to it, also where scrolling returns a promise', async () => {
  const scroll = vi.fn(async () => {}); Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true })
  setup({ listSessions: vi.fn(async () => [S('a'), S('b')]) }); const { container } = render(<App />)
  try {
    await waitFor(() => expect(container.querySelectorAll('.session').length).toBe(2))
    for (const i of [1, 0]) fireEvent.click(container.querySelectorAll('.session')[i])
    await waitFor(() => expect(container.querySelectorAll('.session')[0].className).toContain('active')); expect(scroll).toHaveBeenCalled()
  } finally { delete (Element.prototype as any).scrollIntoView }
})
it('Help stays when its team is out of reach, and says so', async () => {
  setup({ helpTeams: vi.fn(async () => [{ id: 't', name: 'Acme', error: 'fetch failed' }]), teams: vi.fn(async () => ({ user: 'A', teams: [{ id: 'personal', name: 'Personal', ok: true, pending: 0 }, { id: 't', name: 'Acme', backend: 'selfhosted', ok: false, pending: 0 }] })) }); render(<App />)
  await userEvent.click(await screen.findByRole('button', { name: 'Help' }))
  expect(await screen.findByText(/reach.*Acme|Acme.*reach/i)).toBeTruthy()
})
it('a team that is out of reach and never had help does not bring Help', async () => {
  setup({ helpTeams: vi.fn(async () => []), teams: vi.fn(async () => ({ user: 'A', teams: [{ id: 't', name: 'Acme', backend: 'selfhosted', ok: false, pending: 0 }] })) }); render(<App />)
  await screen.findAllByText('Acme'); expect(screen.queryByRole('button', { name: 'Help' })).toBeNull()
})
it('a team of another kind that is out of reach does not bring Help', async () => {
  setup({ teams: vi.fn(async () => ({ user: 'A', teams: [{ id: 't', name: 'Acme', backend: 'supabase', ok: false, pending: 0 }] })) }); render(<App />)
  await screen.findAllByText('Acme'); expect(screen.queryByRole('button', { name: 'Help' })).toBeNull()
})
it.each([['', false], ['My own work', true]])('after queueing tickets, closing them closes New session too unless something is typed (%s)', async (typed, stays) => {
  setup(); render(<App />); await screen.findByTitle('New session from a ticket')
  const d = await newDialog()
  if (typed) await userEvent.type(within(d).getByLabelText(/^Name it/), typed)
  await userEvent.click(within(d).getByRole('button', { name: 'From a ticket' }))
  const b = await screen.findByRole('dialog', { name: 'Tickets' })
  await userEvent.click(await within(b).findByRole('checkbox', { name: 'Select a/b#7' }))
  fireEvent.keyDown(within(b).getByRole('searchbox'), { key: 'Enter', ctrlKey: true })
  const go = await within(b).findByRole('button', { name: /Queue them|need a project/ })
  if (/need/.test(go.textContent!)) await userEvent.selectOptions(within(b).getByLabelText('Project for a/b#7'), '/a')
  await userEvent.click(await within(b).findByRole('button', { name: 'Queue them' }))
  await within(b).findByText(/1 queued/); await userEvent.click(within(b).getByRole('button', { name: 'Close' }))
  expect(!!screen.queryByRole('dialog', { name: 'New session' })).toBe(stays)
})

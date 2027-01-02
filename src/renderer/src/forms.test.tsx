// @vitest-environment jsdom
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { stubApi } from './test/dom'
import { DEFAULT_SETTINGS } from '../../shared/types'
vi.hoisted(() => void ((window as any).api = { platform: 'darwin' }))
const { AddTasks } = await import('./AddTasks'); const { TeamDialog } = await import('./TeamDialog'); const { Changes } = await import('./Changes')
const { Swarm } = await import('./Swarm'); const { ReviewDialog } = await import('./Review'); const { SettingsDialog } = await import('./SettingsDialog')
const { Agents } = await import('./Agents'); const { LinearSection } = await import('./Linear'); const { ToolsPanel } = await import('./Tools'); const { ConfirmDialog } = await import('./Confirm')
const { InitialContextPanel } = await import('./InitialContext')
const team = { teamId: 't', teamName: 'T', me: 'me', people: [{ id: 'lee', name: 'Lee' }], queues: [] } as any
const plan = (repo: string) => ({ id: 'q', name: 'Plan', repo, owner: 'me', members: ['lee'], tasks: [{ id: 'a', title: 'One', prompt: 'One', agent: 'claude', assignee: 'me' }, { id: 'b', title: 'Two', prompt: 'Two', agent: 'claude', assignee: 'lee' }], started: false, share: false }) as any
const projects = [{ path: '/other', name: 'other', key: 'github.com/x/other', published: true }] as any
const edit = (repo: string, over = {}) => { const api = stubApi({ models: vi.fn(async () => []), sharedQueueSave: vi.fn(async () => {}), ...over }); render(<AddTasks projects={projects} teams={[team]} settings={{ ...DEFAULT_SETTINGS }} editing={{ team, queue: plan(repo) }} onProjects={() => {}} onClose={vi.fn()} onDone={vi.fn()} />); return api }

it('editing a plan keeps its repository', async () => {
  const api = edit('github.com/a/b'); await act(async () => {})
  await userEvent.click(screen.getByRole('button', { name: 'Save and invite' }))
  expect(api.sharedQueueSave.mock.calls[0]![1].repo).toBe('github.com/a/b')
})
it('a new first line keeps who does what', async () => {
  edit('github.com/x/other'); await act(async () => {})
  fireEvent.change(screen.getByLabelText(/^Tasks/), { target: { value: 'Zero\nOne\nTwo' } })
  expect((screen.getByLabelText('Who does: Two') as HTMLSelectElement).value).toBe('lee')
})
it('a failed Suggest gives the form back', async () => {
  edit('github.com/x/other', { sharedQueueSuggest: vi.fn(async () => { throw new Error('x') }) }); await act(async () => {})
  await userEvent.click(screen.getByRole('button', { name: 'Suggest' })); await act(async () => {})
  expect(screen.queryByText('Asking Claude…')).toBeNull()
})
it('Check again shows the new state', async () => {
  let on = false
  stubApi({ teams: vi.fn(async () => ({ user: 'A', teams: [] })), prerequisites: vi.fn(async () => ({ docker: true, dockerRunning: on, npx: true })), onSetupProgress: () => () => {} })
  render(<TeamDialog onClose={vi.fn()} initial={{ name: 'create', where: 'local' } as any} />)
  const start = (await screen.findByRole('button', { name: 'Start team server' })) as HTMLButtonElement
  await act(async () => {}); expect(start.disabled).toBe(true); on = true
  await userEvent.click(screen.getByRole('button', { name: 'Check again' })); await act(async () => {})
  expect(start.disabled).toBe(false)
})
const tv = { user: 'A', teams: [{ id: 't1', name: 'Acme', ok: true, pending: 0, backend: 'selfhosted', user: 'A' }] }
it('a double click makes one invite', async () => {
  const api = stubApi({ teams: vi.fn(async () => tv), teamInfo: vi.fn(async () => ({ ok: true, role: 'admin', name: 'A', team: 'Acme' })), members: vi.fn(async () => []), repoRules: vi.fn(async () => []), mcpEndpoint: vi.fn(async () => null), inviteMember: vi.fn(() => new Promise(() => {})) })
  render(<TeamDialog onClose={vi.fn()} initial={{ name: 'team', id: 't1', section: 'people' } as any} />)
  await userEvent.type(await screen.findByLabelText('Their name'), 'Lee')
  await userEvent.dblClick(screen.getByRole('button', { name: 'Create invite' }))
  expect(api.inviteMember).toHaveBeenCalledTimes(1)
})
const patch = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -3,3 +3,3 @@\n same\n-flag\n+flag2\n'
const diff = { stat: '', patch, files: [{ path: 'a.ts', status: 'M', uncommitted: true }] }
const ses = (o = {}) => ({ id: 'c1', agent: 'claude', status: 'waiting', baseBranch: 'main', ...o }) as never
it('Undo of a discard survives a look at the terminal', async () => {
  stubApi({ diff: vi.fn(async () => diff), discard: vi.fn(async () => {}) })
  const v = render(<Changes session={ses()} onError={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Discard the changes to a.ts' })); fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
  await screen.findByRole('button', { name: 'Undo' }); v.unmount()
  render(<Changes session={ses()} onError={vi.fn()} />); await act(async () => {})
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeNull()
})
it('a comment being typed survives the agent changing the lines above', async () => {
  let d = diff; stubApi({ diff: vi.fn(async () => d) })
  const v = render(<Changes session={ses()} onError={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Comment on line 4 of a.ts' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment on line 4 of a.ts' }), { target: { value: 'half a thought' } })
  d = { ...diff, patch: patch.replace('+3,3', '+9,3') }
  v.rerender(<Changes session={ses({ status: 'running' })} onError={vi.fn()} />); await act(async () => {})
  expect(screen.queryByDisplayValue('half a thought')).not.toBeNull()
})
it('a double click on Commit commits once', async () => {
  const api = stubApi({ diff: vi.fn(async () => diff), commit: vi.fn(() => new Promise(() => {})) })
  render(<Changes session={ses()} onError={vi.fn()} />); await screen.findByRole('button', { name: 'Discard the changes to a.ts' })
  fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'msg' } })
  const b = screen.getAllByRole('button', { name: /^Commit/ })[0]; await userEvent.dblClick(b)
  expect(api.commit).toHaveBeenCalledTimes(1)
})
it('a comment added while the others are being sent is kept', async () => {
  let ok: any; stubApi({ diff: vi.fn(async () => diff), sendReview: vi.fn(() => new Promise<void>((r) => (ok = r))) })
  render(<Changes session={ses({ id: 'c2' })} onError={vi.fn()} />)
  const add = async (l: string, t: string) => { fireEvent.click(await screen.findByRole('button', { name: `Comment on line ${l} of a.ts` })); fireEvent.change(screen.getByRole('textbox', { name: `Comment on line ${l} of a.ts` }), { target: { value: t } }); fireEvent.click(screen.getByRole('button', { name: 'Comment' })) }
  await add('3', 'first'); fireEvent.click(screen.getByRole('button', { name: 'Send to agent' })); 
  const btns = screen.getAllByRole('button', { name: /Comment on .*line 4 of a.ts/ }); fireEvent.click(btns[btns.length - 1]); fireEvent.change(screen.getAllByRole('textbox').find((x) => /Comment on/.test(x.getAttribute('aria-label') ?? ''))!, { target: { value: 'second' } }); fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  expect(screen.queryByText('second')).not.toBeNull(); await act(async () => ok()); expect(screen.queryByText('second'), 'AFTER').not.toBeNull(); expect(screen.queryByText('second')).not.toBeNull()
})
it('Enter twice sends one swarm message', async () => {
  const api = stubApi({ swarmSend: vi.fn(() => new Promise(() => {})) })
  render(<Swarm swarm={{ leadId: 'p', title: 'x', stuck: false, use: { startedAt: 1, base: {}, used: {} }, members: [{ sessionId: 'p', name: 'lead', title: 'x', state: 'working' }], messages: [] } as any} onOpen={() => {}} onChanged={() => {}} onClose={() => {}} />)
  await userEvent.type(screen.getByLabelText('Message'), 'go{Enter}{Enter}')
  expect(api.swarmSend).toHaveBeenCalledTimes(1)
})
it('approving another lesson keeps the edit in progress', async () => {
  const it1 = (id: string) => ({ id, repo: 'r/a/b', text: `Lesson ${id}`, author: 'd', session: 's', agent: 'claude', createdAt: '2026-12-20T10:00:00.000Z', teamId: 'personal', teamName: 'Personal', canReview: true, status: 'suggested' })
  const view = (ids: string[]) => ({ suggested: ids.map(it1), approved: [], history: [], tally: [] })
  stubApi({ reviewList: vi.fn(async () => view(['a', 'b'])), reviewDecide: vi.fn(async () => view(['a'])) })
  render(<ReviewDialog onClose={vi.fn()} onChanged={vi.fn()} />)
  await userEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0])
  await userEvent.type(screen.getByDisplayValue('Lesson a'), ' reworded')
  await userEvent.click(screen.getByRole('button', { name: 'Approve' })); await act(async () => {})
  expect(screen.queryByDisplayValue('Lesson a reworded')).not.toBeNull()
})
it('a limit typed before Escape is saved', async () => {
  const api = stubApi({ settings: vi.fn(async () => ({ settings: DEFAULT_SETTINGS, login: { supported: true } })), linearStatus: vi.fn(async () => ({ connected: false })), onUpdate: () => () => {}, updateStatus: vi.fn(async () => ({ mode: 'off', state: 'idle', current: '1' })) })
  const Host = () => { const [o, s] = useState(true); return o ? <SettingsDialog settings={DEFAULT_SETTINGS} onClose={() => s(false)} /> : null }
  render(<Host />); const box = screen.getByLabelText('Swarm token limit', { selector: 'input' })
  await userEvent.clear(box); await userEvent.type(box, '900000{Escape}')
  expect(screen.queryByLabelText('Swarm token limit')).toBeNull()
  expect(api.setSettings).toHaveBeenCalledWith({ swarmTokens: 900000 })
})
it('a cancelled draft does not open the editor', async () => {
  let ok: any; stubApi({ agentHub: vi.fn(async () => ({ agents: [], backupTeams: [] })), projects: vi.fn(async () => []), models: vi.fn(async () => []), draftAgent: vi.fn(() => new Promise((r) => (ok = r))) })
  render(<Agents />); await userEvent.click(await screen.findByRole('button', { name: 'Draft with AI' }))
  await userEvent.type(screen.getByLabelText(/What should it do/), 'x'); await userEvent.click(screen.getByRole('button', { name: 'Draft' })); await userEvent.click(screen.getByRole('button', { name: 'Cancel' })); await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))
  await act(async () => ok({ draft: { title: 'Zed', when: 'w', checklist: ['c'], instructions: '', model: '', tools: ['Read'], project: null } }))
  expect(screen.queryByDisplayValue('Zed')).toBeNull()
})
it('a failed Linear connect gives the button back', async () => {
  
  stubApi({ linearStatus: vi.fn(async () => ({ connected: false })), linearConnect: vi.fn(async () => { throw new Error('keychain') }) })
  render(<LinearSection />); await userEvent.type(screen.getByLabelText('Personal API key'), 'k'); await userEvent.click(screen.getByRole('button', { name: 'Connect' })); await act(async () => {})
  expect(screen.queryByText('Checking…')).toBeNull()
})
it('asking for Review again goes to Review', async () => {
  stubApi({ tools: vi.fn(async () => ({ scannedAt: 1, ideas: [], accepted: [], usage: [], team: [] })), reviewList: vi.fn(async () => ({ suggested: [], approved: [], history: [], tally: [] })), profiles: vi.fn(async () => ({ profiles: [] })), agentHub: vi.fn(async () => ({ agents: [], backupTeams: [] })) })
  const v = render(<ToolsPanel tab="review" asked={1} />); await act(async () => {})
  const tab = (n: RegExp) => screen.getAllByRole('tab').filter((t) => n.test(t.textContent!))[0]
  await userEvent.click(tab(/Agents/)); v.rerender(<ToolsPanel tab="review" asked={2} />)
  expect(tab(/review/i).getAttribute('aria-selected')).toBe('true')
})
it('a failing confirm says so', async () => {
  
  stubApi(); render(<ConfirmDialog title="Leave?" confirmLabel="Leave" onCancel={() => {}} onConfirm={async () => { throw new Error('server is down') }}><p>x</p></ConfirmDialog>)
  await userEvent.click(screen.getByRole('button', { name: 'Leave' })); await act(async () => {})
  expect(document.body.textContent).toContain('server is down')
})
it('typing the name of another project keeps the draft, and so does a look at another scope', async () => {
  stubApi({ contexts: vi.fn(async () => [{ teamId: 'personal', teamName: 'Personal', personal: true, admin: true, shared: false, repos: ['github.com/a/b'], entries: [] }]) })
  render(<InitialContextPanel />); const area = () => document.querySelector('textarea')!
  await waitFor(() => expect(area()).not.toBeNull()); fireEvent.change(area(), { target: { value: 'long draft' } })
  const sel = document.querySelector('.ctx-scope select')!
  fireEvent.change(sel, { target: { value: 'github.com/a/b' } }); fireEvent.change(sel, { target: { value: (sel as HTMLSelectElement).options[0].value } })
  expect(area().value).toBe('long draft')
})
it('two identical lines stay two tasks, each with its own id', async () => {
  const api = stubApi({ models: vi.fn(async () => []), sharedQueueSave: vi.fn(async () => {}) })
  const queue = { ...plan('github.com/x/other'), tasks: ['a', 'b'].map((id) => ({ id, title: 'Same', prompt: 'Same', agent: 'claude', assignee: 'me' })) }
  render(<AddTasks projects={projects} teams={[team]} settings={{ ...DEFAULT_SETTINGS }} editing={{ team, queue }} onProjects={() => {}} onClose={vi.fn()} onDone={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: 'Save and invite' })); await act(async () => {})
  expect(api.sharedQueueSave.mock.calls[0]![1].tasks.map((t: any) => t.id)).toEqual(['a', 'b'])
})
it('a suggestion for tasks that changed meanwhile is not used', async () => {
  let ok: any; edit('github.com/x/other', { sharedQueueSuggest: vi.fn(() => new Promise((r) => (ok = r))) }); await act(async () => {})
  await userEvent.click(screen.getByRole('button', { name: 'Suggest' }))
  fireEvent.change(screen.getByLabelText(/^Tasks/), { target: { value: 'Two\nOne' } }); await act(async () => ok({ assignees: ['lee', 'me'], by: 'claude' }))
  expect((screen.getByLabelText('Who does: Two') as HTMLSelectElement).value).toBe('lee'); expect(screen.getByText(/The tasks changed meanwhile/)).toBeTruthy()
})
it('a plan says what is missing, and its button says what it does', async () => {
  stubApi({ models: vi.fn(async () => []) })
  render(<AddTasks projects={projects} teams={[team]} settings={{ ...DEFAULT_SETTINGS }} prefill={{ repo: '/other', agent: 'claude', model: '', text: 'One' }} onProjects={() => {}} onClose={vi.fn()} onDone={vi.fn()} />)
  expect(screen.getByText('Name the plan.')).toBeTruthy(); expect(screen.getByRole('button', { name: 'Start the plan' })).toBeTruthy()
})
it('tasks written with Shell chosen go to an agent that can do them', async () => {
  const api = stubApi({ models: vi.fn(async () => []), queueAdd: vi.fn(async () => {}) })
  render(<AddTasks projects={projects} teams={[]} settings={{ ...DEFAULT_SETTINGS, favoriteAgent: 'codex' }} prefill={{ repo: '/other', agent: 'shell', model: '', text: 'One' }} onProjects={() => {}} onClose={vi.fn()} onDone={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: /^Queue / })); await act(async () => {})
  expect(api.queueAdd.mock.calls[0]![0]).toEqual([expect.objectContaining({ agent: 'codex', prompt: 'One' })])
})
it('a long file starts folded, and shows its first lines only', async () => {
  const long = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -0,0 +1,3000 @@\n' + Array.from({ length: 3000 }, (_, i) => `+line ${i}`).join('\n') + '\n'
  stubApi({ diff: vi.fn(async () => ({ ...diff, patch: long })) }); render(<Changes session={ses({ id: 'long' })} onError={vi.fn()} />)
  await screen.findAllByText(/a\.ts/); expect(screen.queryByText(/line 5$/)).toBeNull()
})
it('the agent editor asks before losing what you typed', async () => {
  stubApi({ agentHub: vi.fn(async () => ({ agents: [], backupTeams: [] })), projects: vi.fn(async () => []), models: vi.fn(async () => []) })
  render(<Agents />); await userEvent.click(await screen.findByRole('button', { name: 'New agent' })); await userEvent.type(screen.getByLabelText('Name'), 'QA'); await userEvent.keyboard('{Escape}')
  await userEvent.click(await screen.findByRole('button', { name: 'Keep editing' })); expect(screen.getByDisplayValue('QA')).toBeTruthy()
})
it('a phone address typed before Escape is saved, and an emptied limit stays as it was', async () => {
  const api = stubApi({ settings: vi.fn(async () => ({ settings: DEFAULT_SETTINGS, login: { supported: true } })) })
  const v = render(<SettingsDialog settings={DEFAULT_SETTINGS} onClose={() => {}} />); await userEvent.clear(screen.getByLabelText('Swarm token limit', { selector: 'input' })); v.unmount(); expect(api.setSettings).not.toHaveBeenCalled()
  const w = render(<SettingsDialog settings={DEFAULT_SETTINGS} initialTab="notifications" onClose={() => {}} />); fireEvent.change(screen.getByLabelText('Webhook address for your phone'), { target: { value: 'https://ntfy.sh/x' } }); w.unmount()
  expect(api.setSettings).toHaveBeenCalledWith({ phonePingUrl: 'https://ntfy.sh/x' })
})
it('a version saved by someone else does not replace what you are typing in Initial context', async () => {
  const entry = (prompt: string, updatedAt: string) => ({ id: 'e', scope: '*', status: 'approved', prompt, mode: 'extend', files: [], author: 'Dana', updatedAt })
  const seen = (e: object) => [{ teamId: 't9', teamName: 'Acme', personal: false, admin: true, shared: true, repos: ['github.com/a/b'], entries: [e] }]
  const scope = (await import('../../shared/context')).TEAM_SCOPE
  const mine = { ...entry('first', '1'), scope }; const theirs = { ...entry('second', '2'), scope }
  stubApi({ contexts: vi.fn(async () => seen(mine)) }); const v = render(<InitialContextPanel />); const area = () => document.querySelector('textarea')!
  await waitFor(() => expect(area()?.value).toBe('first')); fireEvent.change(area(), { target: { value: 'mine' } }); v.unmount()
  stubApi({ contexts: vi.fn(async () => seen(theirs)) }); render(<InitialContextPanel />); await waitFor(() => expect(area()?.value).toBe('mine'))
  await userEvent.click(screen.getByRole('button', { name: 'Drop my changes and show it' })); expect(area().value).toBe('second')
})
it('Initial context does not speak of a team when there is none', async () => {
  stubApi({ contexts: vi.fn(async () => [{ teamId: 'personal', teamName: 'Personal', personal: true, admin: true, shared: false, repos: [], entries: [] }]) }); render(<InitialContextPanel />)
  expect(await screen.findByRole('option', { name: /All my projects/ })).toBeTruthy(); expect(screen.queryByRole('option', { name: /whole team/ })).toBeNull()
})
it('an unreachable team does not tell its admin that only an admin approves; code is shown as code', async () => {
  const l = { id: 'a', repo: 'r/a/b', text: 'Run `npm ci` first', author: 'd', session: 's', agent: 'claude', createdAt: '2026-12-20T10:00:00.000Z', teamId: 't1', teamName: 'Acme', canReview: false, status: 'suggested' }
  stubApi({ reviewList: vi.fn(async () => ({ suggested: [l], approved: [], history: [], tally: [] })), teams: vi.fn(async () => ({ teams: [{ id: 't1', ok: false }] })) }); render(<ReviewDialog onClose={vi.fn()} />)
  expect(await screen.findByText(/Cannot reach the server of Acme/)).toBeTruthy(); expect(screen.queryByText(/Only the admin/)).toBeNull(); expect(screen.getByText('npm ci').tagName).toBe('CODE')
})
it('Initial context of a team out of reach cannot be saved, and does not offer its admin to propose', async () => {
  stubApi({ contexts: vi.fn(async () => [{ teamId: 't8', teamName: 'Acme', personal: false, admin: false, shared: true, error: 'fetch failed', repos: [], entries: [] }]) }); render(<InitialContextPanel />)
  await waitFor(() => expect(document.querySelector('textarea')).not.toBeNull()); fireEvent.change(document.querySelector('textarea')!, { target: { value: 'x' } })
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true); expect(screen.getByText(/Cannot save now/)).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Propose' })).toBeNull()
})
it('a refused save keeps what you typed, sends the version you opened, and fetches the plans again', async () => {
  const api = stubApi({ models: vi.fn(async () => []), sharedQueueSave: vi.fn(async () => { throw new Error('This plan was changed') }) })
  const queue = { ...plan('github.com/x/other'), version: 'v1' }
  const onRefused = vi.fn()
  const dialog = (q: typeof queue) => <AddTasks projects={projects} teams={[team]} settings={{ ...DEFAULT_SETTINGS }} editing={{ team, queue: q }} onProjects={() => {}} onClose={vi.fn()} onDone={vi.fn()} onRefused={onRefused} />
  const { rerender } = render(dialog(queue))
  fireEvent.change(screen.getByLabelText(/^Tasks/), { target: { value: 'One\nTwo\nThree' } })
  // The list behind the dialog moves on: the save still says which version these fields came from.
  rerender(dialog({ ...queue, version: 'v2' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save and invite' })); await act(async () => {})
  expect(api.sharedQueueSave.mock.calls[0]![1].version).toBe('v1')
  expect((screen.getByLabelText(/^Tasks/) as HTMLTextAreaElement).value).toBe('One\nTwo\nThree')
  expect(screen.getByText(/This plan was changed/)).toBeTruthy()
  expect(onRefused).toHaveBeenCalled()
})

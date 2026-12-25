// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type ProfilesView } from '../../shared/types'
import type { ProfileView } from '../../shared/profiles'
import { AddTasks } from './AddTasks'
import { fromRows, toRows, words } from './mcpRows'
import { ProfilePicker, Profiles } from './Profiles'
import { SupervisorBox } from './SupervisorBox'
import { stubApi } from './test/dom'

const profile: ProfileView = { id: 'p1', title: 'Backend', instructions: 'Test first.', model: 'opus', agents: [], reviewer: '', mcp: '', strictMcp: false, skills: [], savers: [], allow: [], deny: ['WebSearch'], hooks: '', env: {}, setup: '', check: 'npm test', updatedAt: '2026-01-01T00:00:00Z' }
const view = (profiles: ProfileView[] = [], teams: ProfilesView['backupTeams'] = []): ProfilesView => ({ profiles, backupTeams: teams })
const open = (v = view(), more: Record<string, unknown> = {}) => {
  const api = stubApi({ profiles: vi.fn(async () => v), saveProfile: vi.fn(async () => v), agentHub: vi.fn(async () => ({ agents: [], backupTeams: [] })), savers: vi.fn(async () => ({ catalog: [] })), models: vi.fn(async () => []), ...more })
  render(<Profiles />)
  return api
}
const tab = (name: RegExp) => userEvent.click(screen.getByRole('tab', { name }))
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

describe('Tools → Profiles', () => {
  it('explains what a profile is, and saves a new one only on Save', async () => {
    const api = open()
    expect(await screen.findByText('No profiles yet')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'New profile' }))
    expect((screen.getByRole('button', { name: 'Save profile' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Give it a name to save.')).toBeTruthy()
    await userEvent.type(screen.getByLabelText('Name'), 'Review')
    await userEvent.type(screen.getByLabelText(/always do/), 'Be careful')
    await tab(/^Tools/)
    await userEvent.click(screen.getByRole('button', { name: 'Add a server' }))
    await userEvent.type(screen.getByLabelText('Server 1 name'), 'docs')
    await userEvent.type(screen.getByLabelText('Server 1 command or address'), 'npx -y "docs server"')
    await userEvent.click(screen.getByRole('checkbox', { name: /only these servers/ }))
    await tab(/^Guardrails/)
    await userEvent.click(screen.getByRole('button', { name: 'Force push' }))
    await userEvent.type(screen.getByLabelText(/done only when/), 'npm test')
    expect(api.saveProfile).not.toHaveBeenCalled()
    await save()
    const sent = api.saveProfile.mock.calls[0][0]
    expect(sent).toMatchObject({ title: 'Review', instructions: 'Be careful', strictMcp: true, check: 'npm test', deny: ['Bash(git push --force:*)', 'Bash(git push -f:*)'] })
    expect(JSON.parse(sent.mcp).mcpServers.docs).toEqual({ command: 'npx', args: ['-y', 'docs server'] })
  })

  it('shows what each profile holds, and duplicates one under a new name', async () => {
    const api = open(view([profile]))
    const card = await screen.findByRole('article', { name: 'Backend' })
    for (const part of ['instructions', 'opus', '1 blocked rule', 'done check']) expect(within(card).getByText(part)).toBeTruthy()
    await userEvent.click(within(card).getByRole('button', { name: 'Duplicate' }))
    await save()
    expect(api.saveProfile.mock.calls[0][0]).toMatchObject({ id: undefined, title: 'Backend copy', check: 'npm test' })
  })

  it('asks before throwing away changes, and not when there are none', async () => {
    open(view([profile]))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await userEvent.type(screen.getByLabelText('Name'), '!')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('What you changed in this profile has not been saved.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the part a problem is in', async () => {
    const api = open(view([profile]), { saveProfile: vi.fn(async () => Promise.reject(new Error('Hooks is not valid JSON: x'))) })
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await save()
    expect(api.saveProfile).toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: /^Guardrails/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('alert').textContent).toContain('not valid JSON')
  })

  it('says which MCP server is unfinished instead of dropping it', async () => {
    const api = open()
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
    await userEvent.type(screen.getByLabelText('Name'), 'x')
    await tab(/^Tools/)
    await userEvent.click(screen.getByRole('button', { name: 'Add a server' }))
    await userEvent.type(screen.getByLabelText('Server 1 name'), 'docs')
    await save()
    expect(screen.getByRole('alert').textContent).toContain('give "docs" a command')
    expect(api.saveProfile).not.toHaveBeenCalled()
  })

  it('switches between the form and JSON without losing variables', async () => {
    const mcp = '{"mcpServers":{"a":{"command":"run","env":{"MODE":"x"}}}}'
    const api = open(view([{ ...profile, mcp }]))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await tab(/^Tools/)
    await userEvent.click(screen.getByRole('button', { name: /Edit as JSON/ }))
    expect((screen.getByLabelText('MCP servers as JSON') as HTMLTextAreaElement).value).toContain('"MODE"')
    await userEvent.click(screen.getByRole('button', { name: 'Back to the form' }))
    await save()
    expect(JSON.parse(api.saveProfile.mock.calls[0][0].mcp).mcpServers.a.env).toEqual({ MODE: 'x' })
  })

  it('shows every command before restoring from a server', async () => {
    const restore = vi.fn(async () => view([profile]))
    open(view([], [{ id: 't', name: 'Acme' }]), { profileServerCopies: vi.fn(async () => [{ id: 'p1', title: 'Backend', commands: ['Check: make everything'] }]), restoreProfiles: restore })
    await userEvent.click(await screen.findByRole('button', { name: 'Restore from Acme…' }))
    expect(screen.getByText('Check: make everything')).toBeTruthy()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Backend' }))
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }))
    expect(restore).toHaveBeenCalledWith('t', ['p1'])
  })
})

describe('choosing a profile', () => {
  it('says what the chosen one adds, and leads to the editor when there is none', async () => {
    const onChange = vi.fn()
    const onManage = vi.fn()
    const { rerender } = render(<ProfilePicker id="x" profiles={[]} value="" onChange={onChange} onManage={onManage} />)
    await userEvent.click(screen.getByRole('button', { name: 'Create a profile' }))
    expect(onManage).toHaveBeenCalled()
    rerender(<ProfilePicker id="x" profiles={[profile]} value="p1" onChange={onChange} onManage={onManage} />)
    expect(screen.getByText(/Adds: instructions · opus/)).toBeTruthy()
    await userEvent.selectOptions(screen.getByRole('combobox'), '')
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('goes with queued tasks', async () => {
    const api = stubApi({ profiles: vi.fn(async () => view([profile])), models: vi.fn(async () => []), queueAdd: vi.fn(async () => {}), setSettings: vi.fn(async () => {}) })
    render(<AddTasks projects={[{ path: '/c', name: 'c', key: 'k', published: true }]} teams={[]} settings={DEFAULT_SETTINGS} onProjects={() => {}} onClose={() => {}} onDone={() => {}} />)
    await userEvent.selectOptions(await screen.findByLabelText(/^Profile/), 'p1')
    await userEvent.type(screen.getByLabelText(/^Tasks/), 'One')
    await userEvent.click(screen.getByRole('button', { name: /^Queue / }))
    expect(api.queueAdd.mock.calls[0][0][0]).toMatchObject({ profile: 'p1', model: 'opus' })
  })
})

describe('reviewing with another model', () => {
  it('is suggested for a supervisor, never required', async () => {
    stubApi({ models: vi.fn(async () => []) })
    const onChange = vi.fn()
    const { rerender } = render(<SupervisorBox tasks={1} onChange={onChange} />)
    expect(screen.queryByText(/different model/)).toBeNull()
    await userEvent.click(screen.getByRole('checkbox'))
    expect(onChange).toHaveBeenCalledWith({ agent: 'claude' })
    rerender(<SupervisorBox value={{ agent: 'claude' }} tasks={1} onChange={onChange} />)
    expect(screen.getByText(/different model than the one that did the work/)).toBeTruthy()
  })
})

describe('MCP servers as rows', () => {
  it('keeps addresses, quoting and what the form does not show', () => {
    expect(words(`a "b c" 'd e' f`)).toEqual(['a', 'b c', 'd e', 'f'])
    const rows = toRows('{"w":{"url":"https://x","headers":{"A":"${T}"}},"c":{"command":"node","args":["my file.js"]}}')!
    expect(JSON.parse(fromRows(rows)).mcpServers).toEqual({ w: { type: 'http', url: 'https://x', headers: { A: '${T}' } }, c: { command: 'node', args: ['my file.js'] } })
    expect(toRows('{')).toBeNull()
    expect(toRows('')).toEqual([])
    expect(fromRows([{ name: '', target: '', rest: {} }])).toBe('')
    expect(() => fromRows([{ name: 'a', target: 'x', rest: {} }, { name: 'a', target: 'y', rest: {} }])).toThrow('two are called')
    expect(() => fromRows([{ name: '', target: 'x', rest: {} }])).toThrow('a name')
  })
})

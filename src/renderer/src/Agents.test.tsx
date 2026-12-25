// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { AgentHubView, AgentRun } from '../../shared/agents'
import { AgentRuns } from './AgentRuns'
import { Agents } from './Agents'
import { stubApi } from './test/dom'

const empty: AgentHubView = { agents: [], backupTeams: [{ id: 't1', name: 'Acme', why: 'one shared key' }] }

describe('Tools → Agents', () => {
  it('saves a new agent only on Save, with read-only tools and no server copy by default', async () => {
    const save = vi.fn(async () => empty)
    stubApi({ agentHub: vi.fn(async () => empty), projects: vi.fn(async () => []), models: vi.fn(async () => []), saveAgent: save })
    render(<Agents />)
    await userEvent.click(await screen.findByRole('button', { name: 'New agent' }))
    const button = screen.getByRole('button', { name: 'Save agent' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await userEvent.type(screen.getByLabelText('Name'), 'QA agent')
    await userEvent.type(screen.getByLabelText('When to use it'), 'Before done')
    await userEvent.type(screen.getByLabelText('Check 1'), 'Tests cover it')
    expect((screen.getByRole('checkbox', { name: /back it up/ }) as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText(/one shared key/)).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
    await userEvent.click(button)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ title: 'QA agent', checklist: ['Tests cover it'], tools: ['Read', 'Grep', 'Glob'] }))
  })

  it('asks its questions, then opens the draft for review without saving it', async () => {
    const draft = vi
      .fn()
      .mockResolvedValueOnce({ questions: ['Which app?'] })
      .mockResolvedValueOnce({ draft: { title: 'UX reviewer', when: 'After a screen changes', checklist: ['Focus is visible'], instructions: '', model: '', tools: ['Read'], project: null } })
    const api = stubApi({ agentHub: vi.fn(async () => empty), projects: vi.fn(async () => []), models: vi.fn(async () => []), draftAgent: draft })
    render(<Agents />)
    await userEvent.click(await screen.findByRole('button', { name: 'Draft with AI' }))
    await userEvent.type(screen.getByLabelText(/What should it do/), 'review UX')
    await userEvent.click(screen.getByRole('button', { name: 'Draft' }))
    await userEvent.type(await screen.findByLabelText('Which app?'), 'web')
    await userEvent.click(screen.getByRole('button', { name: 'Write the draft' }))
    expect(draft).toHaveBeenLastCalledWith('review UX', [{ question: 'Which app?', answer: 'web' }])
    expect(await screen.findByDisplayValue('Focus is visible')).toBeTruthy()
    expect(api.saveAgent).not.toHaveBeenCalled()
  })
})

describe('agent reports', () => {
  it('shows each item with its evidence, and says a partial run is incomplete', async () => {
    const run: AgentRun = {
      id: 'AD-1', sessionId: 's', agentId: 'a', title: 'QA agent', name: 'qa-agent', at: 0, state: 'incomplete',
      checklist: ['Tests cover it', 'Errors handled'],
      results: [{ item: 'Tests cover it', status: 'passed', note: 'a.test.ts' }, { item: 'Errors handled', status: 'not_checked', note: 'no access' }]
    }
    stubApi({ agentRuns: vi.fn(async () => [run]) })
    render(<AgentRuns sessionId="s" />)
    const head = await screen.findByRole('button', { name: /QA agent/ })
    expect(head.textContent).toContain('Incomplete · 1 passed, 1 not checked of 2')
    await userEvent.click(head)
    const region = screen.getByRole('region', { name: 'Agent reports' })
    expect(within(region).getByText('no access')).toBeTruthy()
    await waitFor(() => expect(region.textContent).toContain('not a'))
  })
})

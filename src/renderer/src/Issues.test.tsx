// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../../shared/types'
import { Changes } from './Changes'
import { SetupCheck } from './Setup'
import { stubApi } from './test/dom'

describe('first-run check', () => {
  it('copies a fix command, and offers no copy for a step that is not one', async () => {
    const api = stubApi({
      environment: vi.fn(async () => [
        { id: 'git', label: 'git', ok: false, required: true, fix: 'Install git: https://git-scm.com/downloads' },
        { id: 'claude', label: 'Claude Code (not signed in)', ok: false, required: false, fix: 'claude auth login', command: true }
      ]),
      copy: vi.fn(async () => {})
    })
    render(<SetupCheck />)
    await userEvent.click(await screen.findByRole('button', { name: 'Copy the command for Claude Code (not signed in)' }))
    expect(api.copy).toHaveBeenCalledWith('claude auth login')
    expect(screen.getByText('Copied')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy the command for git' })).toBeNull()
  })
})

describe('Changes tab', () => {
  it('selects and opens every file at once', async () => {
    const files = ['a.ts', 'b.ts'].map((path) => ({ path, status: 'M', uncommitted: true }))
    stubApi({ diff: vi.fn(async () => ({ files, patch: '' })) })
    render(<Changes session={{ id: 's', status: 'waiting', baseBranch: 'main' } as Session} onError={() => {}} />)
    const button = (name: string) => screen.getByRole('button', { name })
    await userEvent.click(await screen.findByRole('button', { name: 'Select none' }))
    expect(screen.getAllByRole('checkbox').map((c) => (c as HTMLInputElement).checked)).toEqual([false, false])
    await userEvent.click(button('Select all'))
    expect(screen.getAllByRole('checkbox').map((c) => (c as HTMLInputElement).checked)).toEqual([true, true])
    await userEvent.click(button('Collapse all'))
    expect(screen.queryAllByText('No text to show.')).toHaveLength(0)
    await userEvent.click(button('Expand all'))
    expect(screen.getAllByText('No text to show.')).toHaveLength(2)
  })
})

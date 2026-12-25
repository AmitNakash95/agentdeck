// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../shared/types'
import { AddTasks } from './AddTasks'
import { stubApi } from './test/dom'

const projects = [{ path: '/code/app', name: 'app', key: 'github.com/acme/app', published: true }]
const open = () => {
  const api = stubApi({ models: vi.fn(() => Promise.resolve(['opus', 'sonnet'])), queueAdd: vi.fn(() => Promise.resolve()), setSettings: vi.fn(() => Promise.resolve()) })
  const onClose = vi.fn()
  const onDone = vi.fn()
  render(<AddTasks projects={projects} teams={[]} settings={{ ...DEFAULT_SETTINGS, maxParallel: 1 }} onProjects={() => {}} onClose={onClose} onDone={onDone} />)
  return { api, onClose, onDone }
}

describe('Add tasks', () => {
  it('cancels without queuing or changing anything', async () => {
    const { api, onClose } = open()
    await userEvent.type(screen.getByLabelText(/^Tasks/), 'Fix it')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(api.queueAdd).not.toHaveBeenCalled()
    expect(api.setSettings).not.toHaveBeenCalled()
  })

  it('asks how many only when run in parallel is ticked', async () => {
    const { api } = open()
    expect(screen.queryByLabelText('At once')).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: /Run in parallel/ }))
    expect(screen.getByLabelText('At once')).toBeTruthy()
    await userEvent.click(screen.getByRole('checkbox', { name: /Run in parallel/ }))
    await userEvent.type(screen.getByLabelText(/^Tasks/), 'Fix it')
    await userEvent.click(screen.getByRole('button', { name: /^Queue / }))
    expect(api.setSettings).toHaveBeenCalledWith({ maxParallel: 1, queueTokenBudget: 0 })
  })

  it('queues each line with the chosen model', async () => {
    const { api, onDone } = open()
    await screen.findByRole('option', { name: 'opus' })
    await userEvent.selectOptions(screen.getByLabelText('Model'), 'opus')
    await userEvent.type(screen.getByLabelText(/^Tasks/), 'One{Enter}Two')
    await userEvent.click(screen.getByRole('button', { name: /^Queue / }))
    expect(api.queueAdd).toHaveBeenCalledWith(['One', 'Two'].map((l) => ({ repo: '/code/app', agent: 'claude', model: 'opus', title: l, prompt: l })))
    expect(onDone).toHaveBeenCalled()
  })
})

describe('Add tasks keeps what you typed', () => {
  it('stays open on a click outside once there are tasks', async () => {
    const { onClose } = open()
    await userEvent.type(screen.getByLabelText(/^Tasks/), 'Fix it')
    await userEvent.click(document.querySelector('.modal-bg')!)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes only the new-project row on Escape there', async () => {
    const { onClose } = open()
    await userEvent.click(screen.getByRole('button', { name: 'New…' }))
    await userEvent.type(screen.getByLabelText('New project name'), 'x{Escape}')
    expect(screen.queryByLabelText('New project name')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})

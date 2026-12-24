// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CloneBox } from './CloneBox'
import { stubApi } from './test/dom'

const ready = () => Promise.resolve({ state: 'ready' as const, login: 'dana', name: 'Dana', avatar: '' })
const repos = () => Promise.resolve([{ name: 'acme/app', private: true, description: '' }, { name: 'acme/site', private: false, description: '' }])

describe('Clone from GitHub', () => {
  it('explains how to connect, and checks again', async () => {
    const githubStatus = vi.fn().mockResolvedValueOnce({ state: 'no-cli' }).mockResolvedValue({ state: 'signed-out' })
    stubApi({ githubStatus })
    render(<CloneBox onCloned={() => {}} />)
    expect(await screen.findByText(/Install the GitHub CLI/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText(/To connect GitHub/)).toBeTruthy()
    expect(githubStatus).toHaveBeenLastCalledWith(true)
  })

  it('searches your repositories and clones the one you pick', async () => {
    const api = stubApi({ githubStatus: vi.fn(ready), githubRepos: vi.fn(repos), githubClone: vi.fn(() => Promise.resolve('/code/app')) })
    const onCloned = vi.fn()
    render(<CloneBox onCloned={onCloned} />)
    await screen.findByRole('button', { name: /acme\/site/ })
    await userEvent.type(screen.getByLabelText('Search your repositories'), 'app{Enter}')
    expect(screen.queryByRole('button', { name: /acme\/site/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /acme\/app/ }))
    expect(api.githubClone).toHaveBeenCalledWith('acme/app')
    expect(onCloned).toHaveBeenCalledWith('/code/app')
  })

  it('clones any owner/name, and says why when it cannot', async () => {
    stubApi({ githubStatus: vi.fn(ready), githubRepos: vi.fn(repos), githubClone: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'github:clone': Error: not found"))) })
    render(<CloneBox onCloned={() => {}} />)
    await userEvent.type(await screen.findByLabelText('Search your repositories'), 'other/tool')
    await userEvent.click(screen.getByRole('button', { name: 'Clone other/tool' }))
    expect((await screen.findByRole('alert')).textContent).toBe('not found')
  })
})

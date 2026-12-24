// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GithubStatus } from '../../shared/types'
import { GithubSection } from './GithubSection'
import { stubApi } from './test/dom'

afterEach(cleanup)

describe('GitHub in Settings', () => {
  it('says who you are, or how to sign in, and checks again', async () => {
    let status: GithubStatus = { state: 'signed-out' }
    stubApi({ githubStatus: vi.fn(() => Promise.resolve(status)) })
    render(<GithubSection />)
    expect(await screen.findByText('Not signed in')).toBeTruthy()
    status = { state: 'ready', login: 'sample', name: 'Sample', avatar: '' }
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText('Connected as Sample (sample)')).toBeTruthy()
    status = { state: 'no-cli' }
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText('The GitHub CLI is not installed')).toBeTruthy()
  })
})

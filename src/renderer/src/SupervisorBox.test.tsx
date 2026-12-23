// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupervisorConfig } from '../../shared/sharedqueue'
import { SupervisorBox } from './SupervisorBox'

afterEach(cleanup)

describe('supervising agent choice', () => {
  it('is off until ticked, then picks a provider and a model', async () => {
    Object.assign(window, { api: { models: async () => ['haiku'] } })
    const picked = vi.fn()
    const Holder = () => {
      const [value, set] = useState<SupervisorConfig>()
      return <SupervisorBox value={value} tasks={3} onChange={(v) => (picked(v), set(v))} />
    }
    render(<Holder />)
    expect(screen.queryByLabelText('Supervisor')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox'))
    await screen.findByRole('option', { name: 'haiku' })
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'haiku' } })
    expect(picked).toHaveBeenLastCalledWith({ agent: 'claude', model: 'haiku' })
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Supervisor'), { target: { value: 'ollama' } })
    expect(picked).toHaveBeenLastCalledWith({ agent: 'ollama' })
    fireEvent.click(screen.getByRole('checkbox'))
    expect(picked).toHaveBeenLastCalledWith(undefined)
  })
})

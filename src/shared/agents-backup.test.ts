import { describe, expect, it } from 'vitest'
import { cleanAgent } from './agents'
import { readBackup, writeBackup } from './lessons'

const agent = cleanAgent({ id: 'a1', title: 'QA --> agent', when: 'Before done', checklist: ['## Decisions <!-- decisions -->', 'two'], tools: ['Read'], backupTeam: 't1' })

describe('your agents in a backup', () => {
  it('come back as they were, with the server copy switched off', () => {
    const text = writeBackup({ exportedAt: '2026-01-01T00:00:00.000Z', teams: [], agents: [agent] })
    const { backupTeam: _, ...want } = agent
    expect(readBackup(text).agents).toEqual([want])
  })

  it('are cleaned again, and a broken one is left out', () => {
    const text = `${writeBackup({ exportedAt: 'x', teams: [], agents: [{ ...agent, instructions: 'see !`id`' }] })}\n<!-- agent {nope} -->\n<!-- agent {"title":""} -->`
    expect(readBackup(text).agents).toHaveLength(1)
    expect(readBackup(text).agents![0].instructions).toBe('see `id`')
  })
})

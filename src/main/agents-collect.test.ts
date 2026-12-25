import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanAgent } from '../shared/agents'
import { writeBackup } from '../shared/lessons'
import { collect, preview, setAgentSource } from './backup'
import { Teams } from './team/registry'

describe('backups of your agents', () => {
  it('include them, and list them before an import', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agentdeck-agbk-'))
    const agent = cleanAgent({ id: 'a1', title: 'QA', when: 'Before done', checklist: ['one', 'two'] })
    setAgentSource(() => [agent])
    const backup = await collect(new Teams(home))
    expect(backup.agents).toEqual([agent])
    writeFileSync(join(home, 'b.md'), writeBackup(backup))
    expect(preview(join(home, 'b.md')).agents).toEqual([{ id: 'a1', title: 'QA', when: 'Before done', items: 2 }])
    setAgentSource(() => [])
    expect((await collect(new Teams(home))).agents).toBeUndefined()
  })
})

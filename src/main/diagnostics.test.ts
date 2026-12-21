import { describe, expect, it } from 'vitest'
import { diagnosticsText, type DiagInfo } from './diagnostics'

const info: DiagInfo = {
  app: '0.1.0', electron: '45.8.2', chrome: '150.0', node: '22.24.0', platform: 'darwin', arch: 'arm64',
  tools: { git: true, claude: true, codex: false }, sessions: 3,
  teams: [{ backend: 'selfhosted', ok: true, pending: 0 }, { backend: 'cloud', ok: false, pending: 2 }],
  update: { mode: 'manual', state: 'idle' }, look: 'sage', theme: 'dark', knowledge: true
}

describe('diagnosticsText', () => {
  it('lists versions, tools, teams and updates', () => {
    const t = diagnosticsText(info)
    expect(t).toContain('AgentDeck 0.1.0')
    expect(t).toContain('Tools on PATH: git yes, claude yes, codex no')
    expect(t).toContain('selfhosted ok; cloud error (2 waiting to upload)')
    expect(t).toContain('Appearance: sage, dark')
    expect(t).toContain('Knowledge vault: on')
  })
  it('says none when there is no team, and carries nothing personal', () => {
    const t = diagnosticsText({ ...info, teams: [], knowledge: false })
    expect(t).toContain('Teams: none')
    expect(t).toContain('Knowledge vault: off')
    expect(t).not.toMatch(/\/Users\/|https?:|adk1_/)
  })
})

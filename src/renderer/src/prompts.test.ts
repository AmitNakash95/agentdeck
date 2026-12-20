import { describe, expect, it } from 'vitest'
import { teamSetupPrompt } from './prompts'

describe('teamSetupPrompt', () => {
  it('points the assistant at this install and keeps the safety rules', () => {
    const p = teamSetupPrompt('/Users/dana/.agentdeck/kit', 'Dana', 'darwin')
    expect(p).toContain('/Users/dana/.agentdeck/kit')
    expect(p).toContain('My name in the team: Dana')
    for (const script of ['server/setup.sh', 'deploy/railway/deploy.sh', 'deploy/gcp/deploy.sh', 'deploy/aws/deploy.sh', 'supabase/schema.sql'])
      expect(p).toContain(script)
    expect(p).toMatch(/wait for my yes/)
    expect(p).toMatch(/Do not paste the code or any token/)
  })

  it('sends Windows users to a bash shell for the deploy scripts', () => {
    expect(teamSetupPrompt('C:\\kit', '', 'win32')).toContain('WSL or Git Bash')
    expect(teamSetupPrompt('C:\\kit', '', 'win32')).toContain('(ask me)')
  })
})

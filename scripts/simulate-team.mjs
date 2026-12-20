// Bundles scripts/simulate-team.ts and runs it under Electron's Node (the session engine uses node-pty).
import { build } from 'rolldown'
import { execFileSync } from 'node:child_process'
import electron from 'electron'

await build({
  input: 'scripts/simulate-team.ts',
  platform: 'node',
  external: ['node-pty', /^node:/],
  output: { file: 'out/simulate-team.mjs', format: 'esm', codeSplitting: false }
})
execFileSync(electron, ['out/simulate-team.mjs'], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })

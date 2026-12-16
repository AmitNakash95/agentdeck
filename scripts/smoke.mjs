// Bundles scripts/smoke.ts and runs it under Electron's Node.
import { build } from 'rolldown'
import { execFileSync } from 'node:child_process'
import electron from 'electron'

await build({
  input: 'scripts/smoke.ts',
  platform: 'node',
  external: ['node-pty', /^node:/],
  output: { file: 'out/smoke.mjs', format: 'esm', codeSplitting: false }
})
execFileSync(electron, ['out/smoke.mjs'], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })

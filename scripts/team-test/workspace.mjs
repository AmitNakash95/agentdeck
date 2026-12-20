// Runs the workspace checks against a running team server: node scripts/team-test/workspace.mjs <url> <owner token>
import { build } from 'rolldown'
import { execFileSync } from 'node:child_process'

await build({
  input: 'scripts/team-test/workspace.run.ts',
  platform: 'node',
  external: [/^node:/],
  output: { file: 'scripts/team-test/.workspace.mjs', format: 'esm', codeSplitting: false }
})
execFileSync(process.execPath, ['scripts/team-test/.workspace.mjs', ...process.argv.slice(2)], { stdio: 'inherit' })

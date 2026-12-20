// Bundles scripts/team-test/run.ts and runs it with Node (no native modules needed).
import { build } from 'rolldown'
import { execFileSync } from 'node:child_process'

await build({
  input: 'scripts/team-test/run.ts',
  platform: 'node',
  external: [/^node:/],
  output: { file: 'scripts/team-test/.out.mjs', format: 'esm', codeSplitting: false }
})
execFileSync(process.execPath, ['scripts/team-test/.out.mjs'], { stdio: 'inherit' })

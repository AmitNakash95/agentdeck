import { workspaceChecks } from './workspace'

let failed = 0
const [url, owner] = process.argv.slice(2)
await workspaceChecks(url, owner, (cond, msg) => {
  console.log(cond ? 'ok  ' : 'FAIL', msg)
  if (!cond) failed++
})
console.log(failed ? `\n${failed} failed` : '\nworkspace checks passed')
process.exit(failed ? 1 : 0)

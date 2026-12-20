// macOS shows the development app as "Electron" in the menu bar and Dock: those come from the Electron.app bundle in
// node_modules, not from our code. Rename that local copy to AgentDeck (and re-sign it ad hoc so macOS still runs it).
// Runs after npm install and before `npm run dev` / `npm start` (so a skipped or interrupted install is repaired); does nothing on other systems or in a packaged build (electron-builder names those).
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

if (process.platform !== 'darwin') process.exit(0)
const require = createRequire(import.meta.url)
const electronDir = dirname(require.resolve('electron'))
const bundle = join(electronDir, 'dist', 'Electron.app')
const plist = join(bundle, 'Contents', 'Info.plist')
// npm may skip Electron's own install step (its binary is downloaded there), or it may not have run yet: fetch it now,
// otherwise there is nothing to rename and the app would say "Electron".
if (!existsSync(plist)) {
  try {
    execFileSync(process.execPath, [join(electronDir, 'install.js')], { stdio: 'inherit' })
  } catch {
    console.warn('Could not download Electron yet; the development app will keep its name until `npm run rename-dev-app` succeeds')
  }
}
if (!existsSync(plist)) process.exit(0)
const read = (key) => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist]).toString().trim()
if (read('CFBundleName') === 'AgentDeck' && read('CFBundleDisplayName') === 'AgentDeck') process.exit(0)
for (const key of ['CFBundleName', 'CFBundleDisplayName']) execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} AgentDeck`, plist])
try {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'ignore' })
} catch {
  /* unsigned is fine on Intel Macs */
}
console.log('Development app renamed to AgentDeck')

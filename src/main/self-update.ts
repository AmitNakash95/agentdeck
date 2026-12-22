import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * Updating where electron-updater cannot. An unsigned macOS app is swapped by a small script after it quits (what the
 * app downloads itself carries no quarantine flag, so Gatekeeper does not ask again); a .deb is handed to the system's
 * installer. Both are checked against the sha512 the release lists first. That proves the file is the one the release
 * names, not who made the release: without a signing certificate, whoever can publish a release is trusted.
 */
export const APP_ID = 'dev.agentdeck.app'
export const DOWNLOADS = 'https://github.com/AmitNakash95/agentdeck/releases/download'

export interface ReleaseFile {
  url: string
  sha512: string
}

/** The file of a release for this computer: the zip of this Mac's chip, or the .deb. */
export function pickFile(files: ReleaseFile[], kind: 'mac' | 'deb', arch: string): ReleaseFile | undefined {
  // Only a plain file name: a feed cannot point anywhere else.
  const plain = files.filter((f) => /^[\w.-]+$/.test(f.url) && f.sha512)
  return kind === 'deb' ? plain.find((f) => f.url.endsWith('.deb')) : plain.find((f) => f.url.endsWith('.zip') && f.url.includes(arch))
}

/** The .app a program runs from, when it can be replaced there: not a disk image, not a quarantined copy, writable. */
export function replaceableBundle(exe: string): string | null {
  const bundle = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe)?.[1]
  if (!bundle || bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return null
  try {
    accessSync(dirname(bundle), constants.W_OK)
    accessSync(bundle, constants.W_OK)
    return bundle
  } catch {
    return null
  }
}

/** Downloads one release file into `dir` and keeps it only if its sha512 is the one listed. */
export async function downloadFile(version: string, file: ReleaseFile, dir: string, onPercent: (n: number) => void, get: typeof fetch = fetch): Promise<string> {
  const res = await get(`${DOWNLOADS}/v${encodeURIComponent(version)}/${file.url}`)
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}).`)
  const total = Number(res.headers.get('content-length')) || 0
  const hash = createHash('sha512')
  const chunks: Uint8Array[] = []
  let got = 0
  let shown = -1
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk)
    chunks.push(chunk)
    got += chunk.length
    const percent = total ? Math.floor((got / total) * 100) : 0
    if (percent !== shown) onPercent((shown = percent))
  }
  if (hash.digest('base64') !== file.sha512) throw new Error('sha512 checksum mismatch')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, file.url)
  writeFileSync(path, Buffer.concat(chunks))
  return path
}

/** Unpacks the app from the zip and checks it is an intact AgentDeck. Returns the new .app's path. */
export async function unpackMac(zip: string, exec: typeof run = run): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'agentdeck-update-'))
  await exec('ditto', ['-x', '-k', zip, dir])
  const bundle = join(dir, 'AgentDeck.app')
  await exec('codesign', ['--verify', '--deep', '--strict', bundle])
  const { stdout } = await exec('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(bundle, 'Contents', 'Info.plist')])
  if (String(stdout).trim() !== APP_ID) {
    rmSync(dir, { recursive: true, force: true })
    throw new Error('The download is not AgentDeck.')
  }
  return bundle
}

/** Waits for the app to quit, puts the new one in its place (the old one back if that fails), and opens it. */
export const SWAP_SCRIPT = `pid=$1; new=$2; app=$3; old="$app.previous"
i=0
while kill -0 "$pid" 2>/dev/null; do i=$((i+1)); [ $i -gt 300 ] && exit 1; sleep 0.2; done
rm -rf "$old"
mv "$app" "$old" || exit 1
if mv "$new" "$app"; then rm -rf "$old"; else rm -rf "$app"; mv "$old" "$app"; fi
"\${OPEN:-open}" "$app"
`

export function swapAfterQuit(newBundle: string, bundle: string, pid = process.pid): void {
  spawn('/bin/sh', ['-c', SWAP_SCRIPT, 'agentdeck-update', String(pid), newBundle, bundle], { detached: true, stdio: 'ignore' }).unref()
}

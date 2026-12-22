import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * Copies a built MCP server, with the shared chunks it requires (`chunks/` next to it), out of the app bundle into
 * `dir`, where a plain `node` can read them. Returns the script's new path, or null when the build has none.
 */
export function installMcpScript(script: string, dir: string): string | null {
  const copy = (from: string, to: string): void => {
    const source = readFileSync(from)
    try {
      if (readFileSync(to).equals(source)) return
    } catch {
      /* not there yet */
    }
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, source)
  }
  const dest = join(dir, basename(script))
  try {
    copy(script, dest)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
  const chunks = join(dirname(script), 'chunks')
  let names: string[] = []
  try {
    names = readdirSync(chunks)
  } catch {
    /* a build without shared chunks */
  }
  for (const name of names) if (name.endsWith('.js')) copy(join(chunks, name), join(dir, 'chunks', name))
  return dest
}

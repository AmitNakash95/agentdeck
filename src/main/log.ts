import { closeSync, fstatSync, mkdirSync, openSync, renameSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { redact } from './tools/template'

const MAX_BYTES = 1_000_000

/** Errors go to <home>/logs/agentdeck.log, secrets blanked, one older file kept. Writing it never throws. */
export function logError(dir: string, kind: string, error: unknown): void {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, 'agentdeck.log')
    const text = error instanceof Error ? (error.stack ?? error.message) : String(error)
    // Sized and written through one handle, so there is no gap between the check and the write.
    let fd = openSync(file, 'a', 0o600)
    try {
      if (fstatSync(fd).size > MAX_BYTES) {
        closeSync(fd)
        renameSync(file, `${file}.1`)
        fd = openSync(file, 'a', 0o600)
      }
      writeSync(fd, `${new Date().toISOString()} ${kind}: ${redact(text).slice(0, 8000)}\n`)
    } finally {
      closeSync(fd)
    }
  } catch {
    /* a full or read-only disk must not turn an error into a crash */
  }
}

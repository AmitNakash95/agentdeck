import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { redact } from './tools/template'

const MAX_BYTES = 1_000_000

/** Errors go to <home>/logs/agentdeck.log, secrets blanked, one older file kept. Writing it never throws. */
export function logError(dir: string, kind: string, error: unknown): void {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, 'agentdeck.log')
    try {
      if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`)
    } catch {
      /* no log yet */
    }
    const text = error instanceof Error ? (error.stack ?? error.message) : String(error)
    appendFileSync(file, `${new Date().toISOString()} ${kind}: ${redact(text).slice(0, 8000)}\n`, { mode: 0o600 })
  } catch {
    /* a full or read-only disk must not turn an error into a crash */
  }
}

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
    // Opened once: the line is written, then the size read from the same handle. A full log is moved aside afterwards.
    const fd = openSync(file, 'a', 0o600)
    let full = false
    try {
      writeSync(fd, `${new Date().toISOString()} ${kind}: ${redact(text).slice(0, 8000)}\n`)
      full = fstatSync(fd).size > MAX_BYTES
    } finally {
      closeSync(fd)
    }
    if (full) renameSync(file, `${file}.1`)
  } catch {
    /* a full or read-only disk must not turn an error into a crash */
  }
}

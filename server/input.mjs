// What the server does with input it does not trust, shared by the REST routes and the MCP tools.

/** Control characters, line separators and the invisible marks that reorder text on screen. */
const UNPRINTABLE = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu

/**
 * A name, title or branch as one line. These are listed to people and to other agents, where a line break would let one
 * member write what reads as a heading or an instruction of its own.
 */
export const oneLine = (s) => String(s).replace(UNPRINTABLE, ' ').trim()

/** The request's address, or null when it is not one (`GET //[` must answer 400, not stop the server). */
export function requestUrl(raw) {
  try {
    return new URL(raw, 'http://x')
  } catch {
    return null
  }
}

/** A value the database cannot store (a date it cannot read, a NUL byte, a bad id): Postgres error class 22. */
export const badValue = (e) => typeof e?.code === 'string' && e.code.startsWith('22')

/** Whether two of these file paths land on the same place: the same name in another case, or a file that is also a folder. */
export function pathsClash(paths) {
  const lower = paths.map((p) => p.toLowerCase())
  if (new Set(lower).size !== lower.length) return true
  return lower.some((p) => lower.some((q) => q.startsWith(`${p}/`)))
}

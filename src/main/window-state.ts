import { readFileSync, writeFileSync } from 'node:fs'

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}
export interface WindowState {
  bounds?: Bounds
  maximized?: boolean
}

/** The last window size and place, kept only while enough of it is still on a connected display to grab. */
export function loadWindowState(file: string, displays: Bounds[]): WindowState {
  try {
    const { bounds: b, maximized } = JSON.parse(readFileSync(file, 'utf8')) as WindowState
    if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return {}
    const visible = displays.some((d) => Math.min(b.x + b.width, d.x + d.width) - Math.max(b.x, d.x) >= 200 && b.y >= d.y - 10 && b.y <= d.y + d.height - 100)
    return visible ? { bounds: b, maximized: maximized === true } : { maximized: maximized === true }
  } catch {
    return {}
  }
}

export function saveWindowState(file: string, state: WindowState): void {
  try {
    writeFileSync(file, JSON.stringify(state))
  } catch {
    /* not worth an error on the way out */
  }
}

import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'

/** One xterm per session, kept alive while you switch between sessions. */
interface Entry {
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  ready: boolean
}

const entries = new Map<string, Entry>()

const DARK = { background: '#0b0e15', foreground: '#d8dee9', cursor: '#d8dee9', selectionBackground: '#3b4252' }
/** ANSI colors chosen to stay readable on white (the defaults make yellow and white text vanish). */
const LIGHT = {
  background: '#fbfcfd',
  foreground: '#1f2633',
  cursor: '#1f2633',
  cursorAccent: '#fbfcfd',
  selectionBackground: '#c9d8f5',
  black: '#1f2633',
  red: '#c4302b',
  green: '#1a7f37',
  yellow: '#9a6700',
  blue: '#0b5cd5',
  magenta: '#8250df',
  cyan: '#1b7c83',
  white: '#6e7781',
  brightBlack: '#57606a',
  brightRed: '#a40e26',
  brightGreen: '#116329',
  brightYellow: '#7d4e00',
  brightBlue: '#0550ae',
  brightMagenta: '#6639ba',
  brightCyan: '#136061',
  brightWhite: '#8c959f'
}
let theme = DARK

/** Switches every terminal, open or not yet created, to the light or dark palette. */
export function setTerminalTheme(light: boolean, background?: string): void {
  const base = light ? LIGHT : DARK
  // A quiet look gives the terminal its own background, so it sits flush with the panels around it.
  theme = background ? { ...base, background, ...(light ? { cursorAccent: background } : {}) } : base
  for (const e of entries.values()) e.term.options.theme = theme
}

window.api.onData((id, data) => {
  const e = entries.get(id)
  if (e?.ready) e.term.write(data)
})

export function getTerminal(id: string): Entry {
  let e = entries.get(id)
  if (e) return e
  const el = document.createElement('div')
  el.className = 'term'
  const term = new Terminal({
    fontFamily: 'SF Mono, Menlo, monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 20_000,
    allowProposedApi: true,
    theme
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(el)
  term.onData((data) => window.api.write(id, data))
  term.onResize(({ cols, rows }) => window.api.resize(id, cols, rows))
  e = { term, fit, el, ready: false }
  entries.set(id, e)
  const entry = e
  // The backlog already contains anything that arrived while we waited, so start live writes after it.
  void window.api.backlog(id).then((text) => {
    term.write(text)
    entry.ready = true
  })
  return e
}

export function disposeTerminal(id: string): void {
  entries.get(id)?.term.dispose()
  entries.delete(id)
}

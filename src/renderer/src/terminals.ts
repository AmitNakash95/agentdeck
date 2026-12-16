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
    theme: { background: '#0f1115', foreground: '#d8dee9', selectionBackground: '#3b4252' }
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

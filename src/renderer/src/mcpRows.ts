/** The MCP servers of a profile as the form's rows, and back. What the form does not show (env, headers…) is kept. */
export interface McpRow {
  name: string
  /** A command with its arguments, or an address. */
  target: string
  rest: Record<string, unknown>
}

/** Splits a command line into words; "double" and 'single' quotes keep spaces together. */
export function words(line: string): string[] {
  return [...line.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : (m[2] ?? m[3])))
}

const quoted = (w: string) => (/^[^\s"']+$/.test(w) ? w : `"${w.replace(/["\\]/g, '\\$&')}"`)

/** null: the text is not something the form can show (broken JSON): edit it as JSON. */
export function toRows(json: string): McpRow[] | null {
  if (!json.trim()) return []
  try {
    const data = JSON.parse(json) as { mcpServers?: unknown }
    const servers = (data.mcpServers ?? data) as Record<string, Record<string, unknown>>
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return null
    return Object.entries(servers).map(([name, server]) => {
      const { command, args, url, ...rest } = server ?? {}
      const target = typeof url === 'string' ? url : [command, ...(Array.isArray(args) ? args : [])].filter((w) => typeof w === 'string').map((w) => quoted(w as string)).join(' ')
      return { name, target, rest }
    })
  } catch {
    return null
  }
}

export function fromRows(rows: McpRow[]): string {
  const used = rows.filter((r) => r.name.trim() || r.target.trim())
  if (!used.length) return ''
  const names = new Set<string>()
  const servers = used.map((r) => {
    const name = r.name.trim()
    const target = r.target.trim()
    if (!name || !target) throw new Error(`MCP servers: give ${name ? `"${name}" a command or an address` : `the server "${target}" a name`}.`)
    if (names.has(name)) throw new Error(`MCP servers: two are called "${name}".`)
    names.add(name)
    if (/^https?:\/\//i.test(target)) return [name, { type: 'http', ...r.rest, url: target }]
    const [command, ...args] = words(target)
    const { type: _, ...rest } = r.rest
    return [name, { ...rest, command, ...(args.length && { args }) }]
  })
  return JSON.stringify({ mcpServers: Object.fromEntries(servers) }, null, 2)
}

/**
 * What to paste into a bug report: versions, which tools are installed and the state of teams and updates.
 * Never paths, names, addresses, tokens, repository names or anything a person typed.
 */
export interface DiagInfo {
  app: string
  electron: string
  chrome: string
  node: string
  platform: string
  arch: string
  /** Command name → found on PATH. */
  tools: Record<string, boolean>
  sessions: number
  teams: { backend: string; ok: boolean; pending: number }[]
  update: { mode: string; state: string }
  look: string
  theme: string
  knowledge: boolean
}

export function diagnosticsText(i: DiagInfo): string {
  const tools = Object.entries(i.tools).map(([k, v]) => `${k} ${v ? 'yes' : 'no'}`).join(', ')
  const teams = i.teams.length ? i.teams.map((t) => `${t.backend} ${t.ok ? 'ok' : 'error'}${t.pending ? ` (${t.pending} waiting to upload)` : ''}`).join('; ') : 'none'
  return [
    `AgentDeck ${i.app}`,
    `Electron ${i.electron} · Chrome ${i.chrome} · Node ${i.node}`,
    `${i.platform} ${i.arch}`,
    `Tools on PATH: ${tools}`,
    `Sessions: ${i.sessions}`,
    `Teams: ${teams}`,
    `Updates: ${i.update.mode}, ${i.update.state}`,
    `Appearance: ${i.look}, ${i.theme}`,
    `Knowledge vault: ${i.knowledge ? 'on' : 'off'}`
  ].join('\n')
}

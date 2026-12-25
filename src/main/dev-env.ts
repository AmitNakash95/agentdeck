/**
 * Switches for developing AgentDeck. A packaged app ignores them: whatever can set its environment must not be able to
 * load its own page into the window or script it.
 */
export const devEnv = (name: 'ELECTRON_RENDERER_URL' | 'AGENTDECK_SCREENSHOT' | 'AGENTDECK_IMPORT_FILE', packaged: boolean): string | undefined =>
  packaged ? undefined : process.env[name]

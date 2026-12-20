import { app } from 'electron'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './store'

/**
 * Folder with the team server, deploy scripts and Supabase schema. In development that is the project itself. An
 * installed app ships them read-only in its resources, so they are copied to ~/.agentdeck/kit (once per version),
 * where Docker Compose and Terraform can write their files next to them. The server's .env survives updates.
 */
export function kitDir(): string {
  if (!app.isPackaged) return app.getAppPath()
  const dir = join(HOME, 'kit')
  const stamp = join(dir, '.version')
  let copied = ''
  try {
    copied = readFileSync(stamp, 'utf8')
  } catch {
    /* first run */
  }
  if (copied !== app.getVersion()) {
    cpSync(join(process.resourcesPath, 'kit'), dir, { recursive: true, force: true })
    writeFileSync(stamp, app.getVersion())
  }
  return dir
}

/** The app icon, for window icons on Windows and Linux and the Dock in development. */
export function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'build', 'icon.png')
}

// Renders the app's own icons (src/renderer/src/Icon.tsx) as small black-on-clear images for native menus, which cannot
// draw SVG. Run after changing an icon used in a menu:  npx electron scripts/menu-icons.cjs
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const NAMES = ['agent', 'archive', 'bell', 'bulb', 'changes', 'check', 'copy', 'eyeOff', 'folder', 'gear', 'leave', 'overview', 'pencil', 'phone', 'play', 'plus', 'popout', 'pr', 'refresh', 'repeat', 'restart', 'split', 'stop', 'terminal', 'textLarger', 'textSize', 'textSmaller', 'ticket', 'upload', 'clock', 'list', 'users', 'tools', 'search']
const root = join(__dirname, '..')
const source = readFileSync(join(root, 'src/renderer/src/Icon.tsx'), 'utf8')
const paths = Object.fromEntries(NAMES.map((n) => [n, new RegExp(`^  ${n}: '([^']*)',?$`, 'm').exec(source)?.[1]]))

async function main() {
  const missing = NAMES.filter((n) => !paths[n])
  if (missing.length) throw new Error(`No icon named ${missing}`)
  const win = new BrowserWindow({ show: false })
  await win.loadURL('data:text/html,<p></p>')
  const images = await win.webContents.executeJavaScript(`(${(all) =>
    Object.fromEntries(
      Object.entries(all).map(([name, d]) => [
        name,
        [16, 32].map((px) => {
          const c = Object.assign(document.createElement('canvas'), { width: px, height: px })
          const g = c.getContext('2d')
          g.scale(px / 24, px / 24)
          Object.assign(g, { lineWidth: 1.8, lineCap: 'round', lineJoin: 'round', strokeStyle: '#000' })
          g.stroke(new Path2D(d))
          return c.toDataURL('image/png').split(',')[1]
        })
      ])
    )})(${JSON.stringify(paths)})`)
  const rows = NAMES.map((n) => `  ${n}: ['${images[n][0]}', '${images[n][1]}']`).join(',\n')
  writeFileSync(join(root, 'src/main/menu-icons.data.ts'), `// Written by scripts/menu-icons.cjs: 16 and 32 pixel PNGs, base64.\nexport const MENU_ICONS = {\n${rows}\n} as const\n`)
}

app.whenReady().then(main).then(() => app.quit(), (e) => (console.error(e), app.exit(1)))

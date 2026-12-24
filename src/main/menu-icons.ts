import { nativeImage, nativeTheme, type NativeImage } from 'electron'
import { MENU_ICONS } from './menu-icons.data'

export type MenuIcon = keyof typeof MENU_ICONS

const made = new Map<string, NativeImage>()

/**
 * One of the app's icons for a native menu item. On macOS it is a template image, which the system tints for light, dark
 * and the highlighted row. Elsewhere it is drawn white when the system is dark.
 */
export function menuIcon(name: MenuIcon): NativeImage {
  const light = process.platform !== 'darwin' && nativeTheme.shouldUseDarkColors
  const key = `${name}${light ? ':light' : ''}`
  const known = made.get(key)
  if (known) return known
  const image = nativeImage.createEmpty()
  MENU_ICONS[name].forEach((data, i) => {
    let buffer: Buffer = Buffer.from(data, 'base64')
    if (light) {
      // Black on clear to white on clear: the color channels follow the alpha (premultiplied), which is kept.
      const bitmap = nativeImage.createFromBuffer(buffer).toBitmap()
      for (let p = 0; p < bitmap.length; p += 4) bitmap.fill(bitmap[p + 3], p, p + 3)
      buffer = nativeImage.createFromBitmap(bitmap, { width: 16 * (i + 1), height: 16 * (i + 1) }).toPNG()
    }
    image.addRepresentation({ scaleFactor: i + 1, buffer })
  })
  if (process.platform === 'darwin') image.setTemplateImage(true)
  made.set(key, image)
  return image
}

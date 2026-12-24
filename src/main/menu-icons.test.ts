import { describe, expect, it, vi } from 'vitest'

const theme = vi.hoisted(() => ({ shouldUseDarkColors: false }))
const reps: { scaleFactor: number; buffer: Buffer }[] = []
const template = vi.fn()
const white = vi.fn()

vi.mock('electron', () => ({
  nativeTheme: theme,
  nativeImage: {
    createEmpty: () => ({ addRepresentation: (r: { scaleFactor: number; buffer: Buffer }) => reps.push(r), setTemplateImage: template }),
    createFromBuffer: () => ({ toBitmap: () => Buffer.from([0, 0, 0, 128]) }),
    createFromBitmap: (b: Buffer) => (white([...b]), { toPNG: () => Buffer.from('white') })
  }
}))

const { menuIcon } = await import('./menu-icons')

describe('menu icons', () => {
  const on = (platform: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  const real = process.platform

  it('is a template image at both scales on macOS, and made once', () => {
    on('darwin')
    const image = menuIcon('bulb')
    expect(reps.map((r) => r.scaleFactor)).toEqual([1, 2])
    expect(template).toHaveBeenCalledWith(true)
    expect(menuIcon('bulb')).toBe(image)
    on(real)
  })

  it('is drawn white on a dark Windows or Linux menu, keeping its shape', () => {
    on('linux')
    theme.shouldUseDarkColors = true
    menuIcon('gear')
    expect(white).toHaveBeenCalledWith([128, 128, 128, 128])
    on(real)
  })
})

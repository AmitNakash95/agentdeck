import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Component tests run in jsdom (add `// @vitest-environment jsdom` to the test file). Each starts clean.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** window.api as the preload script provides it: every method resolves to nothing unless a test says otherwise. */
export function stubApi(overrides: Record<string, unknown> = {}): Record<string, ReturnType<typeof vi.fn>> {
  const calls: Record<string, ReturnType<typeof vi.fn>> = {}
  const api = new Proxy(
    { platform: 'darwin', ...overrides },
    {
      get(target, prop: string) {
        if (prop in target) {
          const v = (target as Record<string, unknown>)[prop]
          return v
        }
        return (calls[prop] ??= vi.fn(() => Promise.resolve(undefined)))
      }
    }
  )
  for (const [k, v] of Object.entries(overrides)) if (typeof v === 'function' && 'mock' in v) calls[k] = v as ReturnType<typeof vi.fn>
  ;(window as unknown as { api: unknown }).api = api
  return new Proxy(calls, { get: (t, p: string) => (t[p] ??= vi.fn(() => Promise.resolve(undefined))) })
}

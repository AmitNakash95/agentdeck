import { useEffect, useState } from 'react'

const KEY = 'agentdeck.sidebar'
export const SIDEBAR = { min: 220, max: 480, standard: 264 }
const clamp = (w: number) => Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, w || SIDEBAR.standard)))

/** The sidebar's width, remembered on this computer. */
export function useSidebarWidth(): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(KEY))))
  useEffect(() => localStorage.setItem(KEY, String(width)), [width])
  return [width, (w) => setWidth(clamp(w))]
}

/** The sidebar's right edge: drag it, use the arrow keys, or double-click for the standard width. */
export function Resizer({ width, onWidth }: { width: number; onWidth: (w: number) => void }) {
  return (
    <div
      className="resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width"
      aria-valuemin={SIDEBAR.min}
      aria-valuemax={SIDEBAR.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize; double-click to reset"
      style={{ left: width + 8 }}
      onPointerDown={(e) => (e.preventDefault(), e.currentTarget.setPointerCapture(e.pointerId))}
      // The app has 10px of padding before the sidebar.
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && onWidth(e.clientX - 14)}
      onDoubleClick={() => onWidth(SIDEBAR.standard)}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0
        if (step) (e.preventDefault(), onWidth(width + step))
      }}
    />
  )
}

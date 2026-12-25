/**
 * Arrow keys where a keyboard user expects them: across a tab bar or a segmented control (which also chooses), and up
 * and down the sidebar's sessions (which only moves). Home and End go to the ends.
 */
export function arrowKeys(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !(e.target instanceof HTMLElement)) return
  const at = e.target
  const tabs = at.matches('[role=tab], [role=radio], .view-switch button')
  const group = tabs ? at.closest('[role=tablist], [role=radiogroup], .view-switch') : at.matches('.tree button') ? at.closest('.tree') : null
  if (!group) return
  const items = [...group.querySelectorAll<HTMLElement>(tabs ? 'button:not(:disabled)' : '.session:is(button), .project-head, .team-head .disclosure')]
    // Folded projects keep their rows in the page, out of sight.
    .filter((i) => tabs || !i.closest('.tree-body:not(.open)'))
  const i = items.indexOf(at)
  if (i < 0) return
  const back = e.key === 'ArrowUp' || (tabs && e.key === 'ArrowLeft')
  const forth = e.key === 'ArrowDown' || (tabs && e.key === 'ArrowRight')
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : back ? i - 1 : forth ? i + 1 : null
  if (to === null) return
  e.preventDefault()
  const next = items[tabs ? (to + items.length) % items.length : Math.max(0, Math.min(items.length - 1, to))]
  next.focus()
  // The view switch's Overview is a toggle: arriving on it must not flip it.
  if (tabs && !next.hasAttribute('aria-pressed')) next.click()
}

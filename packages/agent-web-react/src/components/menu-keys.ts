import { useEffect, type KeyboardEvent, type RefObject } from 'react'
import { activeElementOf, menuKeyTarget } from '@dudko.dev/agent-web-ui'

/**
 * A button's open menu by keyboard: the checked row (else the first) takes the focus when it opens,
 * ArrowUp / ArrowDown / Home / End move between its rows in the order they are drawn (sections
 * included), Escape closes it and gives the focus back to its button. Tab still goes from row to row.
 */
export const useMenuKeys = (
  open: boolean,
  menuRef: RefObject<HTMLDivElement | null>,
  chipRef: RefObject<HTMLButtonElement | null>,
  close: () => void,
) => {
  useEffect(() => {
    if (!open) return
    const menu = menuRef.current
    const rows = menu ? [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')] : []
    ;(rows.find((r) => r.getAttribute('aria-checked') === 'true') ?? rows[0])?.focus()
  }, [open, menuRef])
  return (e: KeyboardEvent<HTMLDivElement>) => {
    const menu = menuRef.current
    if (!menu) return
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      chipRef.current?.focus()
      return
    }
    const rows = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    const to = menuKeyTarget(
      e.key,
      // The row with the focus, as the menu's root sees it (in a shadow root the document's
      // active element is the host).
      rows.indexOf(activeElementOf(menu) as HTMLElement),
      rows.length,
    )
    if (to === undefined) return
    e.preventDefault()
    rows[to].focus()
  }
}

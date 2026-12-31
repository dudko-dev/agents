import { useRef, type ButtonHTMLAttributes } from 'react'
import { useIsoLayoutEffect } from './shared.js'

/** As the message box's own button waits (`VOICE_SETTLE_MS`). */
const SETTLES_MS = 700

/**
 * A button that says yes to something and has just appeared under a finger: for a moment it takes
 * no press of a pointer - also one begun then and let go later -, so the second tap of a double
 * one opens no microphone and allows nothing. It looks the same meanwhile, and a keyboard or a
 * screen reader is not kept waiting. For another question it needs another `key`.
 */
export const SettledButton = ({
  onClick,
  onPointerDown,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) => {
  const since = useRef(Infinity)
  const pressedAt = useRef<number | undefined>(undefined)
  useIsoLayoutEffect(() => {
    since.current = performance.now()
  }, [])
  return (
    <button
      type="button"
      {...props}
      onPointerDown={(e) => {
        pressedAt.current = performance.now()
        onPointerDown?.(e)
      }}
      onClick={(e) => {
        const began = pressedAt.current ?? performance.now()
        pressedAt.current = undefined
        // `detail` 0: no pointer made this click.
        if (e.detail !== 0 && began - since.current < SETTLES_MS) return
        onClick?.(e)
      }}
    />
  )
}

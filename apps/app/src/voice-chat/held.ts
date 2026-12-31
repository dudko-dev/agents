// A microphone held by a voice mode is work under way, like an answer: what ends the answers ends
// it too (`state/work.ts`), a move of the storage by another tab waits for it, and closing or
// reloading the page asks first.
import { useEffect, useRef } from 'react'
import { isFrozen, onFreeze } from '../state/other-tabs.ts'
import { registerWork, until } from '../state/work.ts'
import { holdAsAnswer } from '../switch/locks.ts'

export const useHeldMicrophone = (
  active: boolean,
  stop: () => void,
  onActive: (active: boolean) => void,
): void => {
  const activeRef = useRef(active)
  activeRef.current = active
  const stopRef = useRef(stop)
  stopRef.current = stop
  // Another tab deleted everything or restored a backup: the microphone is let go.
  useEffect(() => onFreeze(() => stopRef.current()), [])
  useEffect(
    () =>
      registerWork({
        working: () => activeRef.current,
        stop: async () => {
          stopRef.current()
          await until(() => !activeRef.current)
        },
      }),
    [],
  )
  useEffect(() => (active ? holdAsAnswer() : undefined), [active])

  useEffect(() => {
    onActive(active)
    if (!active) return
    const ask = (event: BeforeUnloadEvent) => {
      // A window that was replaced reloads without a question.
      if (isFrozen()) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [active, onActive])
  useEffect(() => () => onActive(false), [onActive])
}

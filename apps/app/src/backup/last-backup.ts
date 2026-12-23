import { portSide } from '../state/side.ts'
import { storageKey } from '../storage.ts'

/** When the last backup was made on this device (a time, nothing of its content). */
const KEY = storageKey('last-backup')

export const readLastBackup = (): number | undefined => {
  const ports = portSide()
  if (ports) return ports.settings.readLastBackup()
  try {
    const value = Number(localStorage.getItem(KEY))
    return Number.isFinite(value) && value > 0 ? value : undefined
  } catch {
    return undefined
  }
}

export const writeLastBackup = (at: number): void => {
  const ports = portSide()
  if (ports) return ports.settings.writeLastBackup(at)
  try {
    localStorage.setItem(KEY, String(at))
  } catch {
    /* private mode: not remembered */
  }
}

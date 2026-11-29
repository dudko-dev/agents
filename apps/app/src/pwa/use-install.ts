import { useCallback, useEffect, useState } from 'react'
import { isIosDevice, isStandalone } from './install.ts'

/** Chromium's install prompt event (not in the DOM's types). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const standaloneNow = () =>
  isStandalone(
    (q) => typeof matchMedia === 'function' && matchMedia(q).matches,
    (navigator as { standalone?: boolean }).standalone,
  )

/**
 * Installing the app: Chromium's `beforeinstallprompt` (Chrome, Edge, Android) held for the
 * Install button, gone once installed (`appinstalled`, or running standalone); on iOS Safari,
 * which has no prompt, the "Add to Home Screen" hint.
 */
export const useInstall = () => {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | undefined>()
  const [installed, setInstalled] = useState(standaloneNow)
  const ios = isIosDevice(navigator.userAgent, navigator.maxTouchPoints ?? 0)

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault()
      setDeferred(event as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setDeferred(undefined)
      setInstalled(true)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    const mq =
      typeof matchMedia === 'function' ? matchMedia('(display-mode: standalone)') : undefined
    const onMode = () => setInstalled(standaloneNow())
    mq?.addEventListener?.('change', onMode)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
      mq?.removeEventListener?.('change', onMode)
    }
  }, [])

  const install = useCallback(async () => {
    if (!deferred) return
    await deferred.prompt()
    const choice = await deferred.userChoice.catch(() => undefined)
    setDeferred(undefined)
    if (choice?.outcome === 'accepted') setInstalled(true)
  }, [deferred])

  return {
    installed,
    /** The browser offers to install: show the button. */
    canInstall: !installed && Boolean(deferred),
    /** iOS Safari, not installed: show how to add it to the Home Screen. */
    iosHint: !installed && ios,
    /** An iPhone or iPad: each copy on the Home Screen has storage of its own (say so). */
    ios,
    install,
  }
}

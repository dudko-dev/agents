import { storageKey } from './storage.ts'

// A tab (or an installed app) left open across a deploy still holds the old page, and the chunks
// it names are gone: a lazy import (a provider, a language, a worker) then fails. The fix is the
// new page, so load it - once per session, so a chunk that is really broken does not loop.
const RELOADED = storageKey('reloaded-for-chunks')

export const reloadOnStaleChunks = () => {
  window.addEventListener('vite:preloadError', (event) => {
    let already = false
    try {
      already = sessionStorage.getItem(RELOADED) === '1'
      sessionStorage.setItem(RELOADED, '1')
    } catch {
      already = true
    }
    if (already) return
    event.preventDefault()
    window.location.reload()
  })
}

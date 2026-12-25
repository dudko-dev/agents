import { storageKey } from './storage.ts'

// A tab (or an installed app) left open across a deploy still holds the old page, and the chunks
// it names are gone: a lazy import (a provider, a language, a worker) then fails. The fix is the
// new page, so load it - once per session, so a chunk that is really broken does not loop. An
// import also fails with no network, where a reload only loses what was typed: so the server is
// asked first, and the page is loaded again only when it has another version.
const RELOADED = storageKey('reloaded-for-chunks')

/**
 * Whether the server has another version of the app than this page: the page it serves now does
 * not name this page's entry script (its name carries a hash of every file it leads to). With no
 * answer, or one that is not the app's page, nothing can be said: false.
 */
export const deployedSince = async (base: string, entry: string): Promise<boolean> => {
  try {
    // With a query the worker has no kept copy to answer with: this is the network's answer.
    const res = await fetch(`${base}?deployed`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return false
    const page = await res.text()
    return page.includes(`src="${base}assets/`) && !page.includes(`src="${entry}"`)
  } catch {
    return false
  }
}

export const reloadOnStaleChunks = (base: string) => {
  const entry = document
    .querySelector(`script[type="module"][src^="${base}assets/"]`)
    ?.getAttribute('src')
  // The event is not prevented: the import that failed is refused to its caller.
  window.addEventListener('vite:preloadError', async () => {
    if (!entry || !(await deployedSince(base, entry))) return
    let already = false
    try {
      already = sessionStorage.getItem(RELOADED) === '1'
      sessionStorage.setItem(RELOADED, '1')
    } catch {
      already = true
    }
    if (!already) window.location.reload()
  })
}

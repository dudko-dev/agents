// The way out of a page whose script never arrived: while a new version goes live the page can
// name a file that is not there, and the person is left with the description and no app. A classic
// script with a fixed name (public/), so it is there when the hashed files are not. It acts only
// on a page where the app never started: a chunk that fails later, in a running app, is
// src/stale-chunks.ts's.
;(() => {
  // = storageKey('load-tries'), src/storage.ts (tests/recover.test.ts holds the two equal).
  const TRIES = 'agent-app:load-tries'
  // Before each try. A deploy settles within them.
  const WAITS = [3_000, 10_000, 30_000]
  const SAID = 'The app did not load. Reload the page to try again.'

  const say = () => {
    if (document.getElementById('load-failed')) return
    const line = document.createElement('p')
    line.id = 'load-failed'
    line.setAttribute('role', 'alert')
    // Above the description, apart from it, whether or not the app's stylesheet arrived.
    line.style.cssText = 'margin: 0 0 24px; color: var(--c-text, inherit)'
    line.textContent = `${SAID} `
    const again = document.createElement('button')
    again.type = 'button'
    again.textContent = 'Reload'
    again.addEventListener('click', () => location.reload())
    line.append(again)
    ;(document.querySelector('.app-intro') ?? document.body).prepend(line)
    addEventListener('online', () => location.reload(), { once: true })
  }

  /** The page's files again, past what the browser kept of them: a "not found" may sit there. */
  const fetchAgain = () =>
    Promise.all(
      Array.from(
        document.querySelectorAll('script[src*="/assets/"], link[href*="/assets/"]'),
        (e) => fetch(e.src || e.href, { cache: 'reload' }),
      ),
    )

  addEventListener('load', () => {
    // Set by the entry script (src/main.tsx) as it starts to run.
    const started = 'appStarted' in document.documentElement.dataset
    // Where nothing can be counted there would be no end to the tries: then none is made.
    let tried = WAITS.length
    try {
      if (started) sessionStorage.removeItem(TRIES)
      else tried = Number(sessionStorage.getItem(TRIES)) || 0
    } catch {
      // Storage refused.
    }
    if (started) return
    if (tried >= WAITS.length || !navigator.onLine) return say()
    setTimeout(async () => {
      try {
        await fetchAgain()
        sessionStorage.setItem(TRIES, String(tried + 1))
      } catch {
        return say()
      }
      location.reload()
    }, WAITS[tried])
  })
})()

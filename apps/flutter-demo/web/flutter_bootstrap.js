// The page's start (Flutter's template: `flutter build web` fills the two placeholders and
// writes this file beside index.html).
//
// No `serviceWorkerSettings`: Flutter's service worker is deprecated - what it builds today only
// unregisters itself - and this page registers none, so on a site it never touches the other
// pages (https://agent.dudko.dev/app/ has a worker of its own, with the scope /app/).
//
// index.html says what the page is while the app loads (and for a reader that runs no script);
// Flutter's first frame removes it. If the app cannot start, the words stay and say so.
{{flutter_js}}
{{flutter_build_config}}

(() => {
  const intro = document.getElementById('intro')
  const status = document.getElementById('intro-status')
  const failed = () => {
    if (!status) return
    status.dataset.state = 'failed'
    status.textContent = 'The demo could not start in this browser. Reload the page to try again.'
  }
  window.addEventListener('flutter-first-frame', () => intro?.remove(), { once: true })
  try {
    Promise.resolve(_flutter.loader.load()).catch(failed)
  } catch {
    failed()
  }
})()

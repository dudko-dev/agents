// The site preview's loader (protocol.js has the rules). Framed by Pipeline Studio with a nonce in
// its address (`#n=<nonce>`): it clears every earlier preview's files, starts the service worker
// (sw.js, scoped to /site-preview/v1/), tells Studio it is ready, takes ONE list of files from
// its parent on a Studio origin with that nonce, keeps them under a new random session and opens
// the session's entry page - which the service worker answers, so relative paths resolve. It says
// what went wrong instead (`error`), and Studio shows its own preview without scripts.
;(function () {
  'use strict'
  var P = self.SitePreview
  var status = document.getElementById('status')
  var say = function (text) {
    if (status) status.textContent = text
  }
  var nonce = P.nonceOf(location.hash)
  if (!nonce || window.parent === window) {
    say('Nothing to show: this page is opened by Pipeline Studio.')
    return
  }
  var tell = function (type, reason) {
    for (var i = 0; i < P.STUDIO_ORIGINS.length; i++) {
      try {
        window.parent.postMessage(P.message(type, nonce, reason), P.STUDIO_ORIGINS[i])
      } catch (e) {
        // not this origin
      }
    }
  }
  var fail = function (reason) {
    say('The preview could not start: ' + reason)
    tell('error', reason)
  }
  if (!('serviceWorker' in navigator) || typeof caches === 'undefined') {
    fail('no-service-worker')
    return
  }

  var sessionId = function () {
    var bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    var out = ''
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] + 0x100).toString(16).slice(1)
    return out
  }

  // Nothing of an earlier preview is kept: every cache of the previews goes first.
  var clear = function () {
    return caches.keys().then(function (names) {
      return Promise.all(
        names
          .filter(function (n) {
            return n.indexOf(P.CACHE_PREFIX) === 0
          })
          .map(function (n) {
            return caches.delete(n)
          }),
      )
    })
  }

  var taken = false
  var onMessage = function (event) {
    if (taken) return
    var site = P.acceptFiles(event, { parent: window.parent, nonce: nonce })
    if (!site) return
    taken = true
    window.removeEventListener('message', onMessage)
    var id = sessionId()
    var base = new URL('s/' + id + '/', location.href)
    caches
      .open(P.CACHE_PREFIX + id)
      .then(function (cache) {
        return Promise.all(
          site.files.map(function (f) {
            return cache.put(
              new Request(new URL(f.path, base).href),
              new Response(f.data, { headers: P.siteHeaders(f.path) }),
            )
          }),
        )
      })
      .then(function () {
        tell('shown')
        location.replace(new URL(site.entry, base).href)
      })
      .catch(function (err) {
        fail('store: ' + (err && err.name ? err.name : 'failed'))
      })
  }

  say('Starting the preview…')
  clear()
    .then(function () {
      return navigator.serviceWorker.register('sw.js', { scope: P.SCOPE })
    })
    .then(function () {
      return navigator.serviceWorker.ready
    })
    .then(function () {
      window.addEventListener('message', onMessage)
      tell('ready')
    })
    .catch(function (err) {
      fail('no-service-worker: ' + (err && err.name ? err.name : 'failed'))
    })
})()

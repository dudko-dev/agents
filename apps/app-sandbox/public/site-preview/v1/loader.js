// The site preview's loader (protocol.js has the rules). Framed by Pipeline Studio with a nonce in
// its address (`#n=<nonce>`): it clears this tab's earlier preview's files (and any a day old: another
// tab's preview stays), starts the service worker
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

  // A session's name starts with the second it was made in (8 hex digits), then 96 random bits.
  var sessionId = function () {
    var bytes = new Uint8Array(12)
    crypto.getRandomValues(bytes)
    var out = ('0000000' + Math.floor(Date.now() / 1000).toString(16)).slice(-8)
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] + 0x100).toString(16).slice(1)
    return out
  }

  // This tab's last session: sessionStorage is one per tab.
  var LAST = 'site-preview-v1-session'
  var lastSession = function (id) {
    try {
      if (id) sessionStorage.setItem(LAST, id)
      return sessionStorage.getItem(LAST)
    } catch (e) {
      return null // no storage: the age alone clears
    }
  }

  // This tab's earlier preview goes first, and every one a day old. The rest may be on screen in
  // another tab of Studio.
  var KEEP_SECONDS = 24 * 60 * 60
  var clear = function () {
    var own = P.CACHE_PREFIX + lastSession()
    var now = Date.now() / 1000
    return caches.keys().then(function (names) {
      return Promise.all(
        names
          .filter(function (n) {
            if (n.indexOf(P.CACHE_PREFIX) !== 0) return false
            var age = now - parseInt(n.substr(P.CACHE_PREFIX.length, 8), 16)
            // Not a time of ours (a name of an earlier form) is old too.
            return n === own || !(age > -60 && age < KEEP_SECONDS)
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
    lastSession(id)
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

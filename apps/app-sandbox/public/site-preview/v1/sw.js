// The site preview's service worker (protocol.js has the rules): it answers the paths of a
// session (/site-preview/v1/s/<session>/...) from that session's cache, with headers made HERE -
// the site's policy (connect-src 'none', framed by Studio only) - never with what the cache holds.
// It takes no message and fetches nothing (its own policy is connect-src 'none'); the loader's
// files go to the network as the static assets they are.
importScripts('protocol.js')
var P = self.SitePreview

self.addEventListener('install', function () {
  self.skipWaiting()
})
self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim())
})

var answer = function (status, path, body) {
  return new Response(body, { status: status, headers: P.siteHeaders(path) })
}

self.addEventListener('fetch', function (event) {
  var where = P.sessionOf(new URL(event.request.url), self.location.origin)
  if (!where) return
  var request = event.request
  event.respondWith(
    (function () {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return Promise.resolve(answer(405, 'error.txt', 'Not allowed in a preview'))
      }
      var name = P.CACHE_PREFIX + where.session
      // caches.open would make an empty cache for any id: ask first.
      return caches.has(name).then(function (has) {
        if (!has) return answer(404, 'error.txt', 'This preview is over')
        return caches
          .open(name)
          .then(function (cache) {
            return cache.match(where.key)
          })
          .then(function (hit) {
            if (!hit) return answer(404, 'error.txt', 'Not in this site')
            var path = new URL(where.key).pathname
            return hit.arrayBuffer().then(function (body) {
              return answer(200, path, request.method === 'HEAD' ? null : body)
            })
          })
      })
    })(),
  )
})

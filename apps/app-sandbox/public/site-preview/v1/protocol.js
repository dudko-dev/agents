// The site preview's protocol and guards, shared by the loader page (loader.js) and its service
// worker (sw.js): a classic script (a service worker loads it with importScripts), no dependency,
// pure - apps/app-sandbox/tests/site-preview.test.ts runs it in Node.
//
// Pipeline Studio (https://agent.dudko.dev/studio/) frames /site-preview/v1/ on THIS origin - not
// its own - and posts it the files of a site the model built. The loader keeps them in Cache
// Storage under a random session and navigates to the session's index.html; the service worker
// answers the session's paths from there, every answer with the policy below (connect-src 'none':
// nothing the site runs reaches the network). Nothing else is accepted from anyone else.
;(function (root) {
  'use strict'

  /** Who may frame the loader and hand it a site: Pipeline Studio, exactly. */
  var STUDIO_ORIGINS = ['https://agent.dudko.dev']
  var PROTOCOL = 'dd-site-preview'
  var VERSION = 1
  /** Where the loader and its worker live; a session's files are under `s/<session>/`. */
  var SCOPE = '/site-preview/v1/'
  var CACHE_PREFIX = 'site-preview-v1-'
  var MAX_FILES = 2000
  var MAX_BYTES = 64 * 1024 * 1024
  var MAX_PATH = 300
  var NONCE = /^[A-Za-z0-9_-]{16,64}$/
  var SESSION = /^[a-f0-9]{32}$/

  var isStudioOrigin = function (origin) {
    return typeof origin === 'string' && STUDIO_ORIGINS.indexOf(origin) >= 0
  }

  /** A path of the site: relative, `/`-separated, no empty, `.` or `..` segment, nothing encoded. */
  var safePath = function (path) {
    if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH) return false
    if (path.charAt(0) === '/' || path.indexOf('\\') >= 0) return false
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f?#%]/.test(path)) return false
    var parts = path.split('/')
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === '' || parts[i] === '.' || parts[i] === '..') return false
    }
    return true
  }

  var isArrayBuffer = function (value) {
    return Object.prototype.toString.call(value) === '[object ArrayBuffer]'
  }

  var isOurs = function (data) {
    return (
      !!data &&
      typeof data === 'object' &&
      data.protocol === PROTOCOL &&
      data.version === VERSION &&
      typeof data.nonce === 'string' &&
      NONCE.test(data.nonce)
    )
  }

  /**
   * The site a `message` event carries, or undefined: it must come from the frame's parent
   * (`expected.parent`), from a Studio origin, with this page's nonce, as a well-formed list of
   * files within the limits whose entry is one of them. Anything else is ignored.
   */
  var acceptFiles = function (event, expected) {
    if (!event || !expected || !expected.parent || event.source !== expected.parent) return
    if (!isStudioOrigin(event.origin)) return
    var data = event.data
    if (!isOurs(data) || data.type !== 'files' || data.nonce !== expected.nonce) return
    if (!Array.isArray(data.files) || data.files.length === 0 || data.files.length > MAX_FILES)
      return
    var seen = {}
    var total = 0
    var files = []
    for (var i = 0; i < data.files.length; i++) {
      var f = data.files[i]
      if (!f || !safePath(f.path) || !isArrayBuffer(f.data)) return
      if (Object.prototype.hasOwnProperty.call(seen, f.path)) return
      seen[f.path] = true
      total += f.data.byteLength
      if (total > MAX_BYTES) return
      files.push({ path: f.path, data: f.data })
    }
    if (!safePath(data.entry) || !Object.prototype.hasOwnProperty.call(seen, data.entry)) return
    return { entry: data.entry, files: files }
  }

  /** A message of the loader to Studio. */
  var message = function (type, nonce, reason) {
    var m = { protocol: PROTOCOL, version: VERSION, type: type, nonce: nonce }
    if (reason) m.reason = String(reason).slice(0, 200)
    return m
  }

  /** The nonce Studio put in the loader's address (`#n=<nonce>`), or undefined. */
  var nonceOf = function (hash) {
    var m = /^#n=([A-Za-z0-9_-]+)$/.exec(typeof hash === 'string' ? hash : '')
    return m && NONCE.test(m[1]) ? m[1] : undefined
  }

  var TYPES = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8',
    json: 'application/json',
    map: 'application/json',
    webmanifest: 'application/manifest+json',
    txt: 'text/plain; charset=utf-8',
    md: 'text/plain; charset=utf-8',
    xml: 'application/xml',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    mp4: 'video/mp4',
    webm: 'video/webm',
    pdf: 'application/pdf',
  }

  var contentType = function (path) {
    var name = String(path).split('/').pop() || ''
    var dot = name.lastIndexOf('.')
    var ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
    return Object.prototype.hasOwnProperty.call(TYPES, ext)
      ? TYPES[ext]
      : 'application/octet-stream'
  }

  /**
   * The policy of every answer of a session: its own files, data: and blob:, and nothing from
   * anywhere else - no connection at all (fetch, XHR, WebSocket, EventSource, beacons), no
   * worker of its own, no frame, no form, no plugin; framed by Studio only.
   */
  var sitePolicy = function () {
    return [
      "default-src 'self' blob: data:",
      "script-src 'self' blob:",
      "style-src 'self' 'unsafe-inline' blob: data:",
      "connect-src 'none'",
      "worker-src 'none'",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'none'",
      'frame-ancestors ' + STUDIO_ORIGINS.join(' '),
      "webrtc 'block'",
    ].join('; ')
  }

  /** The headers of a session's file: made here every time, never taken from the cache. */
  var siteHeaders = function (path) {
    return {
      'Content-Type': contentType(path),
      'Content-Security-Policy': sitePolicy(),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Robots-Tag': 'noindex, nofollow',
    }
  }

  /**
   * A request of a session: `{ session, key }` (the URL to look up, without query or fragment; a
   * folder's address is its index.html), or undefined for anything else - another origin, the
   * loader's own files, a malformed session.
   */
  var sessionOf = function (url, origin) {
    if (!url || url.origin !== origin) return
    var prefix = SCOPE + 's/'
    if (url.pathname.indexOf(prefix) !== 0) return
    var rest = url.pathname.slice(prefix.length)
    var slash = rest.indexOf('/')
    if (slash < 0) return
    var session = rest.slice(0, slash)
    if (!SESSION.test(session)) return
    var path = url.pathname
    if (path.charAt(path.length - 1) === '/') path += 'index.html'
    return { session: session, key: url.origin + path }
  }

  root.SitePreview = {
    STUDIO_ORIGINS: STUDIO_ORIGINS,
    PROTOCOL: PROTOCOL,
    VERSION: VERSION,
    SCOPE: SCOPE,
    CACHE_PREFIX: CACHE_PREFIX,
    MAX_FILES: MAX_FILES,
    MAX_BYTES: MAX_BYTES,
    SESSION: SESSION,
    isStudioOrigin: isStudioOrigin,
    safePath: safePath,
    acceptFiles: acceptFiles,
    message: message,
    nonceOf: nonceOf,
    contentType: contentType,
    sitePolicy: sitePolicy,
    siteHeaders: siteHeaders,
    sessionOf: sessionOf,
  }
})(typeof self !== 'undefined' ? self : globalThis)

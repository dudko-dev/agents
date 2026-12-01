import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isProtectedUrl, protectedReason, tabProtectedReason } from '../src/guard.ts'

test('web pages over http(s) may be targets', () => {
  for (const url of [
    'https://example.com/',
    'http://127.0.0.1:8080/x',
    'https://docs.google.com/document/d/1',
    'https://chrome.google.com/', // not the store path
    'https://google.com/webstore', // the store path on another host
  ])
    assert.equal(protectedReason(url), undefined, url)
})

test('browser, extension and local pages are never targets', () => {
  for (const url of [
    'chrome://settings/',
    'chrome://newtab/',
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop/sidepanel.html',
    'chrome-extension://otherextensionidotherextensionid/options.html',
    'chrome-untrusted://print/',
    'chrome-search://local-ntp/',
    'edge://settings',
    'about:blank',
    'devtools://devtools/bundled/inspector.html',
    'view-source:https://example.com/',
    'file:///etc/passwd',
    'data:text/html,<h1>x</h1>',
    'javascript:alert(1)',
    'blob:https://example.com/123',
    'filesystem:https://example.com/temporary/x',
    'ftp://example.com/',
  ])
    assert.ok(isProtectedUrl(url), url)
})

test('the extension stores are never targets, however the host is written', () => {
  for (const url of [
    'https://chromewebstore.google.com/detail/abc',
    'https://CHROMEWEBSTORE.GOOGLE.COM/',
    'https://chromewebstore.google.com./',
    'https://chrome.google.com/webstore/detail/abc',
    'https://chrome.google.com/WebStore',
    'https://microsoftedge.microsoft.com/addons/detail/x',
  ])
    assert.equal(protectedReason(url), 'an extension store page', url)
})

test('unknown, invalid and credentialed addresses are refused', () => {
  assert.ok(isProtectedUrl(undefined))
  assert.ok(isProtectedUrl(''))
  assert.ok(isProtectedUrl('not a url'))
  assert.ok(isProtectedUrl('https://user:pass@example.com/'))
  assert.ok(isProtectedUrl('https://token@example.com/'))
})

test('a tab is judged by what it shows AND what it is loading', () => {
  assert.equal(tabProtectedReason({ url: 'https://a.example/' }), undefined)
  assert.ok(tabProtectedReason({ url: 'https://a.example/', pendingUrl: 'chrome://settings/' }))
  assert.ok(tabProtectedReason({ url: 'chrome://newtab/', pendingUrl: 'https://a.example/' }))
  assert.equal(tabProtectedReason({ pendingUrl: 'https://a.example/' }), undefined)
  assert.ok(tabProtectedReason({}))
})

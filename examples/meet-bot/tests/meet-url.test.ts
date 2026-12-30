import assert from 'node:assert/strict'
import test from 'node:test'
import { meetingOf } from '../src/meet-url.ts'

const url = 'https://meet.google.com/abc-defg-hij'

test('a meeting link, as Meet writes it and as an address bar shows it', () => {
  assert.deepEqual(meetingOf(url), { code: 'abc-defg-hij', url })
  assert.deepEqual(meetingOf(`${url}?authuser=0&hs=122`), { code: 'abc-defg-hij', url })
})

test('guard: nothing but a meeting on meet.google.com', () => {
  for (const link of [
    'http://meet.google.com/abc-defg-hij',
    'javascript:https://meet.google.com/abc-defg-hij',
    'https://meet-google.com/abc-defg-hij',
    'https://meetxgoogle.com/abc-defg-hij',
    'https://meet.google.com.evil.example/abc-defg-hij',
    'https://evil.example/https://meet.google.com/abc-defg-hij',
    'https://meet.google.com@evil.example/abc-defg-hij',
    'https://me@meet.google.com/abc-defg-hij',
    'https://meet.google.com:8443/abc-defg-hij',
    'https://meet.google.com\\@evil.example/abc-defg-hij',
    'https://meet.google.com//evil.example/abc-defg-hij',
    'https://meet.google.com/lookup/abc-defg-hij',
    'https://meet.google.com/new',
    'https://meet.google.com/',
    'https://meet.google.com/abc-defg-hij/',
    'https://meet.google.com/abc-defg-hij/../../signout',
    'https://meet.google.com/abc-defg-hijk',
    'https://meet.google.com/ABC-defg-hij',
    // A Cyrillic "a".
    'https://meet.google.com/\u0430bc-defg-hij',
    `${url}#x`,
    `${url}?next=https://evil.example`,
    `${url}?${'a'.repeat(201)}`,
    ` ${url}`,
    `${url}\n`,
    `${url} https://evil.example`,
    '',
  ])
    assert.equal(meetingOf(link), undefined, JSON.stringify(link))
})

test('guard: only a string is a link', () => {
  for (const link of [undefined, null, 1, [url], { toString: () => url }])
    assert.equal(meetingOf(link), undefined)
})

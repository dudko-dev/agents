import assert from 'node:assert/strict'
import test from 'node:test'
import { loudness, tone } from '../src/page/sound.ts'
import { isHeard, pageStateOf } from '../src/page/state.ts'

const url = 'https://meet.google.com/abc-defg-hij?hl=en'
const view = (text: string, buttons: string[] = []) => ({ url, text, buttons })

test('states: what the page says, one by one', () => {
  for (const [state, text, buttons] of [
    ['lobby', 'What’s your name?', ['Ask to join']],
    ['lobby', '', [' Join now ']],
    ['waiting', 'Asking to be let in...', []],
    ['waiting', 'You’ll join the call when someone lets you in', []],
    ['waiting', 'Please wait until a meeting host brings you into the call', []],
    ['in-call', '', ['Turn off microphone', 'Leave call']],
    ['refused', 'Someone in the call denied your request to join', []],
    ['refused', 'No one responded to your request to join the call', []],
    ['needs-account', 'Sign in to join this meeting', []],
    ['blocked', 'You can’t join this video call', []],
    ['no-meeting', 'Check your meeting code', []],
    ['ended', 'You’ve been removed from the meeting', []],
    ['unknown', 'Something new', ['OK']],
  ] as const)
    assert.equal(pageStateOf(view(text, [...buttons])), state, text)
  assert.equal(
    pageStateOf({ url: 'https://accounts.google.com/x', text: '', buttons: [] }),
    'needs-account',
  )
})

test('guard: another site is never "in the call"', () => {
  for (const other of [
    'https://evil.example/',
    'https://meet.google.com.evil.example/',
    'about:blank',
    '',
  ])
    assert.equal(pageStateOf({ url: other, text: '', buttons: ['Leave call'] }), 'unknown')
})

test('guard: words written in the call do not end it', () => {
  const text = 'You have been removed. Someone denied your request. Asking to join'
  assert.equal(pageStateOf(view(text, ['Leave call'])), 'in-call')
})

test('guard: a bot that is muted, or not in the call, is not heard', () => {
  assert.ok(isHeard(view('', ['Turn off microphone (ctrl + d)', 'Leave call'])))
  assert.ok(!isHeard(view('', ['Turn on microphone (ctrl + d)', 'Leave call'])))
  assert.ok(!isHeard(view('Asking to be let in', ['Turn off microphone'])))
})

test('loudness: silence and a tone', () => {
  assert.equal(loudness(Buffer.alloc(3200)), -100)
  assert.ok(Math.abs(loudness(tone(440, 100)) + 18) < 1)
})

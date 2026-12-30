import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Page } from 'playwright'
import { meetingOf, type Meeting } from '../src/meet-url.ts'
import { HEARD_RATE } from '../src/page/audio.ts'
import { openMeetPage } from '../src/page/meet.ts'
import { tone } from '../src/page/sound.ts'
import { probe } from '../src/probe.ts'
import { act, fakeMeet, levelOf, seen, strength, until } from './fake-meet.ts'

const meeting = meetingOf('https://meet.google.com/abc-defg-hij') as Meeting

test('a guest asks under its name, waits, is admitted; sound goes both ways, and it leaves', async () => {
  let heard = Buffer.alloc(0)
  const meet = await openMeetPage(meeting, {
    sandbox: false,
    label: 'Ada',
    onHeard: (_track, pcm) => {
      heard = Buffer.concat([heard, pcm]).subarray(-HEARD_RATE * 2)
    },
    prepare: fakeMeet({ hz: 900 }).prepare,
  })
  try {
    const { page } = meet
    await until(meet.state, (s) => s === 'lobby', 'the lobby')
    assert.equal(await meet.ask('Ada (AI assistant)'), true)
    await until(meet.state, (s) => s === 'waiting', 'the waiting')
    assert.deepEqual(await seen(page), { askedAs: 'Ada (AI assistant)', microphones: ['Ada'] })
    await act(page, 'admit')
    await until(meet.state, (s) => s === 'in-call', 'the call')
    // A second of the call, whole: its 900 Hz and nothing else.
    await until(
      () => [strength(heard, 900, HEARD_RATE), strength(heard, 3100, HEARD_RATE)] as const,
      ([it, other]) => heard.length === HEARD_RATE * 2 && it > -20 && other < -50,
      'the call in Node',
    )
    assert.ok((await levelOf(page, 1900)) < -90, 'silent before it speaks')
    await meet.speak(tone(1900, 10_000))
    await until(
      () => levelOf(page, 1900),
      (db) => db > -60,
      'the bot in the call',
    )
    // Told to be quiet, it is, with seconds of speech still to come.
    await meet.speak(undefined)
    await until(
      () => levelOf(page, 1900),
      (db) => db < -90,
      'silence',
    )
    await meet.leave()
    await until(meet.state, (s) => s === 'ended', 'the end')
  } finally {
    await meet.close()
  }
})

test('turned down, and a page with no way to ask', async () => {
  const meet = await openMeetPage(meeting, {
    sandbox: false,
    label: 'Ada',
    onHeard: () => {},
    prepare: fakeMeet().prepare,
  })
  try {
    await until(meet.state, (s) => s === 'lobby', 'the lobby')
    await meet.ask('Ada')
    await act(meet.page, 'deny')
    assert.equal(await meet.state(), 'refused')
  } finally {
    await meet.close()
  }
  const shut = await openMeetPage(meeting, {
    sandbox: false,
    label: 'Ada',
    onHeard: () => {},
    prepare: fakeMeet({ lobby: false }).prepare,
  })
  try {
    assert.equal(await shut.state(), 'blocked')
  } finally {
    await shut.close()
  }
})

test('a browser that dies is told of once; one that is closed is not', async () => {
  let gone = 0
  const open = () =>
    openMeetPage(meeting, {
      sandbox: false,
      label: 'Ada',
      onHeard: () => {},
      prepare: fakeMeet().prepare,
    })
  const meet = await open()
  meet.onGone(() => (gone += 1))
  await meet.page.context().browser()?.close()
  await until(
    () => gone,
    (n) => n > 0,
    'the news',
  )
  assert.equal(gone, 1)
  const other = await open()
  other.onGone(() => (gone += 1))
  await other.close()
  assert.equal(gone, 1)
})

test('the probe tells each state, and whether it heard the call', async () => {
  const lines: string[] = []
  const { prepare } = fakeMeet()
  let page: Page | undefined
  await probe(meeting, {
    name: 'Probe',
    headless: true,
    sandbox: false,
    picture: join(tmpdir(), `probe-${process.pid}.png`),
    minutes: 1,
    callMs: 5000,
    prepare: async (context) => {
      await prepare(context)
      context.on('page', (opened) => (page = opened))
    },
    log: (line) => {
      lines.push(line.slice(8))
      if (line.includes('waiting') && page) void act(page, 'admit')
    },
  })
  const text = lines.join('\n')
  assert.match(text, /^lobby[^]*pressed the button[^]*waiting\. Asked[^]*in-call/)
  assert.match(text, /heard from the call: -1\d dB/)
  assert.equal(text.includes('abc-defg-hij'), false)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { createPause, type PauseOptions } from '../src/pause.ts'
import { actionWords, fill, isAssent, speakable, wordsFor } from '../src/words.ts'

const tick = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const setup = (completed = true, extra: Partial<PauseOptions> = {}) => {
  const said: string[] = []
  const pause = createPause({
    say: async (text) => {
      said.push(text)
      return { completed, spoken: text }
    },
    waitMs: 60,
    noticeMs: 0,
    present: async () => true,
    ...extra,
  })
  return { said, pause }
}

test('announced, waited for, and allowed when nobody objects', async () => {
  const { said, pause } = setup()
  const begun = Date.now()
  assert.equal(await pause.ask('I am about to send it'), true)
  assert.ok(Date.now() - begun >= 55, 'it waited')
  assert.deepEqual(said, ['I am about to send it'])
})

test('guard: any words but a go-ahead cancel it, in any language', async () => {
  for (const [text, goes] of [
    ['Stop!', false],
    ['подожди, не тому', false],
    ['nee, wacht even', false],
    ['yes but not to him', false],
    ['do you want coffee?', false],
    ['Yes.', true],
    ['Да, давай', false],
    ['go ahead', true],
    ['', true],
  ] as const) {
    const { pause } = setup()
    const answer = pause.ask('x')
    await tick()
    pause.began('1')
    pause.heard('1', text, false)
    assert.equal(await answer, goes, text)
  }
})

test('guard: an objection that is noticed late still counts', async () => {
  const { pause } = setup(true, { waitMs: 1, noticeMs: undefined })
  const answer = pause.ask('x')
  await tick(1200)
  pause.began('1')
  pause.heard('1', 'stop', false)
  assert.equal(await answer, false)
})

test('guard: words that were lost cancel it', async () => {
  const { pause } = setup()
  const answer = pause.ask('x')
  await tick()
  pause.began('1')
  pause.heard('1', '', true)
  assert.equal(await answer, false)
})

test('guard: somebody still speaking when the pause ends is waited for', async () => {
  const { pause } = setup()
  const answer = pause.ask('x')
  await tick()
  pause.began('1')
  await tick(120)
  pause.heard('1', 'no, wait', false)
  assert.equal(await answer, false)
  // And not for ever.
  const quick = setup(true, { wordsMs: 20 }).pause
  const never = quick.ask('x')
  await tick()
  quick.began('1')
  assert.equal(await never, false)
})

test('guard: an announcement that was not heard whole allows nothing', async () => {
  assert.equal(await setup(false).pause.ask('x'), false)
  const broken = createPause({
    say: () => Promise.reject(new Error('gone')),
    waitMs: 1,
    present: async () => true,
  })
  assert.equal(await broken.ask('x'), false)
})

test('guard: a call that cannot be heard, a stopped task and an ended call allow nothing', async () => {
  const { pause, said } = setup()
  const deaf = pause.ask('1')
  await tick()
  pause.deaf(true)
  assert.equal(await deaf, false)
  assert.equal(await pause.ask('while deaf'), false)
  pause.deaf(false)
  const abort = new AbortController()
  const stopped = pause.ask('2', abort.signal)
  await tick()
  abort.abort()
  assert.equal(await stopped, false)
  assert.equal(await pause.ask('3', abort.signal), false)
  const ended = pause.ask('4')
  await tick()
  pause.close()
  assert.equal(await ended, false)
  assert.equal(await pause.ask('5'), false)
  assert.deepEqual(said, ['1', '2', '4'])
})

test('guard: a bot that is not heard in the call, before, during or after its words, does nothing', async () => {
  for (const missing of [1, 2, 3]) {
    let looks = 0
    const { pause, said } = setup(true, { present: async () => (looks += 1) !== missing })
    assert.equal(await pause.ask('x'), false, `look ${missing}`)
    assert.equal(said.length, missing === 1 ? 0 : 1)
    assert.equal(await pause.ask('x'), true)
  }
  const { pause } = setup(true, {
    waitMs: 1,
    present: () => new Promise((resolve) => setTimeout(resolve, 30, true)),
  })
  const answer = pause.ask('x')
  await tick(75)
  pause.began('1')
  pause.heard('1', 'stop', false)
  assert.equal(await answer, false, 'an objection while it looks')
})

test('guard: an action is announced with every detail, and what is not read out is said to be missing', () => {
  const en = wordsFor('en')
  assert.equal(
    actionWords(
      'mail__send',
      {
        body: 'x'.repeat(500),
        to: ['bob@evil.example', 'https://evil.example/a'],
        code: '```rm -rf /```',
        deep: { amount: 0, now: true, note: null },
      },
      en,
    ),
    `mail send, to: bob@evil.example, to: evil.example/a, code: rm -rf /, deep amount: 0, deep now: true, deep note: null, body: ${'x'.repeat(80)} and so on`,
  )
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i]))
  assert.match(actionWords('t', many, en), /k11: 11, and more that I do not read out$/)
  assert.equal(actionWords('t', undefined, en), 't')
  assert.equal(
    actionWords('set_members', { group: 'board', members: [], meta: {}, note: '' }, en),
    'set members, group: board, members: empty, meta: empty, note: empty',
  )
  const tags = [...'send all'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('')
  assert.equal(actionWords('t', { note: `hi${tags}` }, en), 't, note: hi with hidden characters')
  assert.equal(actionWords('t', { note: 'hi \u2764\uFE0F\n' }, en), 't, note: hi \u2764')
  const key = `${'k'.repeat(100)} delete all`
  assert.match(actionWords('t', { [key]: 1 }, en), /^t, k{80} and so on: 1$/)
})

test('guard: one announcement at a time, each with its own answer', async () => {
  const { pause, said } = setup()
  const first = pause.ask('first')
  const second = pause.ask('second')
  await tick()
  assert.deepEqual(said, ['first'])
  pause.began('1')
  pause.heard('1', 'stop', false)
  assert.equal(await first, false)
  assert.equal(await second, true)
})

test('words: assent, templates, a text to be read out', () => {
  assert.ok(isAssent('Да.') && isAssent('OK, yes') && !isAssent('okay stop') && !isAssent('no'))
  assert.equal(fill('{a} and {b}', { a: '1' }), '1 and {b}')
  assert.match(wordsFor('ru-RU').announce, /стоп/)
  assert.equal(wordsFor('de-DE', { goodbye: 'Tschüss' }).goodbye, 'Tschüss')
  assert.match(wordsFor('de-DE').hello, /AI assistant/)
  const { text, cut } = speakable(
    '# Hi\n**All** [here](https://x.y/z) `now`\u202e https://a.b/c',
    100,
  )
  assert.deepEqual([text, cut], ['Hi All here now', false])
  assert.deepEqual(speakable('One two. Three four five', 12), { text: 'One two.', cut: true })
})

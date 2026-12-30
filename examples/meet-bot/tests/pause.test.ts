import assert from 'node:assert/strict'
import test from 'node:test'
import { createPause } from '../src/pause.ts'
import { fill, isAssent, speakable, wordsFor } from '../src/words.ts'

const tick = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const setup = (completed = true, extra: { waitMs?: number; wordsMs?: number } = {}) => {
  const said: string[] = []
  const pause = createPause({
    say: async (text) => {
      said.push(text)
      return { completed, spoken: text }
    },
    waitMs: 60,
    noticeMs: 0,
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
  const broken = createPause({ say: () => Promise.reject(new Error('gone')), waitMs: 1 })
  assert.equal(await broken.ask('x'), false)
})

test('guard: a call that cannot be heard, a stopped task and an ended call allow nothing', async () => {
  const { pause, said } = setup()
  const deaf = pause.ask('1')
  await tick()
  pause.deaf()
  assert.equal(await deaf, false)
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

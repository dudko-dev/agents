/**
 * The home page's two voice modes (src/components/VoiceModes.astro) act out the product: the words
 * on the message box are the labels the mode draws, its countdown is the mode's, and the built page
 * tells each exchange to a reader that does not see the picture.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8')

const component = read('src/components/VoiceModes.astro')
const labels = read('../../packages/agent-web-ui/src/labels.ts')

test("the words on the message box are the mode's own labels", () => {
  for (const word of [
    'Turn by turn',
    'Listening',
    'The agent is working',
    'Reading the answer',
    'Reading on',
    'Speak. I send it after a pause',
    'Say “finish reading” to hear the rest',
    'The microphone is closed until the answer',
    'Press stop to interrupt',
    'Heard “finish reading”',
    'Send now',
    'Cancel',
    'Finish reading',
    'read up to here',
    'continuing from here',
  ]) {
    assert.ok(labels.includes(`'${word}'`), `not a label of the chat: ${word}`)
    assert.ok(component.includes(word), `not on the card: ${word}`)
  }
  assert.ok(labels.includes('`Sending in ${seconds} s`'))
})

test("the countdown on the card is the mode's", () => {
  const turns = read('../../packages/agent-web-ui/src/voice/turns.ts')
  assert.match(turns, /VOICE_TURNS_COUNTDOWN_MS = 2000\b/)
  assert.ok(component.includes("'Sending in 2 s'"))
  assert.ok(component.includes("'Sending in 1 s'"))
})

test('the built home page: two figures, each with its text, the pictures hidden', () => {
  const html = read('dist/index.html')
  const section = /<section class="section voice"[\s\S]*?<\/section>/.exec(html)?.[0]
  assert.ok(section, 'no voice section in the built page')
  const figures = section.match(/<figure[\s\S]*?<\/figure>/g) ?? []
  assert.equal(figures.length, 2)
  for (const figure of figures) {
    assert.match(figure, /<figure[^>]* aria-label="/)
    assert.match(figure, /<div class="stage__body" aria-hidden="true"/)
    assert.match(figure, /<figcaption[^>]*>\s*<ol[^>]*>\s*<li/)
  }
  assert.ok(section.includes('/docs/ui/#conversation-or-turn-by-turn'))
  assert.ok(!section.includes('/app-flutter/'))
  // The home page names no model and no provider here.
  const words = section.replace(/<[^>]+>/g, ' ')
  assert.doesNotMatch(words, /gemini|openai|gpt|claude|anthropic|google|whisper|eleven/i)
})

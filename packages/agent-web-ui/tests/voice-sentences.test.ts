import assert from 'node:assert/strict'
import { test } from 'node:test'
import { speakableText } from '../dist/index.js'
import { createSentenceSegmenter } from '../dist/voice-session.js'

const all = (text: string, size = text.length || 1, maxChars?: number): string[] => {
  const segmenter = createSentenceSegmenter({ maxChars })
  const out: string[] = []
  for (let i = 0; i < text.length; i += size) out.push(...segmenter.push(text.slice(i, i + size)))
  return [...out, ...segmenter.flush()]
}
const sentences = (text: string) => all(text).map((s) => s.trim())

const CASES: [name: string, text: string, expected: string[]][] = [
  [
    'plain',
    'One is done. Two is next! Is it three?',
    ['One is done.', 'Two is next!', 'Is it three?'],
  ],
  ['Russian', 'Отчёт готов. Отправить его? Да!', ['Отчёт готов.', 'Отправить его?', 'Да!']],
  ['decimals', 'It is 3.14 now. Up 2.5%.', ['It is 3.14 now.', 'Up 2.5%.']],
  [
    'titles',
    'Ask Dr. Smith and Mrs. Jones. They know.',
    ['Ask Dr. Smith and Mrs. Jones.', 'They know.'],
  ],
  [
    'dotted',
    'Use a tool, e.g. Excel. The U.S. Senate.',
    ['Use a tool, e.g. Excel.', 'The U.S. Senate.'],
  ],
  ['etc before a capital', 'Files, notes, etc. Then stop.', ['Files, notes, etc.', 'Then stop.']],
  ['etc before more', 'Files, etc. and notes.', ['Files, etc. and notes.']],
  [
    'No. and no',
    'See No. 5 here. Is it? No. Then go.',
    ['See No. 5 here.', 'Is it?', 'No.', 'Then go.'],
  ],
  [
    'initials',
    'By J. R. Smith. And А. С. Пушкин. Да.',
    ['By J. R. Smith.', 'And А. С. Пушкин.', 'Да.'],
  ],
  [
    'Russian short forms',
    'Это г. Москва, ул. Мира, д. 5, т.е. центр. Да.',
    ['Это г. Москва, ул. Мира, д. 5, т.е. центр.', 'Да.'],
  ],
  ['a year', 'Это было в 2024 г. Потом стало лучше.', ['Это было в 2024 г.', 'Потом стало лучше.']],
  [
    'и т. д.',
    'Файлы и т. д. Потом всё. Чаты и т.д. Конец.',
    ['Файлы и т. д.', 'Потом всё.', 'Чаты и т.д.', 'Конец.'],
  ],
  [
    'a number with its figure',
    'На рис. 2 видно. Рост 5 см. Дальше.',
    ['На рис. 2 видно.', 'Рост 5 см.', 'Дальше.'],
  ],
  ['ellipsis within', 'Ну... не знаю. Wait… What?', ['Ну... не знаю.', 'Wait…', 'What?']],
  [
    'quotes',
    '"Stop." He left. «Да!» — сказал он. Всё.',
    ['"Stop."', 'He left.', '«Да!» — сказал он.', 'Всё.'],
  ],
  ['a run of stops', 'Really?! Yes.', ['Really?!', 'Yes.']],
  ['Chinese', '你好。报告好了！要发送吗？好', ['你好。', '报告好了！', '要发送吗？', '好']],
  ['Japanese quotes', '「はい。」と言った。次。', ['「はい。」', 'と言った。', '次。']],
  [
    'lines',
    '# Title\n1. First item\n2. Second. Item\n\nEnd',
    ['# Title', '1. First item', '2. Second.', 'Item', 'End'],
  ],
  ['bold', '**Done.** Next.', ['**Done.**', 'Next.']],
]

for (const [name, text, expected] of CASES)
  test(`sentences: ${name}`, () => {
    assert.deepEqual(sentences(text), expected)
    // However the stream is cut, the same pieces; joined, they are the text.
    for (const size of [1, 2, 3, 7]) assert.deepEqual(all(text, size), all(text), `size ${size}`)
    assert.equal(all(text).join(''), text)
  })

test('the first sentence comes before the second is finished', () => {
  const segmenter = createSentenceSegmenter()
  assert.deepEqual(segmenter.push('The report is ready.'), [])
  assert.deepEqual(segmenter.push(' S'), ['The report is ready.'])
  assert.deepEqual(segmenter.push('hall I'), [])
  assert.deepEqual(segmenter.flush(), [' Shall I'])
  // And it starts anew.
  assert.deepEqual(segmenter.push('Yes. No'), ['Yes.'])
})

test('a code block is one piece, whatever is in it, and nothing of it is read out', () => {
  const text = 'Run this:\n```js\na. B\n\nconst x = 1. Then\n```\nThat is all.'
  for (const size of [1, 5, text.length]) {
    const pieces = all(text, size)
    assert.deepEqual(pieces, [
      'Run this:\n',
      '```js\na. B\n\nconst x = 1. Then\n```\n',
      'That is all.',
    ])
    assert.equal(speakableText(pieces[1]), '')
  }
  assert.deepEqual(all('```\nnever closed. Yes'), ['```\nnever closed. Yes'])
})

test('a text without stops is cut after a clause or a word, never lost', () => {
  const text = 'one two three four, five six seven eight nine ten eleven twelve'
  const pieces = all(text, 1, 30)
  assert.equal(pieces[0], 'one two three four,')
  assert.ok(pieces.every((p) => p.trim().length <= 30))
  assert.equal(pieces.join(''), text)
  const solid = 'x'.repeat(95)
  assert.deepEqual(
    all(solid, 4, 30).map((p) => p.length),
    [30, 30, 30, 5],
  )
  assert.ok(all('😀'.repeat(40), 1, 21).every((p) => !/^[\uDC00-\uDFFF]/.test(p)))
})

test('blanks alone are no sentence', () => {
  assert.deepEqual(all(' \n\n  \n'), [])
  assert.deepEqual(all('\n\nHi.'), ['\n\nHi.'])
})

// The growth, not the milliseconds: four times the text takes about four times as long, sixteen
// when every chunk looks at all of it again. Noise only makes a measurement longer, so the best of
// a few rounds counts; under 200 ms passes outright.
const linear = (textOf: (length: number) => string, what: string) => {
  const time = (text: string) => {
    const from = performance.now()
    assert.equal(all(text, 3).join('').trimEnd(), text.trimEnd())
    return performance.now() - from
  }
  let ratio = Infinity
  for (let round = 0; round < 4 && ratio >= 10; round++) {
    const quarter = time(textOf(100_000))
    const whole = time(textOf(400_000))
    ratio = whole < 200 ? 0 : Math.min(ratio, whole / quarter)
  }
  assert.ok(ratio < 10, `${what}: ${ratio.toFixed(1)} times for 4 times the text, at best`)
}

test('time: a code block that never ends is not looked at again with every chunk', () => {
  for (const unit of ['const x = "a. B"; ', 'const x = "a. B";\n'])
    linear((n) => '```js\n' + unit.repeat(n / unit.length), JSON.stringify(unit))
})

test('time: it grows with the length of the text, however it is built', () => {
  for (const unit of ['. ', '\n', 'a.b.', '"', '` ', 'Да. ', '...', '```\n', ' ', ' \n', '\t'])
    linear((n) => unit.repeat(n / unit.length), JSON.stringify(unit))
})

test('blanks before, between and after pieces are kept, however the text arrives', () => {
  const text = '\n\n  \nOne.   \n\n\n Two!\n\n\n```\n\n a\n\n```\n\n\n  Three'
  const whole = all(text, text.length)
  for (const size of [1, 2, 3, 7]) assert.deepEqual(all(text, size), whole, `by ${size}`)
  assert.equal(whole.join(''), text)
})

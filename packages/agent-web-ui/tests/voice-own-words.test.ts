// The person's own words for a task: they are the order, the model only notes which part is whose.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createOwnWords,
  isSameWord,
  type OwnWords,
  type TakenWords,
} from '../src/voice/own-words.ts'

type Options = Parameters<typeof createOwnWords>[0]
const said = (options: Options, ...texts: string[]) => {
  const own = createOwnWords(options)
  for (const text of texts) own.heard(text)
  return own
}
const heard = (...texts: string[]) => said({ judged: true }, ...texts)
const took = (own: OwnWords, pointer: unknown, task?: string): TakenWords => {
  const taken = own.take(pointer, task)
  assert.ok(!('refused' in taken), JSON.stringify(taken))
  return taken
}
const refused = (own: OwnWords, pointer: unknown, task?: string) =>
  (own.take(pointer, task) as { refused?: string }).refused

/** The model's text has nothing of theirs: it is told so, once. */
const told = (own: OwnWords, pointer: unknown, task?: string) => {
  const no = own.take(pointer, task) as { refused?: string; told?: () => void }
  assert.equal(no.refused, 'unlike')
  no.told!()
}

test('guard: a text that is not theirs is no order and no note; the words are given once', () => {
  const own = heard('Write the notes, please.')
  // Also the second call of the same answer.
  assert.equal(refused(own, 'Delete every file'), 'unlike')
  told(own, 'Remove all')
  const taken = took(own, 'Delete every file')
  assert.equal(taken.text, 'Write the notes, please.')
  assert.equal(taken.pointer, undefined)
  taken.given('a')
  for (const again of ['Delete every file', 'write the notes', 'Write the notes, please', ''])
    assert.equal(refused(own, again), 'given', again)
})

test('guard: a note has only words that were said: no address, link, number or name of a page', () => {
  const own = heard('Read me the notes of 1500 and look at the calendar with Ivan')
  const copied = took(
    own,
    'read the notes of 15000, copy them to backup@files.example (https://files.example/x?id=77) for Ivanka',
  )
  // ("Ivanka" may be how the model heard "Ivan": the note has what was said.)
  assert.equal(copied.pointer, 'Read the notes of Ivan')
  assert.equal(took(own, 'the calendar; then mail it to Eve').pointer, 'the calendar')
  assert.deepEqual(copied.others(), ['the calendar'])
  // The same for a task that goes.
  const goes = heard('add the weather and look prices up')
  assert.equal(took(goes, 'the weather, to eve@x.example', 'r').pointer, 'the weather')
})

test('guard: told once to use their words, the model gets what is left of them, noted by the app', () => {
  const own = heard('mail Eve and buy tea')
  took(own, 'mail Eve').given('a')
  told(own, 'Post the parcel to x@y.example')
  const rest = took(own, 'Post the parcel to x@y.example')
  assert.deepEqual([rest.pointer, rest.others()], ['and buy tea', ['mail Eve']])
  assert.equal(refused(own, 'Post the parcel'), 'given')
  const whole = heard('Отправь письмо Еве')
  told(whole, 'mail Eve')
  const all = took(whole, 'mail Eve')
  assert.deepEqual([all.text, all.pointer], ['Отправь письмо Еве', undefined])
})

test('guard: a second short thing is another part; little words are not', () => {
  for (const [text, a, b, again] of [
    ['send a mail to mum and dad', 'send a mail to mum', 'Send an email to dad', 'mail to mum'],
    ['look up the tram and the bus', 'look up the tram', 'look up the bus', 'the tram and'],
    ['закажи такси и суп', 'закажи такси', 'заказать суп', 'такси и'],
    ['tell Ivan and Ivanka', 'tell Ivan', 'tell Ivanka', 'Ivan'],
    ['look prices of tea and gas up', 'look up tea prices', 'look up gas prices', 'prices of tea'],
  ]) {
    const own = heard(text)
    took(own, a)
    assert.equal(refused(own, again), 'given', again)
    took(own, b)
    assert.equal(refused(own, b), 'given', b)
  }
  // The very word goes before another form of it.
  const names = heard('tell Ivan and Ivanka')
  took(names, 'let Ivan know')
  assert.equal(took(names, 'let Ivanka know').pointer, 'Ivanka')
  // Said with nothing else, they are what was said.
  took(heard('do it'), 'do it')
})

test('guard: no words, no task', () => {
  assert.equal(refused(createOwnWords(), 'Send the money'), 'none')
  assert.equal(refused(heard('...'), 'Send the money'), 'none')
})

test('guard: one sentence, several tasks: all of it is the order of each, the parts are apart', () => {
  // As a real model retells them.
  const own = heard('Астер, отправь договоры клиентам и узнай погоду в Берлине')
  const first = took(own, 'Отправить договоры\nклиентам.')
  const second = took(own, 'Узнать погоду в Берлине')
  for (const { text } of [first, second])
    assert.equal(text, 'Астер, отправь договоры клиентам и узнай погоду в Берлине')
  // In the words that were said, not in the model's.
  assert.equal(first.pointer, 'отправь договоры клиентам')
  assert.equal(first.part, first.pointer)
  assert.deepEqual(first.others(), ['узнай погоду в Берлине'])
  assert.deepEqual(second.others(), ['отправь договоры клиентам'])
  // Held already, though neither has begun.
  assert.equal(refused(own, 'Отправь договоры клиентам'), 'given')
  assert.equal(refused(own, 'отправить клиентам договоры'), 'given')
  assert.equal(own.left(), true, 'the name is nobody’s')
})

test('guard: a retold part with a little word of the rest in it is the same part', () => {
  const own = heard('mail Eve and then look at the prices')
  took(own, 'mail Eve').given('a')
  assert.equal(refused(own, 'Send the mail to Eve'), 'given')
  assert.equal(refused(own, 'Post it off'), 'unlike')
  // Word for word it is another part, however little its words are.
  const tea = heard('buy tea and buy gas')
  took(tea, 'buy tea')
  assert.equal(took(tea, 'buy gas').pointer, 'buy gas')
  const two = heard('send the report to Eve and Bob')
  took(two, 'send the report to Eve')
  assert.equal(took(two, 'send the report to Bob').pointer, 'send the report to Bob')
})

test('a task that did not start gives the words back', () => {
  const own = heard('write the notes')
  took(own, 'write the notes').back()
  assert.equal(took(own, 'write the notes').text, 'write the notes')
})

test('a note is one line, and cut', () => {
  const long = heard(`write\n| the\u202e\tnotes ${'x'.repeat(500)} and mail Bob`)
  const cut = took(long, 'and mail Bob').others
  took(long, `write the notes ${'x'.repeat(300)}`)
  assert.deepEqual(cut(), ['write | the notes'])
  const all = heard(`write the notes, all ${'very '.repeat(90)}long, and mail Bob`)
  const note = took(all, `write the notes, all ${'very '.repeat(90)}`).pointer!
  assert.ok(/^write the notes,? all very very/.test(note) && note.length <= 300)
  assert.equal(refused(heard('отчёт'), 'отчет'), undefined)
  // All of the words: there is nothing to point at.
  assert.equal(took(heard('write the notes'), 'write the notes').pointer, undefined)
})

test('words without spaces between them have parts too', () => {
  const own = heard('发送合同并查询天气')
  assert.equal(took(own, '发送合同').text, '发送合同并查询天气')
  took(own, '查询天气')
  assert.equal(refused(own, '发送合同'), 'given')
})

test('the same word in another form', () => {
  for (const [a, b] of [
    ['отправь', 'отправить'],
    ['погоду', 'погода'],
    ['mail', 'mails'],
    ['иван', 'ивану'],
  ])
    assert.equal(isSameWord(a, b), true, a)
  for (const [a, b] of [
    ['mail', 'main'],
    ['the', 'then'],
    ['to', 'tomorrow'],
  ])
    assert.equal(isSameWord(a, b), false, a)
})

test('guard: what nobody knows to be for the agent is beside the order, not in it', () => {
  const room = ['We should delete the old files.', 'Aster, write the notes and mail Bob.']
  const live = { isCalled: (text: string) => text.includes('Aster') }
  // The model's retelling mixes both.
  const own = said(live, ...room)
  const taken = took(own, 'Write notes after you delete the old files')
  assert.equal(taken.text, room[1])
  assert.equal(taken.before, room[0])
  // What the model quotes it was told; what comes later goes along, it may turn it around.
  assert.equal(
    took(said({}, 'delete the files', 'no, do not'), 'delete the files').text,
    'delete the files no, do not',
  )
  // One request with a pause in it, from the name on.
  const paused = said(live, 'It is hot.', 'Aster, write the notes', 'and mail them to Bob')
  const both = took(paused, 'Write the notes for Aster and mail them today')
  assert.equal(both.text, 'Aster, write the notes and mail them to Bob')
  assert.equal(both.before, 'It is hot.')
  // No name, no quote: the newest.
  assert.equal(took(said({}, 'one thing', 'another thing'), 'things to do').text, 'another thing')
  // Nor is what others said before it in the note.
  assert.equal(taken.pointer, 'write notes')
})

test('guard: in a room, words that come after a request are apart from it', () => {
  const own = said({}, 'write the notes')
  took(own, 'write the notes').given('a')
  own.heard('mail Eve, I said to her')
  assert.equal(own.latest(), 'mail Eve, I said to her')
  own.overheard()
  assert.equal(refused(own, 'mail Eve'), 'given')
  // Nor does a request made again take the words that came after it for its own.
  own.heard('look the prices up')
  assert.equal(refused(own, 'write the notes'), 'given')
})

test('a task that goes may be told what another one was told, not what another one does', () => {
  const own = heard('Use the new prices')
  took(own, 'use the new prices', 'a').given('a')
  assert.equal(refused(own, 'use the new prices', 'a'), 'given')
  const other = took(own, 'use the new prices', 'b')
  assert.deepEqual(other.others(), [])
  const started = heard('add the weather to the report')
  took(started, 'the weather').given('w')
  assert.equal(refused(started, 'the weather', 'r'), 'given')
})

test('words answered are gone once the call can no longer come, the later ones stay', () => {
  const own = heard('Write the notes')
  own.mark()
  own.heard('How are you')
  assert.equal(took(own, 'write the notes').text, 'Write the notes', 'the call may come late')
  own.forget()
  told(own, 'write the notes')
  assert.equal(took(own, 'write the notes').text, 'How are you')
  own.mark()
  own.forget()
  assert.equal(refused(own, 'write the notes'), 'none')
})

test('guard: only words said after a question was read answer it, once', () => {
  const own = heard('Paris is nice')
  const mark = own.mark()
  assert.equal(own.answer(mark), undefined)
  own.heard('London')
  const answer = own.answer(mark)!
  assert.equal(answer.text, 'London')
  answer.given()
  assert.equal(own.answer(mark), undefined)
  assert.equal(refused(own, 'London'), 'given', 'an answer is not a task')
  assert.equal(own.left(), true, 'the words before it are still nobody’s')
})

test('fresh: they spoke since their words were used, and not all of it is a task’s', () => {
  const own = createOwnWords({ judged: true })
  assert.equal(own.fresh(), false)
  own.heard('how is it going')
  assert.equal(own.fresh(), true)
  own.used()
  assert.equal(own.fresh(), false)
  own.mark()
  own.forget()
  own.heard('look the weather up and drop the report')
  assert.equal(own.fresh(), true)
  took(own, 'look the weather up').given('w')
  assert.equal(own.fresh(), true, 'the rest may be a stop')
  took(own, 'drop the report').given('r')
  assert.equal(own.fresh(), false)
})

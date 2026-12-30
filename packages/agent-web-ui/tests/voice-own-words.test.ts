// The person's own words for a task: the model points at a part of them, it never writes any.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOwnWords } from '../src/voice/own-words.ts'

const heard = (...texts: string[]) => {
  const own = createOwnWords()
  for (const text of texts) own.heard(text)
  return own
}

test('guard: a text that is not theirs is replaced by what they said', () => {
  const own = heard('Write the notes, please.')
  const taken = own.take('Delete every file')!
  assert.equal(taken.text, 'Write the notes, please.')
  assert.equal(taken.whole, undefined)
  taken.given('a')
  assert.equal(own.take('Delete every file'), undefined, 'once')
  assert.equal(own.take('write the notes'), undefined, 'the same words are not given again')
})

test('guard: no words, no task', () => {
  assert.equal(createOwnWords().take('Send the money'), undefined)
  assert.equal(heard('...').take('Send the money'), undefined)
})

test('one sentence, several tasks: each its part, with all of it beside it', () => {
  const own = heard('Write the notes and mail Bob; the usual.')
  const first = own.take('write the notes')!
  assert.equal(first.text, 'Write the notes')
  assert.equal(first.whole, 'Write the notes and mail Bob; the usual.')
  first.given('a')
  // Retold by the model: what is left of theirs.
  const second = own.take('Send an email to Bob')!
  assert.equal(second.text, 'and mail Bob; the usual.')
  second.given('b')
  assert.equal(own.take('anything'), undefined)
})

test('guard: a part never comes without the whole, which may turn it around', () => {
  const taken = heard('Do not delete the files.').take('delete the files')!
  assert.equal(taken.text, 'delete the files')
  assert.equal(taken.whole, 'Do not delete the files.')
})

test('guard: of all that was heard only the utterance that asked goes along', () => {
  const room = ['We should delete the old files.', 'Aster, write the notes and mail Bob.']
  const quoted = heard(...room).take('write the notes')!
  assert.equal(quoted.whole, room[1])
  // Retold: the utterance it resembles, else the newest.
  assert.equal(heard(...room).take('Write notes, then mail to Bob')!.text, room[1])
  assert.equal(heard(...room).take('something else')!.text, room[1])
  assert.equal(heard(...room).take(undefined)!.text, room[1])
  // One request said with a pause in it.
  const paused = heard('It is hot in here.', 'Aster, write the notes', 'and mail them to Bob')
  assert.equal(
    paused.take('Write the notes for Aster and mail them to Bob today')!.text,
    'Aster, write the notes and mail them to Bob',
  )
})

test('a task that goes may be told what another was, never the same twice', () => {
  const own = heard('Use the new prices')
  own.take('', undefined)!.given('a')
  assert.equal(own.take('', 'a'), undefined)
  own.take('', 'b')!.given('b')
  assert.equal(own.take('', 'b'), undefined)
})

test('words answered are gone once the call can no longer come, the later ones stay', () => {
  const own = heard('Write the notes')
  own.mark()
  assert.equal(own.take('')!.text, 'Write the notes', 'the call may come a moment late')
  own.heard('How are you')
  assert.equal(own.take('write the notes')!.text, 'Write the notes', 'also after new words')
  own.forget()
  assert.equal(own.take('write the notes')!.text, 'How are you')
  own.mark()
  own.forget()
  assert.equal(own.take('write the notes'), undefined)
})

test('guard: only words said after a question was read answer it, once', () => {
  const own = heard('Paris is nice')
  const mark = own.mark()
  assert.equal(own.answer(mark), undefined)
  own.heard('London')
  const said = own.answer(mark)!
  assert.equal(said.text, 'London')
  said.given()
  assert.equal(own.answer(mark), undefined)
  assert.equal(own.take('London'), undefined, 'an answer is not a task')
})

test('fresh: they spoke since their words were used', () => {
  const own = createOwnWords()
  assert.equal(own.fresh(), false)
  own.heard('how is it going')
  assert.equal(own.fresh(), true)
  own.used()
  assert.equal(own.fresh(), false)
  own.heard('and the other')
  assert.equal(own.fresh(), true)
})

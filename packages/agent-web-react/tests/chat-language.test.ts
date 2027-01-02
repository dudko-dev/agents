// A chat's own language in React: `useAgent` hands it to the controller, and Listen speaks a
// message in the language it was written in.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useReadAloud } from '../dist/index.js'

test('Listen takes the language the text was written in, before the interface’s', async () => {
  const asked: (string | undefined)[] = []
  const speak = (_text: string, options: { lang?: string } = {}) => {
    asked.push(options.lang)
    return { done: Promise.resolve(), stop() {}, pause() {}, resume() {} }
  }
  const hook = renderHook(() => useReadAloud(speak, 'en-US'), undefined, {})
  await hook.settle(() => hook.result.current !== undefined, 'the hook')
  // Written while the chat spoke Spanish: read in Spanish, though the interface is English now.
  hook.result.current.start('a', 'El informe está listo.', 'es-ES')
  // Written before chats had a language: as it always was.
  hook.result.current.start('b', 'The report is ready.')
  // The text's letters still decide: a Russian answer is not given to an English voice.
  hook.result.current.start('c', 'Отчёт готов.', 'en-US')
  assert.equal(asked[0], 'es-ES')
  assert.equal(asked[1], 'en-US')
  assert.match(asked[2] ?? '', /^ru/)
})

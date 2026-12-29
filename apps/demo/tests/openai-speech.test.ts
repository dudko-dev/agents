// The demo's OpenAI speech model is what the key's own list has (`src/openai-speech.ts`).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listedOpenaiSpeechModel, openaiSpeechModel } from '../src/openai-speech.ts'

const list = (...ids: string[]) => ({ object: 'list', data: ids.map((id) => ({ id })) })

test('the first of the speech models the list names; none, none', () => {
  assert.equal(openaiSpeechModel(list('tts-1', 'gpt-4o-mini-tts')), 'gpt-4o-mini-tts')
  assert.equal(openaiSpeechModel(list('whisper-1', 'tts-1')), 'tts-1')
  assert.equal(openaiSpeechModel(list('gpt-realtime-2.1-mini', 'gpt-transcribe')), undefined)
  assert.equal(openaiSpeechModel({}), undefined)
  assert.equal(openaiSpeechModel(null), undefined)
})

test('asked of OpenAI with the key; a list that cannot be read names none', async () => {
  const asked: [string, unknown][] = []
  const answering =
    (res: Response): typeof fetch =>
    async (url, init) => {
      asked.push([String(url), init?.headers])
      return res
    }
  assert.equal(
    await listedOpenaiSpeechModel('sk-test', answering(Response.json(list('tts-1')))),
    'tts-1',
  )
  assert.deepEqual(asked, [
    ['https://api.openai.com/v1/models', { authorization: 'Bearer sk-test' }],
  ])
  const refused = Response.json(list('tts-1'), { status: 401 })
  assert.equal(await listedOpenaiSpeechModel('sk-test', answering(refused)), undefined)
  assert.equal(
    await listedOpenaiSpeechModel('sk-test', async () => {
      throw new TypeError('Failed to fetch')
    }),
    undefined,
  )
})

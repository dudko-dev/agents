// The notes board's tools answer from the board as it is, not from what React has rendered. A
// server render is the hook without a commit: no setState updater ever runs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { useNotesBoard, type NotesBoard } from '../src/notes.ts'

const board = (): NotesBoard => {
  let out: NotesBoard | undefined
  renderToString(
    createElement(() => {
      out = useNotesBoard()
      return null
    }),
  )
  return out!
}

test('update_note says ok for a note that is there, before React has rendered anything', async () => {
  const { tools, describeState } = board()
  const call = (name: string, input: unknown) =>
    (tools[name] as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, {})
  const { id } = (await call('add_note', { text: 'draft' })) as { id: number }
  assert.deepEqual(await call('update_note', { id, color: 'red' }), { ok: true })
  assert.deepEqual(await call('list_notes', {}), {
    notes: [{ id, text: 'draft', color: 'red' }],
  })
  assert.deepEqual(await call('update_note', { id: id + 1, text: 'x' }), { ok: false })
  await call('remove_note', { id })
  assert.deepEqual(await call('update_note', { id, text: 'x' }), { ok: false })
  assert.equal(describeState(), 'The board is empty.')
})

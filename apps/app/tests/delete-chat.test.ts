// A chat deleted outside the chat screen ("Reset this chat" after a crash): the chat, then the
// agent's memory of it. (On the chat screen the package's hook does both.)
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import 'fake-indexeddb/auto'
import { deleteChat, getChats, getSessions } from '../src/state/stores.ts'

const save = async (id: string) => {
  await getChats().put({ id, title: id, createdAt: 1, updatedAt: 1, messages: [] })
  await getSessions().append(id, { role: 'user', content: id })
}

test('the chat and the agent’s memory of it go; another chat’s memory stays', async () => {
  await save('gone')
  await save('kept')
  await deleteChat('gone')
  assert.equal(await getChats().get('gone'), undefined)
  assert.deepEqual(await getSessions().load('gone'), [])
  assert.equal((await getSessions().load('kept')).length, 1)
})

test('memory that cannot be cleared: the chat is deleted all the same, and it is said', async (t) => {
  await save('stuck')
  const warned = mock.method(console, 'warn', () => {})
  const clear = mock.method(getSessions(), 'clear', async () => {
    throw new Error('the memory is stuck')
  })
  t.after(() => {
    warned.mock.restore()
    clear.mock.restore()
  })
  await deleteChat('stuck')
  assert.equal(await getChats().get('stuck'), undefined)
  assert.equal(warned.mock.callCount(), 1)
  assert.match(String(warned.mock.calls[0].arguments[1]), /the memory is stuck/)
})

test('a chat that cannot be deleted keeps its memory', async (t) => {
  await save('stays')
  const del = mock.method(getChats(), 'delete', async () => {
    throw new Error('the chat is stuck')
  })
  t.after(() => del.mock.restore())
  await assert.rejects(deleteChat('stays'), /the chat is stuck/)
  assert.equal((await getSessions().load('stays')).length, 1)
})

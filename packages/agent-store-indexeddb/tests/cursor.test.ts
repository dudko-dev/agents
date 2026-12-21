// Keyset cursors (cursor.ts): bound to the operation and the arguments, and nothing else decodes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindingOf, decodeCursor, encodeCursor } from '../src/cursor.ts'
import { StorageError } from '../src/ports.ts'

const refuses = (f: () => unknown): void =>
  assert.throws(f, (e) => e instanceof StorageError && e.code === 'invalid_cursor')

test('a cursor comes back as the key it was made of', () => {
  const bind = bindingOf({ chatId: 'c' }, 'local')
  const key = [1234567890123, 'ordinary id', -0.5]
  assert.deepEqual(
    decodeCursor('messages.list', bind, 'nsn', encodeCursor('messages.list', bind, key)),
    key,
  )
  const odd = [0, '日本語 \u{1f600} / %']
  assert.deepEqual(decodeCursor('x', bind, 'ns', encodeCursor('x', bind, odd)), odd)
})

test('the binding follows the owner and every argument but the page size and the cursor', () => {
  const base = bindingOf({ chatId: 'c', limit: 5, cursor: 'zzz' }, 'local')
  assert.equal(bindingOf({ chatId: 'c' }, 'local'), base)
  assert.equal(bindingOf({ limit: 9, chatId: 'c' }, 'local'), base)
  assert.notEqual(bindingOf({ chatId: 'd' }, 'local'), base)
  assert.notEqual(bindingOf({ chatId: 'c' }, 'other'), base)
  assert.notEqual(bindingOf({ chatId: 'c', fromOrd: 1 }, 'local'), base)
  // The `owner` argument is the owner (it is given beside, and not hashed twice).
  assert.equal(bindingOf({ chatId: 'c', owner: 'other' }, 'local'), base)
  assert.match(base, /^[0-9a-f]{16}$/)
})

test('1 and 1.0 are one argument, and the order of the keys does not matter', () => {
  assert.equal(bindingOf({ a: 1, b: 2 }, 'o'), bindingOf({ b: 2, a: 1.0 }, 'o'))
})

test('a cursor of another operation, other arguments or another shape is invalid_cursor', () => {
  const bind = bindingOf({ chatId: 'c' }, 'local')
  const cursor = encodeCursor('messages.list', bind, [1, 'm'])
  refuses(() => decodeCursor('chats.list', bind, 'ns', cursor))
  refuses(() => decodeCursor('messages.list', bindingOf({ chatId: 'd' }, 'local'), 'ns', cursor))
  refuses(() => decodeCursor('messages.list', bind, 'n', cursor))
  refuses(() => decodeCursor('messages.list', bind, 'sn', cursor))
  refuses(() => decodeCursor('messages.list', bind, 'nss', cursor))
})

test('what is not a cursor at all is invalid_cursor, never another error', () => {
  const bind = bindingOf({}, 'local')
  for (const bad of ['', 'x', '!!!!', 'e30', 'W10', btoa('not json'), btoa('[1,2]'), '\u{1f600}']) {
    refuses(() => decodeCursor('op', bind, 'n', bad))
  }
  // A number that is not a number.
  const nan = Buffer.from(JSON.stringify(['op', bind, 'x']), 'utf8').toString('base64url')
  refuses(() => decodeCursor('op', bind, 'n', nan))
})

test('a cursor has no padding and no characters that need escaping in a URL', () => {
  const bind = bindingOf({}, 'local')
  for (let n = 0; n < 20; n += 1) {
    const c = encodeCursor('op', bind, ['x'.repeat(n), n])
    assert.match(c, /^[A-Za-z0-9_-]+$/)
  }
})

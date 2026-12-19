// The small rules the scenarios lean on, pinned on their own: the string order, the encoding of a
// holder's key, the scenario macros, and what the invariant checker catches.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareCodePoints, encodeRefPart, refId } from '../src/contract.ts'
import { checkInvariants, type Tables } from '../src/invariants.ts'
import { expandMacros } from '../src/macros.ts'

test('strings are ordered by code point, as the bytes of their UTF-8 are', () => {
  assert.ok(compareCodePoints('\uFF5E', '\u{1F600}') < 0)
  assert.ok(
    '\u{1F600}' < '\uFF5E',
    'the native order is the other way: why a backend compares itself',
  )
  assert.ok(compareCodePoints('Z', 'a') < 0 && compareCodePoints('a', 'ab') < 0)
  assert.equal(compareCodePoints('same', 'same'), 0)
  // The same answer as a byte comparison, on random text across the planes.
  let seed = 12345
  const next = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  const alphabet = [
    'a',
    'Z',
    '0',
    '\u00E9',
    '\u07FF',
    '\u0800',
    '\uD7FF',
    '\uE000',
    '\uFF5E',
    '\uFFFD',
    '\u{10000}',
    '\u{1F600}',
    '\u{10FFFF}',
  ]
  const word = (): string =>
    Array.from({ length: 1 + next(4) }, () => alphabet[next(alphabet.length)]!).join('')
  for (let i = 0; i < 2000; i += 1) {
    const a = word()
    const b = word()
    assert.equal(
      Math.sign(compareCodePoints(a, b)),
      Math.sign(Buffer.compare(Buffer.from(a), Buffer.from(b))),
      JSON.stringify([a, b]),
    )
  }
})

test("a holder's key is its parts percent-encoded as UTF-8 and joined by a slash", () => {
  assert.equal(encodeRefPart('a b'), 'a%20b')
  assert.equal(encodeRefPart('\u00E9'), '%C3%A9')
  assert.equal(encodeRefPart('a/b'), 'a%2Fb')
  assert.equal(encodeRefPart('AZaz09-._~'), 'AZaz09-._~')
  assert.equal(encodeRefPart('\u{1F600}'), '%F0%9F%98%80')
  assert.equal(encodeRefPart('100%'), '100%25')
  assert.equal(refId('a/b', 'c'), 'a%2Fb/c')
  assert.equal(refId('workspace', 'dir/x.txt'), 'workspace/dir%2Fx.txt')
})

test('the scenario macros', () => {
  assert.equal(expandMacros({ $bytes: { fill: 65, length: 3 } }), 'QUFB')
  assert.equal(expandMacros({ $bytes: { length: 2 } }), 'AAA=')
  assert.equal(expandMacros({ $repeat: { text: 'ab', times: 3 } }), 'ababab')
  assert.deepEqual(expandMacros({ a: [{ $repeat: { text: 'x', times: 2 } }], b: 1 }), {
    a: ['xx'],
    b: 1,
  })
  // Only an object that is nothing but the macro is one.
  assert.deepEqual(expandMacros({ $repeat: { text: 'x', times: 2 }, other: 1 }), {
    $repeat: { text: 'x', times: 2 },
    other: 1,
  })
  const v1 = expandMacros({ $file: 'fixtures/schema/v1.json#/tables/meta' })
  assert.deepEqual(v1, [{ key: 'schema_version', value: '1' }])
})

// The SHA-256 of nothing: the name of the empty blob the sound store below holds.
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

const good = (): Tables => ({
  owner_state: [{ ownerId: 'local', changeSeq: 3, vectorsModel: null }],
  chats: [
    { ownerId: 'local', id: 'c', changeSeq: 2, deletedAt: null },
    { ownerId: 'local', id: 'd', changeSeq: 1, deletedAt: 5 },
  ],
  messages: [{ ownerId: 'local', chatId: 'c', msgId: 'm', changeSeq: 3, deletedAt: null }],
  session_messages: [
    { ownerId: 'local', sessionId: 's', seq: 1 },
    { ownerId: 'local', sessionId: 's', seq: 2 },
  ],
  run_journal: [
    { ownerId: 'local', runId: 'r', entryId: 'a', n: 2 },
    { ownerId: 'local', runId: 'r', entryId: 'b', n: 1 },
  ],
  files: [],
  blobs: [
    { ownerId: 'local', sha256: EMPTY, size: 0, complete: true, createdAt: 0, lastTouched: 0 },
  ],
  blob_parts: [{ ownerId: 'local', sha256: EMPTY, idx: 0, data: '' }],
  blob_refs: [{ ownerId: 'local', sha256: EMPTY, refKind: 'message', refId: 'c/m' }],
})

test('the invariant checker accepts a sound store and names each way one is not', () => {
  assert.deepEqual(checkInvariants(good()), [])
  const broken = (mutate: (t: Tables) => void): string[] => {
    const t = good()
    mutate(t)
    return checkInvariants(t)
  }
  assert.match(broken((t) => (t.chats![0]!.changeSeq = 9))[0]!, /above the owner's counter/)
  assert.match(broken((t) => (t.chats![0]!.changeSeq = 1))[0]!, /also on/)
  assert.match(broken((t) => (t.owner_state = []))[0]!, /no owner_state/)
  assert.match(broken((t) => (t.session_messages![1]!.seq = 3))[0]!, /seq is not 1\.\.n/)
  assert.match(broken((t) => (t.run_journal![0]!.n = 1))[0]!, /n is not 1\.\.n/)
  assert.match(broken((t) => (t.blob_refs![0]!.sha256 = 'x'))[0]!, /blob that is not there/)
  assert.match(broken((t) => (t.blobs![0]!.complete = false))[0]!, /incomplete blob/)
  assert.match(broken((t) => (t.blob_refs![0]!.refId = 'c/other'))[0]!, /held by no live record/)
  assert.match(broken((t) => (t.chats![0]!.deletedAt = 7))[0]!, /live in a chat that is not/)
  // Bytes: parts that are the blob, a grace that does not start before it, a legacy key that
  // encodes to the key.
  assert.match(broken((t) => (t.blobs![0]!.size = 1))[0]!, /parts are 0 bytes, not 1/)
  assert.match(broken((t) => (t.blob_parts![0]!.idx = 1))[0]!, /not 0\.\.k-1/)
  assert.match(broken((t) => (t.blob_parts![0]!.data = 'AA=='))[0]!, /parts are 1 bytes, not 0/)
  assert.match(
    broken((t) => {
      t.blobs![0]!.size = 1
      t.blob_parts![0]!.data = 'AA=='
    })[0]!,
    /do not hash to its name/,
  )
  assert.deepEqual(
    broken((t) => (t.blob_parts = [])),
    [],
    'an empty blob needs no part',
  )
  assert.match(
    broken((t) => (t.blobs![0]!.lastTouched = -1))[0]!,
    /lastTouched is before createdAt/,
  )
  assert.match(broken((t) => (t.blobs = []))[0]!, /a part of a blob that is not there/)
  assert.match(
    broken((t) => {
      t.messages![0]!.legacyKey = 'a\nb'
    })[0]!,
    /legacyKey is not what this key encodes/,
  )
  assert.deepEqual(
    broken((t) => {
      t.messages![0]!.msgId = 'm%0A'
      t.messages![0]!.legacyKey = 'm\n'
      t.blob_refs![0]!.refId = 'c/m%250A'
    }).filter((x) => /legacyKey/.test(x)),
    [],
  )
  assert.match(
    broken((t) => {
      t.files = [
        {
          ownerId: 'local',
          ns: 'w',
          path: 'p',
          size: 1,
          sha256: EMPTY,
          inline: null,
          changeSeq: 3,
          deletedAt: null,
        },
      ]
      t.messages = []
      t.blob_refs = []
    })[0]!,
    /live file has no reference/,
  )
  assert.match(
    broken((t) => {
      t.files = [
        {
          ownerId: 'local',
          ns: 'w',
          path: 'p',
          size: 5,
          sha256: null,
          inline: 'AA==',
          changeSeq: 3,
          deletedAt: null,
        },
      ]
      t.messages = []
      t.blob_refs = []
    })[0]!,
    /size is not the inline/,
  )
})

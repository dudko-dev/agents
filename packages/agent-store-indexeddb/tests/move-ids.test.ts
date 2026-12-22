// The ids a move gives (move/ids.ts): the contract's rules for a message with no id, an id that
// breaks the id rules, and a repeated id; and the lists the old databases are opened at.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { ID_MAX_CHARS } from '../src/ports.ts'
import {
  base32,
  breaksIdRules,
  generatedMessageId,
  keyOf,
  uniqueMessageIds,
} from '../src/move/ids.ts'
import {
  LOCAL_DATABASE,
  NEVER_READ,
  OLD_DATABASES,
  PREVIOUS_VERSIONS,
  STEPS,
} from '../src/move/plan.ts'

// RFC 4648 base32, lower case, no padding - written here on its own, a character at a time.
const reference = (bytes: Buffer): string => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let bits = ''
  for (const b of bytes) bits += b.toString(2).padStart(8, '0')
  let out = ''
  for (let i = 0; i < bits.length; i += 5)
    out += alphabet[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
  return out
}

test('base32 is RFC 4648 (lower case, no padding) for every length', () => {
  assert.equal(base32(new Uint8Array(0)), '')
  assert.equal(base32(new TextEncoder().encode('foobar')), 'mzxw6ytboi')
  for (let n = 0; n <= 40; n += 1) {
    const bytes = createHash('sha512').update(String(n)).digest().subarray(0, n)
    assert.equal(base32(bytes), reference(bytes), `length ${n}`)
  }
})

test('the id of a message with no id is legacy- and the base32 of the SHA-256 of "<chat>\\n<index>"', () => {
  for (const [chat, index] of [
    ['c1', 0],
    ['c1', 7],
    ['with space', 1],
    ['\u00e9', 12],
  ] as const) {
    const digest = createHash('sha256').update(`${chat}\n${index}`).digest()
    assert.equal(generatedMessageId(chat, index), `legacy-${reference(digest)}`)
  }
  assert.notEqual(generatedMessageId('c1', 0), generatedMessageId('c1', 1))
  assert.notEqual(generatedMessageId('c1', 0), generatedMessageId('c2', 0))
})

test('an id that the ports cannot hold is told, one that they can is not', () => {
  for (const bad of ['', 'a\u0001b', 'a\u007fb', 'x'.repeat(ID_MAX_CHARS + 1)]) {
    assert.equal(breaksIdRules(bad), true, JSON.stringify(bad).slice(0, 20))
  }
  for (const good of [
    'a',
    'a:b',
    'x'.repeat(ID_MAX_CHARS),
    '\u{1F600}'.repeat(ID_MAX_CHARS),
    ' ',
  ]) {
    assert.equal(breaksIdRules(good), false, JSON.stringify(good).slice(0, 20))
  }
})

test('a key that is not an id is made one and keeps what it was', () => {
  assert.deepEqual(keyOf('plain'), { id: 'plain' })
  const odd = keyOf('bad\u0001id')
  assert.equal(odd.id, 'bad%01id')
  assert.equal(odd.legacyKey, 'bad\u0001id')
})

test('a repeated id: the first keeps it, a later one gets ~k for the smallest free k', () => {
  assert.deepEqual(uniqueMessageIds(['a', 'b', 'c']), ['a', 'b', 'c'])
  assert.deepEqual(uniqueMessageIds(['a', 'a', 'a']), ['a', 'a~2', 'a~3'])
  // An id the chat already has as given is never taken, though it comes later.
  assert.deepEqual(uniqueMessageIds(['a', 'a', 'a~2']), ['a', 'a~3', 'a~2'])
  const ids = uniqueMessageIds(['a', 'b', 'a', 'b', 'a'])
  assert.equal(new Set(ids).size, ids.length)
  // Nothing is dropped and the same list gives the same ids.
  assert.deepEqual(uniqueMessageIds(['a', 'a']), uniqueMessageIds(['a', 'a']))
  const long = 'x'.repeat(ID_MAX_CHARS)
  const cut = uniqueMessageIds([long, long])
  assert.equal(cut[0], long)
  assert.equal([...cut[1]!].length <= ID_MAX_CHARS, true)
  assert.notEqual(cut[1], long)
})

test('the plan: every old database is shut out (opened above what the previous release opens)', () => {
  assert.deepEqual(Object.keys(OLD_DATABASES).sort(), Object.keys(PREVIOUS_VERSIONS).sort())
  for (const name of Object.keys(PREVIOUS_VERSIONS) as (keyof typeof PREVIOUS_VERSIONS)[]) {
    assert.equal(OLD_DATABASES[name], PREVIOUS_VERSIONS[name] + 1, name)
  }
})

test('the plan: no step reads the vault, and every step has its own name', () => {
  for (const [database, stores] of Object.entries(NEVER_READ)) {
    for (const step of STEPS) {
      if (step.database !== database) continue
      assert.equal(
        stores.includes(step.store),
        false,
        `${step.name} reads ${database}.${step.store}`,
      )
    }
  }
  assert.equal(new Set(STEPS.map((s) => s.name)).size, STEPS.length)
  for (const step of STEPS) {
    assert.equal(step.name, `${step.database}.${step.store}`)
    assert.equal(
      step.database === LOCAL_DATABASE || step.database in OLD_DATABASES,
      true,
      `${step.name}: ${step.database} is not an old database`,
    )
  }
  // The keystore and the app's own list of MCP servers are named nowhere as a step.
  assert.equal(
    STEPS.some((s) => s.name === 'agent-app.keys' || s.name === 'agent-app.secrets'),
    false,
  )
})

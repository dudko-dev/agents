// The rules of saving a chat that another window may have saved (reference/merge.ts), held to the
// fixtures in fixtures/merge: the answers of the real `mergeChatRecord` / `chatTitle` of
// @dudko.dev/agent-web-ui, and the positions of a result.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { MERGE_FAULTS, chatTitle, mergeChat, oneLine, placeOrds } from '../reference/merge.ts'
import { answer, staleMerge, titleOf } from '../scripts/merge-fixtures.ts'
import { MERGE_ORD_PATH, loadMergeCases } from '../src/merge-cases.ts'

interface IOrdFile {
  protocolVersion: string
  cases: { name: string; have: (number | null)[]; ords: number[]; renumbered: boolean }[]
}
const ordFile = (): IOrdFile => JSON.parse(readFileSync(MERGE_ORD_PATH, 'utf8')) as IOrdFile

test('the fixtures are the answers of the real functions today (a change to either is regenerated: `pnpm --filter @dudko.dev/agent-protocol storage:merge`)', () => {
  assert.equal(staleMerge(), false)
})

test("the fixtures are well formed, and most of them are the web app's own answers", () => {
  const file = loadMergeCases()
  assert.equal(file.protocolVersion, '1')
  for (const list of [file.merge, file.titles]) {
    const names = list.map((c) => c.name)
    assert.equal(new Set(names).size, names.length, 'names are unique')
    assert.ok(list.length >= 25)
    const own = list.filter((c) => c.origin === 'agent-web-ui').length
    assert.ok(own >= list.length - 5, 'only a few cases are where the contract differs')
    assert.ok(list.some((c) => c.origin === 'contract'))
  }
  const ord = ordFile()
  assert.equal(ord.protocolVersion, '1')
  assert.ok(ord.cases.length >= 15)
  assert.equal(new Set(ord.cases.map((c) => c.name)).size, ord.cases.length)
})

test("where the contract differs from the web app's function, the function really answers otherwise", () => {
  const file = loadMergeCases()
  for (const c of file.merge.filter((x) => x.origin === 'contract')) {
    assert.ok(!isDeepStrictEqual(answer(c.input), c.output), `${c.name}: the function agrees now`)
  }
  for (const c of file.titles.filter((x) => x.origin === 'contract')) {
    assert.notEqual(titleOf(c.messages, c.texts), c.title, `${c.name}: the function agrees now`)
  }
})

test('mergeChat answers every merge case', () => {
  for (const c of loadMergeCases().merge) {
    const out = mergeChat(c.input)
    assert.deepEqual({ merged: out.merged, record: out.record }, c.output, c.name)
    // `placed` says where each message came from.
    assert.equal(out.placed.length, out.record.messages.length, c.name)
    out.placed.forEach((p, i) => {
      const from = p.source === 'stored' ? c.input.stored!.messages : c.input.view.messages
      assert.ok(p.index >= 0 && p.index < from.length, `${c.name}: placed ${i}`)
    })
  }
})

test('chatTitle answers every title case', () => {
  for (const c of loadMergeCases().titles) {
    assert.equal(chatTitle(c.messages, c.texts), c.title, c.name)
  }
})

test('placeOrds answers every position case', () => {
  for (const c of ordFile().cases) {
    assert.deepEqual(placeOrds(c.have), { ords: c.ords, renumbered: c.renumbered }, c.name)
    // Whatever it answers is strictly increasing, and keeps what it kept.
    for (let i = 1; i < c.ords.length; i += 1) assert.ok(c.ords[i]! > c.ords[i - 1]!, c.name)
    if (!c.renumbered) c.have.forEach((h, i) => h === null || assert.equal(c.ords[i], h, c.name))
  }
})

test('white space is what ECMAScript calls so; the other C0 controls and DEL are dropped', () => {
  for (let cp = 0; cp <= 0x10ffff; cp += 1) {
    const ch = String.fromCodePoint(cp)
    const space = /\s/.test(ch)
    const dropped = !space && (cp < 0x20 || cp === 0x7f)
    assert.equal(oneLine(ch), space || dropped ? '' : ch, `U+${cp.toString(16)}`)
    // A control character is not a space: what it stands between is one word.
    if (cp < 0x80) assert.equal(oneLine(`a${ch}b`), space ? 'a b' : dropped ? 'ab' : `a${ch}b`)
  }
})

test('every wrong variant of the rules fails a fixture it is meant to', () => {
  const file = loadMergeCases()
  const ord = ordFile()
  const failing = (fault: string): string[] => {
    const faults = new Set([fault])
    const out: string[] = []
    for (const c of file.merge) {
      const got = mergeChat(c.input, faults)
      if (!isDeepStrictEqual({ merged: got.merged, record: got.record }, c.output)) out.push(c.name)
    }
    for (const c of file.titles)
      if (chatTitle(c.messages, c.texts, faults) !== c.title) out.push(c.name)
    for (const c of ord.cases) {
      const got = placeOrds(c.have, faults)
      if (!isDeepStrictEqual(got, { ords: c.ords, renumbered: c.renumbered })) out.push(c.name)
    }
    return out
  }
  for (const fault of MERGE_FAULTS) {
    assert.ok(failing(fault).length > 0, `${fault}: no fixture fails`)
  }
})

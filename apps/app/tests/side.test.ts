// The one choice of where the app's data is (`state/side.ts`): with the storage ports chosen,
// everything that makes or reads a store writes to their backend, and none of the app's old
// databases is made; and the choice is refused once a store has been asked for.
//
// One process, one choice: the tests below run in order on one backend.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { createMemoryBackend } from '../../../packages/agent-protocol/storage/reference/memory.ts'
import { readLastBackup, writeLastBackup } from '../src/backup/last-backup.ts'
import { getWorkspace } from '../src/files/workspace.ts'
import { getLessonsStore } from '../src/memory/lesson-store.ts'
import { getFactsStore } from '../src/memory/store.ts'
import { getSkillsStore } from '../src/skills/store.ts'
import { deleteModels, getModels, putModels } from '../src/state/models-db.ts'
import {
  onSettingsWritten,
  readSettings,
  updateSettings,
  writeSettings,
} from '../src/state/settings.ts'
import { choosePortSide, portSide } from '../src/state/side.ts'
import { getChats, getSessions } from '../src/state/stores.ts'
import { portStores } from '../src/storage/side.ts'
import { forgetClip, keepClip, keptClip } from '../src/voice-clone/clips.ts'

const backend = createMemoryBackend()
const ports = portStores(backend)
choosePortSide(ports)

test('the choice is made once: a second one is refused before anything has asked too', () => {
  assert.throws(() => choosePortSide(portStores(createMemoryBackend())), /made once/)
  assert.equal(portSide(), ports)
})

const kv = async (ns: string) =>
  ((await backend.call('kv.list', { ns })) as { items: { key: string }[] }).items.map((i) => i.key)
const count = async (op: string, args: Record<string, unknown> = {}) =>
  ((await backend.call(op, args)) as { items: unknown[] }).items.length

test('the saved chats and the transcripts', async () => {
  await getChats().put({
    id: 'c1',
    title: 'One',
    createdAt: 1,
    updatedAt: 2,
    messages: [{ id: 'm1', role: 'user', content: 'hi' }],
  } as never)
  assert.equal(await count('chats.list'), 1)
  assert.deepEqual(
    (await getChats().list()).map((c) => c.title),
    ['One'],
  )
  await getSessions().append('c1', { role: 'user', content: 'hi' })
  assert.equal((await ports.sessions.load('c1')).length, 1)
})

test('the files, the notes, the lessons and the skills', async () => {
  await getWorkspace().write('/a.txt', 'x')
  assert.equal(await count('files.list', { ns: 'workspace' }), 1)

  const facts = getFactsStore()
  assert.equal(facts, ports.facts)
  assert.ok((await facts.add('likes tea', 'person')).ok)
  assert.equal(await count('memory.list'), 1)

  const lessons = getLessonsStore()
  await lessons.save({
    name: 'tea',
    description: 'How tea is brewed',
    content: 'Warm the pot, then pour water just off the boil over the leaves.',
  })
  assert.equal(await count('lessons.list'), 1)
  // A row no file comes of (damaged, or written by something else): "Forget everything" means
  // it too, which is the ports' own `clear`.
  await backend.call('lessons.put', { id: 'damaged', json: { note: 'x' } })
  await lessons.clear()
  assert.equal(await count('lessons.list'), 0)

  const skills = getSkillsStore([])
  await skills.save({
    name: 'greet',
    description: 'd',
    content: 'say hello',
    files: [],
    skipped: [],
    guessed: false,
  })
  assert.equal(await count('skills.list'), 1)
})

test('the model records and a voice clip', async () => {
  await putModels({ provider: 'openai', overrides: { cheap: 'x' } } as never)
  assert.equal((await getModels('openai'))?.overrides.cheap, 'x')
  assert.equal((await kv('models')).length, 1)
  await deleteModels('openai')
  assert.equal(await getModels('openai'), undefined)

  assert.equal(await keepClip('me', new Blob(['abc'], { type: 'audio/wav' })), true)
  assert.equal(await (await keptClip('me'))?.text(), 'abc')
  await forgetClip('me')
  assert.equal(await keptClip('me'), undefined)
})

test('the settings: read, changed, restored, and the change is told', async () => {
  assert.equal(await ports.settings.load(), true)
  const told: string[] = []
  const off = onSettingsWritten((s) => told.push(s.appearance))
  updateSettings({ appearance: 'paper' })
  assert.equal(readSettings().appearance, 'paper')
  writeSettings({ ...readSettings(), appearance: 'glass' })
  await ports.settings.flush()
  off()
  assert.deepEqual(told, ['paper'])
  const stored = async () =>
    (
      (await backend.call('kv.get', { ns: 'settings', key: 'app' })) as {
        json: { appearance: string; language: string }
      }
    ).json
  assert.equal((await stored()).appearance, 'glass')

  // A change is a patch over what is stored then: what another tab wrote meanwhile stays.
  await backend.call('kv.put', {
    ns: 'settings',
    key: 'app',
    json: { ...(await stored()), language: 'de' },
  })
  updateSettings({ appearance: 'contrast' })
  await ports.settings.flush()
  assert.deepEqual([(await stored()).appearance, (await stored()).language], ['contrast', 'de'])
})

test('the time of the last backup', async () => {
  assert.equal(readLastBackup(), undefined)
  writeLastBackup(1234)
  assert.equal(readLastBackup(), 1234)
  await ports.settings.flush()
  const row = (await backend.call('kv.get', { ns: 'settings', key: 'last-backup' })) as {
    json: number
  }
  assert.equal(row.json, 1234)
})

test('none of the app’s old databases was made', async () => {
  assert.deepEqual(await indexedDB.databases(), [])
})

test('the choice comes before anything asks: after that it is refused', () => {
  assert.equal(portSide(), ports)
  assert.throws(() => choosePortSide(portStores(createMemoryBackend())), /before anything asks/)
  assert.equal(portSide(), ports)
})

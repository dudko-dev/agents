import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'

/**
 * Several tabs of the app (an installed window and a browser tab share the storage): what a tab
 * does when another one changes something. Node's BroadcastChannel carries the core's notices
 * between two objects of the same name as a browser does between tabs; a "page of the origin"
 * here is a raw channel, which is what any page can post on. The Web Storage and the window are
 * stand-ins (`storage` events made by hand, as the browser sends them to the OTHER tabs).
 */

class MemoryStorage {
  private map = new Map<string, string>()
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value))
  }
  removeItem(key: string) {
    this.map.delete(key)
  }
  clear() {
    this.map.clear()
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null
  }
  get length() {
    return this.map.size
  }
}

const g = globalThis as unknown as Record<string, unknown>
const local = new MemoryStorage()
const session = new MemoryStorage()
const win = new EventTarget() as EventTarget & { location?: unknown }
g.localStorage = local
g.sessionStorage = session
g.window = win

const { STORAGE, onOtherTabChange, storageKey, tellOtherTabs, SETTLE_MS } =
  await import('../src/storage.ts')
const settings = await import('../src/state/settings.ts')
const otherTabs = await import('../src/state/other-tabs.ts')
const records = await import('../src/mcp/records.ts')
const modelsDb = await import('../src/state/models-db.ts')
const { modelsStore } = await import('../src/models/store.ts')
const { LISTING_SCHEMA } = await import('../src/models/tiers.ts')
const { FactsStore } = await import('../src/memory/store.ts')

/** The core's channel of a database (its naming: `@dudko.dev/agent-web/storage:<dbName>`). */
const channelOf = (db: string) => `@dudko.dev/agent-web/storage:${encodeURIComponent(db)}`

/** A page of the origin posting on a database's channel - any page can. */
const page = (db: string) => {
  const ch = new BroadcastChannel(channelOf(db))
  // A failed test that leaves it open must not keep the process alive.
  ;(ch as unknown as { unref?: () => void }).unref?.()
  return {
    post: (message: Record<string, unknown>) =>
      ch.postMessage({ v: 1, t: 'change', from: 'otherTab1', ...message }),
    close: () => ch.close(),
  }
}

/** Everything posted on a database's channel by this tab, as it arrives. */
const spy = (db: string) => {
  const ch = new BroadcastChannel(channelOf(db))
  ;(ch as unknown as { unref?: () => void }).unref?.()
  const messages: Record<string, unknown>[] = []
  ch.onmessage = (e) => messages.push(e.data as Record<string, unknown>)
  return { messages, close: () => ch.close() }
}

const until = async (ok: () => boolean, what: string, ms = 2000) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** The `storage` event the browser sends the OTHER tabs when a key changed. */
const storageEvent = (key: string | null, newValue: string | null) =>
  Object.assign(new Event('storage'), { key, newValue, storageArea: local })

describe('notices from another tab: which, never what', () => {
  test('a scope hears its own notices only, and its listener is told nothing but THAT', async () => {
    const heard: Record<string, unknown[][]> = {}
    const listen = (scope: Parameters<typeof onOtherTabChange>[0]) => {
      heard[scope] = []
      return onOtherTabChange(scope, (...args: unknown[]) => heard[scope].push(args))
    }
    const offs = [
      listen('credentials'),
      listen('oauth'),
      listen('models'),
      listen('files'),
      listen('skills'),
      listen('memory'),
      listen('wiped'),
      listen('restored'),
    ]
    const core = page(STORAGE.core)
    const models = page(STORAGE.models)
    const files = page(STORAGE.files)
    const skills = page(STORAGE.skills)
    const memory = page(STORAGE.memory)
    core.post({ kind: 'credentials', op: 'put' })
    core.post({ kind: 'oauth', op: 'delete' })
    // Another store of the core database (the agent's memory) is nobody's here.
    core.post({ kind: 'session', op: 'put', key: 'chat-1' })
    // A `host` notice of another store, or on another database, is not a model change.
    core.post({ kind: 'host', op: 'put', ns: 'models' })
    models.post({ kind: 'host', op: 'put', key: 'google', ns: 'models' })
    models.post({ kind: 'host', op: 'put', ns: 'something-else' })
    files.post({ kind: 'files', op: 'put', key: '/notes/a.md', ns: 'default' })
    skills.post({ kind: 'files', op: 'delete', key: '/x/SKILL.md', ns: 'default' })
    // The memory's notice: the app's own `host` of ITS database - not another store's, not the
    // models' namespace, and not on another database.
    memory.post({ kind: 'host', op: 'put', ns: 'models' })
    memory.post({ kind: 'files', op: 'put', key: '/x' })
    models.post({ kind: 'host', op: 'put', ns: 'memory' })
    memory.post({ kind: 'host', op: 'delete', ns: 'memory' })
    await until(
      () =>
        ['credentials', 'oauth', 'models', 'files', 'skills', 'memory'].every(
          (s) => heard[s].length,
        ),
      'the six notices',
    )
    // Coalesced and settled: wait past the settle time, then nothing more comes.
    await new Promise((r) => setTimeout(r, SETTLE_MS * 3))
    assert.deepEqual(
      Object.fromEntries(Object.entries(heard).map(([k, v]) => [k, v])),
      {
        credentials: [[]],
        oauth: [[]],
        models: [[]],
        files: [[]],
        skills: [[]],
        memory: [[]],
        wiped: [],
        restored: [],
      },
      'one call each, with no argument: nothing of a notice reaches a listener',
    )
    for (const off of offs) off()
    for (const p of [core, models, files, skills, memory]) p.close()
  })

  test("the memory's scope: only the app's own `memory` notice on ITS database", async () => {
    let calls = 0
    const off = onOtherTabChange('memory', () => calls++)
    const wire = spy(STORAGE.memory)
    const memory = page(STORAGE.memory)
    memory.post({ kind: 'host', op: 'put', ns: 'models' })
    memory.post({ kind: 'host', op: 'put', ns: 'device' })
    memory.post({ kind: 'files', op: 'put', key: '/x' })
    memory.post({ kind: 'session', op: 'put', key: 'chat-1' })
    await until(() => wire.messages.length === 4, 'the four notices on the wire')
    await new Promise((r) => setTimeout(r, SETTLE_MS * 3))
    assert.equal(calls, 0, 'none of them is the memory')
    memory.post({ kind: 'host', op: 'clear', ns: 'memory' })
    await until(() => calls === 1, "the memory's own")
    off()
    wire.close()
    memory.close()
  })

  test("the chats' scope (the search index): only the React package's `chats` notice on ITS database, told nothing", async () => {
    const heard: unknown[][] = []
    const off = onOtherTabChange('chats', (...args: unknown[]) => heard.push(args))
    const wire = spy(STORAGE.chats)
    const chats = page(STORAGE.chats)
    const files = page(STORAGE.files)
    chats.post({ kind: 'files', op: 'put', key: '/x' })
    chats.post({ kind: 'host', op: 'put', ns: 'memory' })
    files.post({ kind: 'chats', op: 'put', key: 'chat-1' })
    await until(() => wire.messages.length === 2, 'the two notices on the chats channel')
    await new Promise((r) => setTimeout(r, SETTLE_MS * 3))
    assert.deepEqual(heard, [], 'none of them is a chat of this database')
    chats.post({ kind: 'chats', op: 'delete', key: 'chat-1' })
    await until(() => heard.length === 1, "the chats' own")
    assert.deepEqual(heard, [[]], 'the listener is told THAT, not which chat')
    off()
    wire.close()
    chats.close()
    files.close()
  })

  test("the lessons' scope: the core's `skills` and `files` notices on ITS database only, told nothing", async () => {
    const heard: unknown[][] = []
    const off = onOtherTabChange('lessons', (...args: unknown[]) => heard.push(args))
    const wire = spy(STORAGE.lessons)
    const lessons = page(STORAGE.lessons)
    const skills = page(STORAGE.skills)
    const memory = page(STORAGE.memory)
    // Another kind on the lessons' database, a lesson notice on another database: not theirs.
    lessons.post({ kind: 'host', op: 'put', ns: 'memory' })
    lessons.post({ kind: 'session', op: 'put', key: 'chat-1' })
    skills.post({ kind: 'skills', op: 'put', key: 'x', ns: '/lessons' })
    memory.post({ kind: 'skills', op: 'delete', key: 'x', ns: '/lessons' })
    await until(() => wire.messages.length === 2, 'the two notices on the lessons channel')
    await new Promise((r) => setTimeout(r, SETTLE_MS * 3))
    assert.deepEqual(heard, [], 'none of them is a lesson of this database')
    lessons.post({ kind: 'skills', op: 'put', key: 'csv-with-semicolons', ns: '/lessons' })
    lessons.post({ kind: 'files', op: 'put', key: '/undo/csv-with-semicolons.json', ns: 'default' })
    await until(() => heard.length === 1, "the lessons' own")
    await new Promise((r) => setTimeout(r, SETTLE_MS * 3))
    assert.deepEqual(heard, [[]], 'one call for the burst, told THAT, not which lesson')
    off()
    wire.close()
    for (const p of [lessons, skills, memory]) p.close()
  })

  test('a burst of notices is one call, after the last', async () => {
    let calls = 0
    const off = onOtherTabChange('files', () => calls++)
    const files = page(STORAGE.files)
    for (let i = 0; i < 20; i++) files.post({ kind: 'files', op: 'put', key: `/f${i}` })
    await until(() => calls > 0, 'the settled call')
    await new Promise((r) => setTimeout(r, SETTLE_MS * 3))
    assert.equal(calls, 1)
    off()
    files.close()
  })

  test('"Delete everything" and a restore elsewhere: only the device notice of the right op, at once', async () => {
    const seen: string[] = []
    const offs = [
      onOtherTabChange('wiped', () => seen.push('wiped')),
      onOtherTabChange('restored', () => seen.push('restored')),
    ]
    const core = page(STORAGE.core)
    const models = page(STORAGE.models)
    // Not the device: a model record, the chats cleared, a credential removed.
    models.post({ kind: 'host', op: 'clear', ns: 'device' })
    core.post({ kind: 'host', op: 'clear', ns: 'models' })
    core.post({ kind: 'chats', op: 'clear' })
    core.post({ kind: 'credentials', op: 'delete' })
    core.post({ kind: 'host', op: 'delete', ns: 'device' })
    core.post({ kind: 'host', op: 'clear', ns: 'device' })
    core.post({ kind: 'host', op: 'put', ns: 'device' })
    await until(() => seen.length === 2, 'both')
    assert.deepEqual(seen, ['wiped', 'restored'])
    for (const off of offs) off()
    core.close()
    models.close()
  })

  test("what this tab tells the others names a store of the app's own - no key, no value", async () => {
    const onModels = spy(STORAGE.models)
    const onCore = spy(STORAGE.core)
    const onMemory = spy(STORAGE.memory)
    tellOtherTabs('models')
    tellOtherTabs('models', 'delete')
    tellOtherTabs('wiped')
    tellOtherTabs('restored')
    tellOtherTabs('memory')
    await until(
      () =>
        onModels.messages.length === 2 &&
        onCore.messages.length === 2 &&
        onMemory.messages.length === 1,
      'five',
    )
    const fields = (m: Record<string, unknown>) => {
      const { v, t, from, ...rest } = m
      assert.equal(v, 1)
      assert.equal(t, 'change')
      assert.match(String(from), /^[A-Za-z0-9_-]{1,64}$/)
      return rest
    }
    assert.deepEqual(onModels.messages.map(fields), [
      { kind: 'host', op: 'put', ns: 'models' },
      { kind: 'host', op: 'delete', ns: 'models' },
    ])
    assert.deepEqual(onCore.messages.map(fields), [
      { kind: 'host', op: 'clear', ns: 'device' },
      { kind: 'host', op: 'put', ns: 'device' },
    ])
    // Which store - never which fact, never its text.
    assert.deepEqual(onMemory.messages.map(fields), [{ kind: 'host', op: 'put', ns: 'memory' }])
    onModels.close()
    onCore.close()
    onMemory.close()
  })

  test('a localStorage key of another tab: heard by its key (or a clear), nothing else', () => {
    const heard: string[] = []
    const offs = [
      onOtherTabChange('settings', (...args: unknown[]) => heard.push(`settings:${args.length}`)),
      onOtherTabChange('mcp', (...args: unknown[]) => heard.push(`mcp:${args.length}`)),
    ]
    win.dispatchEvent(storageEvent(storageKey('settings'), '{}'))
    win.dispatchEvent(storageEvent(storageKey('mcp-servers'), '[]'))
    // The demo's keys on the same origin, another key of the app: not these.
    win.dispatchEvent(storageEvent('agent-web-react:settings', '{}'))
    win.dispatchEvent(storageEvent(storageKey('last-backup'), '1'))
    // The whole of localStorage cleared (by any page): both read again.
    win.dispatchEvent(storageEvent(null, null))
    assert.deepEqual(heard, ['settings:0', 'mcp:0', 'settings:0', 'mcp:0'])
    for (const off of offs) off()
  })
})

describe('settings written in another tab', () => {
  test('a change goes over the settings AS STORED - what another tab wrote meanwhile stays', () => {
    local.clear()
    const mine = settings.updateSettings({ approvalMode: 'ask-all', pictures: 'ask' })
    assert.equal(mine.approvalMode, 'ask-all')
    // Another tab (the same storage) changes the consent mode and the language.
    local.setItem(
      settings.SETTINGS_KEY,
      JSON.stringify({ ...mine, approvalMode: 'autopilot', language: 'de' }),
    )
    // This tab changes the pictures only: the other tab's choices are not undone.
    const next = settings.updateSettings({ pictures: 'draw' })
    const stored = settings.parseSettings(local.getItem(settings.SETTINGS_KEY))
    assert.equal(stored.pictures, 'draw')
    assert.equal(stored.approvalMode, 'autopilot')
    assert.equal(stored.language, 'de')
    assert.deepEqual(next, stored)
    // A function of the stored settings sees the other tab's too.
    local.setItem(
      settings.SETTINGS_KEY,
      JSON.stringify({ ...stored, roles: { chat: 'google', image: 'openai' } }),
    )
    settings.updateSettings((s) => ({ roles: { ...s.roles, chat: 'anthropic' } }))
    assert.deepEqual(settings.readSettings().roles, { chat: 'anthropic', image: 'openai' })
  })

  test("another tab's settings are read back checked and migrated as any read - never as they came", () => {
    const got: unknown[] = []
    const off = settings.followSettings((s) => got.push(s))
    // What is stored (any page of the origin can write it): an old version and values no app has.
    const stored = JSON.stringify({
      operator: 'google',
      approvalMode: 'yolo',
      language: 'xx',
      pictures: '<img>',
      skillsOff: ['a', 7, 'a'],
    })
    local.setItem(settings.SETTINGS_KEY, stored)
    // The event's own text says something else again: it is not what is used.
    win.dispatchEvent(
      storageEvent(settings.SETTINGS_KEY, JSON.stringify({ v: 4, approvalMode: 'autopilot' })),
    )
    off()
    assert.equal(got.length, 1)
    assert.deepEqual(got[0], settings.parseSettings(stored))
    const s = got[0] as ReturnType<typeof settings.readSettings>
    assert.equal(s.v, settings.SETTINGS_VERSION)
    assert.deepEqual(s.roles, { chat: 'google' }, 'version 0 migrated')
    assert.equal(s.approvalMode, 'ask-writes', 'an unknown mode is the default')
    assert.equal(s.language, 'auto')
    assert.equal(s.pictures, 'ask')
    assert.deepEqual(s.skillsOff, ['a'])
  })

  test('the consent mode the chat shows is stored only when the person changed it there', () => {
    // Another tab changed the stored mode; the agent still shows the old one for a render.
    assert.equal(settings.approvalModeToSave('ask-writes', 'ask-writes', 'autopilot'), undefined)
    // ...and then takes it: nothing to store either.
    assert.equal(settings.approvalModeToSave('ask-writes', 'autopilot', 'autopilot'), undefined)
    // The person picked one in the composer: stored.
    assert.equal(settings.approvalModeToSave('ask-writes', 'read-only', 'ask-writes'), 'read-only')
  })
})

const recordOf = (fetchedAt: number, imageModel?: string) => ({
  provider: 'google' as const,
  listing: { provider: 'google' as const, models: [], fetchedAt, schema: LISTING_SCHEMA },
  overrides: {},
  ...(imageModel ? { imageModel } : {}),
})

describe('the model records written in another tab', () => {
  test('a models notice re-reads the stored records - and asks no provider, decrypts nothing', async () => {
    await modelsDb.putModels(recordOf(Date.now(), 'first'))
    await modelsStore.load('google')
    assert.equal(modelsStore.get('google').record?.imageModel, 'first')
    // Another tab wrote the record: an image model chosen there, and a listing that is old.
    await modelsDb.putModels(recordOf(0, 'chosen-there'))
    const models = page(STORAGE.models)
    models.post({ kind: 'host', op: 'put', key: 'not-even-this-provider', ns: 'models' })
    await until(() => modelsStore.get('google').record?.imageModel === 'chosen-there', 'reread')
    // An old listing is not refreshed for a notice: no provider asked, no key decrypted (there
    // is none here - a refresh would have failed, and said so on the entry).
    await new Promise((r) => setTimeout(r, SETTLE_MS * 2))
    const entry = modelsStore.get('google')
    assert.equal(entry.refreshing, false)
    assert.equal(entry.error, undefined)
    assert.equal(entry.record?.listing.fetchedAt, 0)
    models.close()
  })

  test('a choice is written over the record AS STORED', async () => {
    await modelsDb.putModels(recordOf(Date.now(), 'old'))
    await modelsStore.reread()
    // Another tab changed the listing's time; this tab's copy is older.
    await modelsDb.putModels({ ...recordOf(12345, 'old'), overrides: { smart: 'theirs' } })
    await modelsStore.setImageModel('google', 'mine')
    const stored = await modelsDb.getModels('google')
    assert.equal(stored?.imageModel, 'mine')
    assert.equal(stored?.listing.fetchedAt, 12345)
    assert.deepEqual(stored?.overrides, { smart: 'theirs' })
  })
})

describe('a listing whose embedding models could not be read (OpenRouter’s request of their own)', () => {
  test('stored over the record: its embedding models kept - a failed request of theirs never takes them away', async () => {
    const chat = { id: 'openai/gpt-5', label: 'GPT-5', tools: true }
    const embedding = { id: 'baai/bge-m3', label: 'bge-m3', tools: false, embedding: true as const }
    await modelsDb.putModels({
      provider: 'openrouter',
      listing: {
        provider: 'openrouter',
        models: [chat, embedding],
        fetchedAt: 1,
        schema: LISTING_SCHEMA,
      },
      overrides: { smart: 'mine' },
    })
    await modelsStore.putListing('openrouter', {
      provider: 'openrouter',
      models: [chat],
      fetchedAt: 2,
      embeddingsUnread: true,
    })
    const stored = await modelsDb.getModels('openrouter')
    assert.deepEqual(
      stored?.listing.models.map((m) => m.id),
      ['openai/gpt-5', 'baai/bge-m3'],
    )
    assert.equal(stored?.listing.embeddingsUnread, undefined)
    assert.equal(stored?.listing.fetchedAt, 2, 'the chat models are the new ones')
    assert.deepEqual(stored?.overrides, { smart: 'mine' })
    assert.deepEqual(
      modelsStore.get('openrouter').record?.listing.models.map((m) => m.id),
      ['openai/gpt-5', 'baai/bge-m3'],
    )
    // None stored to keep (a first connection, after the key was removed): stored as not read -
    // not known, never "none".
    await modelsStore.forget('openrouter')
    await modelsStore.putListing('openrouter', {
      provider: 'openrouter',
      models: [chat],
      fetchedAt: 3,
      embeddingsUnread: true,
    })
    assert.equal((await modelsDb.getModels('openrouter'))?.listing.embeddingsUnread, true)
  })
})

describe('"Delete everything" or a restore in another tab: this one writes nothing and starts again', () => {
  test('frozen once: the run stopped, the reason kept for the new page, one reload', () => {
    otherTabs._resetOtherTabs()
    session.clear()
    local.clear()
    let stopped = 0
    let reloads = 0
    otherTabs.onFreeze(() => stopped++)
    assert.equal(otherTabs.isFrozen(), false)
    otherTabs.startAgain('wiped', () => reloads++)
    otherTabs.startAgain('restored', () => reloads++)
    assert.equal(otherTabs.isFrozen(), true)
    assert.equal(stopped, 1)
    assert.equal(reloads, 1)
    assert.equal(otherTabs.takeReplacedNote(), 'wiped')
    assert.equal(otherTabs.takeReplacedNote(), undefined, 'said once')
  })

  test('a frozen tab writes none of its own: settings, the MCP list, the model records, the memory', async () => {
    otherTabs._resetOtherTabs()
    local.clear()
    await modelsDb.putModels(recordOf(1))
    const facts = new FactsStore()
    assert.ok((await facts.add('Prefers metric units', 'person')).ok)
    otherTabs.freeze()
    await assert.rejects(() => facts.add('Lives in Lyon', 'person'), /frozen/)
    await assert.rejects(() => facts.clear(), /frozen/)
    assert.deepEqual(
      facts.list().map((f) => f.text),
      ['Prefers metric units'],
    )
    settings.writeSettings({ ...settings.readSettings(), approvalMode: 'autopilot' })
    settings.updateSettings({ pictures: 'draw' })
    records.writeRecords([])
    await modelsDb.putModels(recordOf(2, 'back-again'))
    await modelsDb.deleteModels('google')
    assert.equal(local.getItem(settings.SETTINGS_KEY), null)
    assert.equal(local.getItem(storageKey('mcp-servers')), null)
    assert.equal((await modelsDb.getModels('google'))?.listing.fetchedAt, 1)
    otherTabs._resetOtherTabs()
  })

  test('a restore with a turn to save: stopped at once, loaded again only when it says so', () => {
    otherTabs._resetOtherTabs()
    session.clear()
    let stopped = 0
    let reloads = 0
    let told = 0
    let discarded = 0
    let unsaved = true
    otherTabs.onFreeze(() => stopped++)
    otherTabs.onDiscard(() => discarded++)
    otherTabs.keepBeforeRestart(() => unsaved)
    otherTabs.watchKeeping(() => told++)
    otherTabs.startAgain('restored', () => reloads++)
    otherTabs.startAgain('restored', () => reloads++)
    assert.deepEqual([stopped, reloads, told, discarded], [1, 0, 1, 0])
    assert.equal(otherTabs.isKeeping(), true)
    assert.equal(otherTabs.takeReplacedNote(), 'restored', 'kept for a load by any way')
    unsaved = false
    otherTabs.restartKept()
    assert.equal(reloads, 1)
  })

  test('"Delete everything" wins over a tab that waits to save: its chat goes, one reload', () => {
    otherTabs._resetOtherTabs()
    session.clear()
    let stopped = 0
    let reloads = 0
    let discarded = 0
    otherTabs.onFreeze(() => stopped++)
    otherTabs.onDiscard(() => discarded++)
    otherTabs.keepBeforeRestart(() => true)
    otherTabs.startAgain('restored', () => assert.fail('it waits'))
    otherTabs.startAgain('wiped', () => reloads++)
    otherTabs.startAgain('wiped', () => reloads++)
    otherTabs.restartKept()
    assert.deepEqual([stopped, reloads, discarded], [1, 1, 1])
    assert.equal(otherTabs.isKeeping(), false)
    assert.equal(otherTabs.takeReplacedNote(), 'wiped')
    otherTabs._resetOtherTabs()
  })

  test('"Delete everything" here, while this tab waits to save: nothing waits any more', () => {
    otherTabs._resetOtherTabs()
    session.clear()
    let discarded = 0
    otherTabs.onDiscard(() => discarded++)
    otherTabs.keepBeforeRestart(() => true)
    otherTabs.startAgain('restored', () => assert.fail('not from a tab that deletes here'))
    otherTabs.freeze()
    assert.equal(otherTabs.isKeeping(), false)
    otherTabs.restartKept()
    assert.equal(discarded, 1)
    otherTabs._resetOtherTabs()
  })

  test('a note is only one of the two reasons', () => {
    session.setItem(storageKey('replaced-elsewhere'), '<b>forged</b>')
    assert.equal(otherTabs.takeReplacedNote(), undefined)
    session.setItem(storageKey('replaced-elsewhere'), 'restored')
    assert.equal(otherTabs.takeReplacedNote(), 'restored')
  })

  test('the device notices start this tab again', async () => {
    otherTabs._resetOtherTabs()
    let reloads = 0
    const reload = () => reloads++
    ;(win as { location?: unknown }).location = { reload }
    const off = otherTabs.followReplacements()
    const core = page(STORAGE.core)
    core.post({ kind: 'host', op: 'put', ns: 'device' })
    await until(() => reloads === 1, 'the reload')
    assert.equal(otherTabs.isFrozen(), true)
    assert.equal(otherTabs.takeReplacedNote(), 'restored')
    off()
    core.close()
    otherTabs._resetOtherTabs()
  })
})

describe('one place for every channel', () => {
  const SRC = new URL('../src/', import.meta.url).pathname
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []
    })
  test('notices are heard and posted, and storage events heard, in src/storage.ts only', () => {
    const outside = files(SRC)
      .filter((p) => !p.endsWith('/storage.ts'))
      .flatMap((p) => {
        const text = readFileSync(p, 'utf8')
        return [
          /\bonStorageChange\s*\(/,
          /\bpostStorageChange\s*\(/,
          /new\s+BroadcastChannel\s*\(/,
          /addEventListener\(\s*['"]storage['"]/,
          /\bwatchSession\s*\(/,
        ]
          .filter((re) => re.test(text))
          .map((re) => `${p.slice(SRC.length)}: ${re}`)
      })
    assert.deepEqual(outside, [])
  })

  test("a key's notice is the core's own: the vault's store posts it, from the core's light entry", () => {
    const vault = readFileSync(join(SRC, 'state/vault.ts'), 'utf8')
    // In the first script: `./secrets` is the vault without the agent (the main entry's
    // VaultCredentialStore once put ~700 kB there).
    assert.match(vault, /from '@dudko\.dev\/agent-web\/secrets'/)
    assert.doesNotMatch(vault, /from '@dudko\.dev\/agent-web'/)
    // Stored and removed through the store that tells the other tabs (no ref, never a key).
    assert.match(vault, /credentials\.setApiKey\(/)
    assert.match(vault, /credentials\.deleteApiKey\(/)
    assert.doesNotMatch(vault, /vault\.(setSecret|deleteSecret)\(\s*credentialRef/)
  })

  test('a tab going away saves no chat: the history is off once frozen, unless one waits', () => {
    const route = readFileSync(join(SRC, 'ui/ChatRoute.tsx'), 'utf8')
    // The call's options, on one line or several.
    const calls = [...route.matchAll(/useChatHistory\(\w+, \{([\s\S]*?)\}\)/g)].map((m) => m[1])
    assert.equal(calls.length, 1)
    assert.match(calls[0], /enabled: !isFrozen\(\) \|\| keeping,/)
  })
})

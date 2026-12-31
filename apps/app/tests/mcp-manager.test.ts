import assert from 'node:assert/strict'
import { after, afterEach, describe, test } from 'node:test'

/**
 * The MCP manager itself - the ONE owner of the list and the connections - against a REAL MCP
 * server on loopback (`@dudko.dev/test-servers`), with the person's per-tool permissions: what
 * the pure functions of `mcp/permissions.ts` are wired to (`tests/mcp-permissions.test.ts`).
 * Web Storage and the window are stand-ins, as in `tests/tabs.test.ts`; IndexedDB is absent (a
 * server without headers or sign-in never needs the vault; forgetting one tolerates its absence).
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
g.localStorage = local
g.sessionStorage = new MemoryStorage()
g.window = new EventTarget()

/**
 * The test server, loaded by name (as `e2e/servers.ts` does: the package is TypeScript source
 * under its own compiler options, which the app's typecheck must not walk into).
 */
interface TestServer {
  url: string
  calls: { name: string; args: unknown }[]
  requests: { method: string }[]
  addTool: (name: string, options?: { annotations?: Record<string, unknown> }) => void
  removeTool: (name: string) => void
  close: () => Promise<void>
}
const SERVERS = '@dudko.dev/test-servers'
const { startLocalMcpServer } = (await import(SERVERS)) as {
  startLocalMcpServer: (options?: { appTools?: boolean }) => Promise<TestServer>
}
const { McpManager } = await import('../src/mcp/manager.ts')
const { readRecords, writeRecords } = await import('../src/mcp/records.ts')
const { MCP_LIMITS } = await import('../src/mcp/servers.ts')
const { SHARED_KEYS, storageKey } = await import('../src/storage.ts')

/** The list's key in Web Storage, and how many times this tab wrote it. */
const LIST = storageKey(SHARED_KEYS.mcp)
let listWrites = 0
const setItem = local.setItem.bind(local)
/** The browser refusing the list's write (its storage for the site full), while it is set. */
let refuse: (() => Error) | undefined
local.setItem = (key: string, value: string) => {
  if (key === LIST && refuse) throw refuse()
  if (key === LIST) listWrites += 1
  setItem(key, value)
}
const quotaExceeded = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError')
/** Another tab wrote the list: what the browser tells this one (`storage`, on the window). */
const otherTabWrote = () =>
  (g.window as EventTarget).dispatchEvent(
    Object.assign(new Event('storage'), { key: LIST, storageArea: local }),
  )

const opened: { close: () => Promise<void> }[] = []
after(async () => {
  for (const o of opened) await o.close().catch(() => {})
})

const serve = async (options?: { appTools?: boolean }) => {
  const server = await startLocalMcpServer(options)
  opened.push(server)
  return server
}

let current: InstanceType<typeof McpManager> | undefined
/** A manager of its own over an empty list; its servers are removed (closed) after the test. */
const managerOf = () => {
  local.clear()
  current = new McpManager()
  return current
}
afterEach(async () => {
  for (const s of current?.getSnapshot().servers ?? []) await current!.remove(s.record.id)
  current = undefined
})

const add = async (manager: InstanceType<typeof McpManager>, url: string) => {
  const made = await manager.add({ name: 'docs', url, auth: 'none', headers: [] })
  assert.ok('id' in made, JSON.stringify(made))
  const view = manager.getSnapshot().servers.find((s) => s.record.id === made.id)
  assert.equal(view?.status, 'connected')
  return made.id
}

const viewOf = (manager: InstanceType<typeof McpManager>, id: string) =>
  manager.getSnapshot().servers.find((s) => s.record.id === id)!

describe('MCP manager: the person’s per-tool permissions, wired', () => {
  test('guard: by record id - a server removed and another added under the same name inherits nothing', async () => {
    const server = await serve()
    const manager = managerOf()
    const first = await add(manager, server.url)
    assert.equal(manager.setToolPermission(first, 'echo', 'allow'), undefined)
    assert.equal(manager.setToolPermission(first, 'boom', 'deny'), undefined)
    assert.deepEqual(manager.getSnapshot().rules, { docs__echo: 'allow', docs__boom: 'deny' })
    await manager.remove(first)
    assert.deepEqual(manager.getSnapshot().rules, {})
    const second = await add(manager, server.url)
    assert.notEqual(second, first)
    assert.equal(viewOf(manager, second).record.name, 'docs')
    assert.deepEqual(viewOf(manager, second).record.toolPermissions, {})
    assert.deepEqual(manager.getSnapshot().rules, {})
    assert.ok(Object.hasOwn(manager.getSnapshot().tools, 'docs__boom'))
  })

  test('guard: only a tool the server lists now gets a choice; one the list could not keep is refused', async () => {
    const server = await serve()
    const manager = managerOf()
    const id = await add(manager, server.url)
    assert.deepEqual(manager.setToolPermission(id, 'not_there', 'allow'), {
      key: 'mcp.perm.notListed',
    })
    assert.deepEqual(readRecords()[0].toolPermissions, {})
    // At the cap (kept "Block"s of tools it no longer lists): a new choice is refused, unwritten.
    const kept = Object.fromEntries(
      Array.from({ length: MCP_LIMITS.maxToolPermissions }, (_, i) => [`gone${i}`, 'deny']),
    )
    writeRecords(
      readRecords().map((r) => ({ ...r, toolPermissions: kept as Record<string, 'deny'> })),
    )
    assert.deepEqual(manager.setToolPermission(id, 'echo', 'allow'), {
      key: 'mcp.perm.full',
      params: { max: MCP_LIMITS.maxToolPermissions },
    })
    assert.equal(Object.hasOwn(readRecords()[0].toolPermissions, 'echo'), false)
    // "By mode" is always possible; forgetting the kept ones makes room.
    assert.equal(manager.setToolPermission(id, 'echo', undefined), undefined)
    manager.forgetUnlisted(id)
    assert.deepEqual(readRecords()[0].toolPermissions, {})
    assert.equal(manager.setToolPermission(id, 'echo', 'allow'), undefined)
  })

  test('guard: a listing keeps a gone tool’s "Block" and "Always ask", drops its "Always allow"', async () => {
    const server = await serve()
    server.addTool('temp_allow')
    server.addTool('temp_ask')
    server.addTool('temp_deny')
    const manager = managerOf()
    const id = await add(manager, server.url)
    for (const [name, choice] of [
      ['temp_allow', 'allow'],
      ['temp_ask', 'ask'],
      ['temp_deny', 'deny'],
    ] as const)
      assert.equal(manager.setToolPermission(id, name, choice), undefined)
    assert.ok(!Object.hasOwn(manager.getSnapshot().tools, 'docs__temp_deny'))
    // The server stops listing them; Refresh lists it again over the same connection.
    for (const name of ['temp_allow', 'temp_ask', 'temp_deny']) server.removeTool(name)
    await manager.refresh(id)
    assert.deepEqual(readRecords()[0].toolPermissions, { temp_ask: 'ask', temp_deny: 'deny' })
    // While they are gone: no rule for them, and the card says they are kept.
    assert.deepEqual(manager.getSnapshot().rules, {})
    assert.deepEqual(viewOf(manager, id).unlisted.sort(), ['temp_ask', 'temp_deny'])
    // Back: the Block holds again; a new tool of the allowed one's name starts "By mode".
    server.addTool('temp_deny')
    server.addTool('temp_allow')
    await manager.refresh(id)
    assert.deepEqual(manager.getSnapshot().rules, { docs__temp_deny: 'deny' })
    assert.ok(!Object.hasOwn(manager.getSnapshot().tools, 'docs__temp_deny'))
    assert.ok(Object.hasOwn(manager.getSnapshot().tools, 'docs__temp_allow'))
    assert.deepEqual(viewOf(manager, id).unlisted, ['temp_ask'])
    // Forgetting the kept ones is the person's act, and touches the listed tools' choices not.
    manager.forgetUnlisted(id)
    assert.deepEqual(readRecords()[0].toolPermissions, { temp_deny: 'deny' })
  })

  test('guard: a restored "Block" filed under a tool’s key name holds at the first listing', async () => {
    const server = await serve()
    server.addTool('read.all')
    server.addTool('list (x)')
    local.clear()
    // What a restore of a Flutter backup writes (`backup/flutter.ts`).
    writeRecords([
      {
        id: 'flutter-mcp-1',
        name: 'docs',
        url: server.url,
        auth: 'none',
        headerNames: [],
        enabled: true,
        skills: false,
        apps: false,
        toolPermissions: { read_all: 'deny', list__x_: 'allow' },
      },
    ])
    const manager = (current = new McpManager())
    await manager.refresh('flutter-mcp-1')
    assert.equal(viewOf(manager, 'flutter-mcp-1').status, 'connected')
    assert.deepEqual(manager.getSnapshot().rules, {
      docs__read_all: 'deny',
      docs__list__x_: 'allow',
    })
    assert.ok(!Object.hasOwn(manager.getSnapshot().tools, 'docs__read_all'))
    assert.deepEqual(readRecords()[0].toolPermissions, { 'read.all': 'deny', 'list (x)': 'allow' })
  })

  test('guard: "Block" takes a tool out of its app’s reach - unknown to it, its call refused before anything is sent', async () => {
    const server = await serve({ appTools: true })
    // A model tool whose name sanitizes like the app-only `flights.refresh`'s: one key each.
    server.addTool('flights_refresh')
    const manager = managerOf()
    const id = await add(manager, server.url)
    await manager.setApps(id, true)
    assert.equal(viewOf(manager, id).status, 'connected')
    const apps = manager.getSnapshot().apps
    assert.ok(apps)
    const keyOf = (name: string) => viewOf(manager, id).tools.find((t) => t.name === name)!.key
    assert.equal(keyOf('flights_refresh'), 'docs__flights_refresh')
    assert.equal(keyOf('flights.refresh'), 'docs__flights_refresh_2')
    // Not blocked: the app may call it.
    assert.ok(apps.appTool('docs', 'flights.refresh'))
    await apps.callAppTool('docs', 'flights.refresh', {})
    const calls = server.calls.length
    assert.equal(server.calls.at(-1)?.name, 'flights.refresh')
    // Blocked: unknown to the app, and refused here - the server sees nothing.
    assert.equal(manager.setToolPermission(id, 'flights.refresh', 'deny'), undefined)
    assert.equal(apps.appTool('docs', 'flights.refresh'), undefined)
    await assert.rejects(apps.callAppTool('docs', 'flights.refresh', {}), /blocked/)
    assert.equal(server.calls.length, calls)
    // The rule is the app-only tool's own key: the model's `flights_refresh` is untouched.
    assert.deepEqual(manager.getSnapshot().rules, { docs__flights_refresh_2: 'deny' })
    assert.ok(Object.hasOwn(manager.getSnapshot().tools, 'docs__flights_refresh'))
    const row = viewOf(manager, id).tools.find((t) => t.name === 'flights.refresh')!
    assert.deepEqual([row.rule, row.appBlocked, row.shared], ['deny', true, false])
    // A model tool blocked is not offered to the model; an app tool of both kinds is refused too.
    assert.equal(manager.setToolPermission(id, 'flights.book', 'deny'), undefined)
    assert.ok(!Object.hasOwn(manager.getSnapshot().tools, 'docs__flights_book'))
    assert.equal(apps.appTool('docs', 'flights.book'), undefined)
    // Back to "By mode": reachable again.
    assert.equal(manager.setToolPermission(id, 'flights.refresh', undefined), undefined)
    await apps.callAppTool('docs', 'flights.refresh', {})
    assert.equal(server.calls.length, calls + 1)
  })

  test('guard: a group’s choice is ONE write, through the checks of one choice - and refused WHOLE', async () => {
    const server = await serve()
    server.addTool('notes_add', { annotations: { readOnlyHint: false, destructiveHint: false } })
    const manager = managerOf()
    const id = await add(manager, server.url)
    const batch = (entries: [string, 'allow' | 'ask' | 'deny' | undefined][]) => new Map(entries)
    // Three tools at once: one write of the list, the rules of all three, the model's set without
    // the blocked one.
    let writes = listWrites
    const version = manager.getSnapshot().version
    assert.equal(
      manager.setToolPermissions(
        id,
        batch([
          ['echo', 'allow'],
          ['notes_add', 'allow'],
          ['boom', 'deny'],
        ]),
      ),
      undefined,
    )
    assert.equal(listWrites - writes, 1)
    assert.deepEqual(readRecords()[0].toolPermissions, {
      echo: 'allow',
      notes_add: 'allow',
      boom: 'deny',
    })
    assert.deepEqual(manager.getSnapshot().rules, {
      docs__echo: 'allow',
      docs__notes_add: 'allow',
      docs__boom: 'deny',
    })
    assert.ok(!Object.hasOwn(manager.getSnapshot().tools, 'docs__boom'))
    assert.ok(manager.getSnapshot().version > version)
    // The same choices again: nothing to write.
    writes = listWrites
    assert.equal(manager.setToolPermissions(id, batch([['echo', 'allow']])), undefined)
    assert.equal(listWrites, writes)
    // One tool the server does not list now: none of it is written.
    assert.deepEqual(
      manager.setToolPermissions(
        id,
        batch([
          ['secret', 'ask'],
          ['not_there', 'ask'],
        ]),
      ),
      { key: 'mcp.perm.batchNotListed' },
    )
    // Over the cap (kept "Block"s of tools it no longer lists): refused whole, nothing written -
    // although two of the three would still fit.
    server.addTool('extra_one')
    server.addTool('extra_two')
    await manager.refresh(id)
    const kept = Object.fromEntries(
      Array.from({ length: MCP_LIMITS.maxToolPermissions - 5 }, (_, i) => [`gone${i}`, 'deny']),
    ) as Record<string, 'deny'>
    writeRecords(
      readRecords().map((r) => ({ ...r, toolPermissions: { ...r.toolPermissions, ...kept } })),
    )
    const stored = JSON.stringify(readRecords())
    writes = listWrites
    const three = batch([
      ['secret', 'ask'],
      ['extra_one', 'ask'],
      ['extra_two', 'ask'],
    ])
    assert.deepEqual(manager.setToolPermissions(id, three), {
      key: 'mcp.perm.batchFull',
      params: { max: MCP_LIMITS.maxToolPermissions, count: MCP_LIMITS.maxToolPermissions + 1 },
    })
    assert.equal(listWrites, writes)
    assert.equal(JSON.stringify(readRecords()), stored)
    // "By mode" for one of them makes the room: then it is kept, in one write.
    assert.equal(
      manager.setToolPermissions(id, new Map([...three, ['echo', undefined]])),
      undefined,
    )
    assert.equal(listWrites - writes, 1)
    const after = readRecords()[0].toolPermissions
    assert.equal(Object.keys(after).length, MCP_LIMITS.maxToolPermissions)
    assert.equal(Object.hasOwn(after, 'echo'), false)
    assert.deepEqual([after.secret, after.extra_one, after.extra_two], ['ask', 'ask', 'ask'])
  })

  test('guard: a group’s choice follows into another tab without reconnecting there; that tab’s own change is kept', async () => {
    const server = await serve()
    const manager = managerOf()
    const id = await add(manager, server.url)
    // Another tab of the app: its own manager over the same storage, connected by itself.
    const other = new McpManager()
    await other.start()
    try {
      const otherView = () => other.getSnapshot().servers.find((s) => s.record.id === id)!
      assert.equal(otherView().status, 'connected')
      const handshakes = () => server.requests.filter((r) => r.method === 'initialize').length
      const before = handshakes()
      const version = other.getSnapshot().version
      assert.equal(
        manager.setToolPermissions(
          id,
          new Map([
            ['echo', 'deny'],
            ['boom', 'deny'],
          ] as const),
        ),
        undefined,
      )
      otherTabWrote()
      // There: the rules of the batch, the blocked tools not offered - the same connection.
      assert.deepEqual(other.getSnapshot().rules, { docs__echo: 'deny', docs__boom: 'deny' })
      assert.ok(!Object.hasOwn(other.getSnapshot().tools, 'docs__echo'))
      assert.ok(other.getSnapshot().version > version)
      assert.equal(otherView().status, 'connected')
      assert.equal(handshakes(), before)
      // That tab chooses for one tool; this tab's next batch reads the list first and keeps it.
      assert.equal(other.setToolPermission(id, 'secret', 'ask'), undefined)
      assert.equal(manager.setToolPermissions(id, new Map([['echo', 'allow']])), undefined)
      assert.deepEqual(readRecords()[0].toolPermissions, {
        echo: 'allow',
        boom: 'deny',
        secret: 'ask',
      })
    } finally {
      await (other as unknown as { close: (id: string) => Promise<void> }).close(id)
    }
  })

  test('guard: a write the browser refuses (storage full) changes nothing - said in words, the list as stored, here too', async () => {
    const server = await serve()
    server.addTool('temp_gone')
    const manager = managerOf()
    const id = await add(manager, server.url)
    assert.equal(manager.setToolPermission(id, 'echo', 'ask'), undefined)
    assert.equal(manager.setToolPermission(id, 'temp_gone', 'deny'), undefined)
    server.removeTool('temp_gone')
    await manager.refresh(id)
    const stored = JSON.stringify(readRecords())
    const snapshot = () => {
      const s = manager.getSnapshot()
      return JSON.stringify({
        rules: s.rules,
        version: s.version,
        record: viewOf(manager, id).record,
      })
    }
    const before = snapshot()
    const notSaved = { key: 'mcp.err.notSaved' }
    for (const error of [quotaExceeded, () => new Error('SecurityError')]) {
      refuse = error
      try {
        // A group's choice, a single tool's, and "Forget them": each refused in words.
        assert.deepEqual(
          manager.setToolPermissions(
            id,
            new Map([
              ['echo', 'allow'],
              ['boom', 'deny'],
            ] as const),
          ),
          notSaved,
        )
        assert.deepEqual(manager.setToolPermission(id, 'secret', 'deny'), notSaved)
        assert.deepEqual(manager.forgetUnlisted(id), notSaved)
        // `writeRecords` answers false; the value stored is the one before.
        assert.equal(writeRecords(readRecords()), false)
        // Nothing half-done: the stored list is the one before, and so is this tab's - its
        // rules, its agent's version, the record the card shows.
        assert.equal(JSON.stringify(readRecords()), stored)
        assert.equal(snapshot(), before)
      } finally {
        refuse = undefined
      }
    }
    // Nothing waits to be lost: the next read of the list (a choice the tool holds already reads
    // it and writes nothing) changes nothing either.
    assert.equal(manager.setToolPermissions(id, new Map([['echo', 'ask']])), undefined)
    assert.equal(snapshot(), before)
    // Once the browser stores again, the same batch is taken.
    assert.equal(
      manager.setToolPermissions(
        id,
        new Map([
          ['echo', 'allow'],
          ['boom', 'deny'],
        ] as const),
      ),
      undefined,
    )
    assert.deepEqual(readRecords()[0].toolPermissions, {
      echo: 'allow',
      temp_gone: 'deny',
      boom: 'deny',
    })
  })

  test('switching and removing a server the browser refuses to store changes nothing, and is said', async () => {
    const server = await serve()
    const manager = managerOf()
    const id = await add(manager, server.url)
    const stored = JSON.stringify(readRecords())
    const before = JSON.stringify(viewOf(manager, id))
    const notSaved = { key: 'mcp.err.notSaved' }
    refuse = quotaExceeded
    try {
      for (const change of [
        () => manager.setEnabled(id, false),
        () => manager.setSkills(id, true),
        () => manager.setApps(id, true),
        () => manager.remove(id),
      ]) {
        assert.deepEqual(await change(), notSaved)
        assert.equal(JSON.stringify(readRecords()), stored)
        // Still on and connected, as the stored list says.
        assert.equal(JSON.stringify(viewOf(manager, id)), before)
      }
    } finally {
      refuse = undefined
    }
    assert.equal(await manager.setEnabled(id, false), undefined)
    assert.equal(viewOf(manager, id).status, 'off')
    assert.equal(await manager.remove(id), undefined)
    assert.deepEqual(readRecords(), [])
    assert.deepEqual(manager.getSnapshot().servers, [])
  })

  test('guard: a server the browser refuses to store is not added - said in words', async () => {
    const server = await serve()
    const manager = managerOf()
    refuse = quotaExceeded
    try {
      const made = await manager.add({ name: 'docs', url: server.url, auth: 'none', headers: [] })
      assert.deepEqual(made, { problem: { key: 'mcp.err.notSaved' } })
    } finally {
      refuse = undefined
    }
    assert.deepEqual(readRecords(), [])
    assert.deepEqual(manager.getSnapshot().servers, [])
  })

  test('another tab changing a permission only: the agent is rebuilt, the server not reconnected', async () => {
    const server = await serve()
    const manager = managerOf()
    const id = await add(manager, server.url)
    const version = manager.getSnapshot().version
    const before = viewOf(manager, id)
    // Another tab's write, as the storage holds it; this tab reads it again on its next change.
    writeRecords(readRecords().map((r) => ({ ...r, toolPermissions: { echo: 'deny' } })))
    assert.equal(manager.setToolPermission(id, 'boom', 'ask'), undefined)
    assert.deepEqual(manager.getSnapshot().rules, { docs__echo: 'deny', docs__boom: 'ask' })
    assert.ok(manager.getSnapshot().version > version)
    assert.equal(viewOf(manager, id).status, 'connected')
    assert.equal(viewOf(manager, id).tools.length, before.tools.length)
  })
})

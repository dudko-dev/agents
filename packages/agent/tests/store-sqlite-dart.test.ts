// One database file, both SQLite backends: this one (node:sqlite) and the Dart one
// (packages/agent-store-sqlite-dart). Needs the Dart SDK: it runs when AGENT_STORE_DART names the
// `dart` executable (CI's "Dart storage packages" job), else it is skipped. MAINTAINERS.md.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { openSqliteStore, StorageError, type SqliteStore } from '../src/store-sqlite/index.ts'

const dart = process.env.AGENT_STORE_DART
const skip = dart ? false : 'AGENT_STORE_DART is not set (the Dart SDK)'

const packages = fileURLToPath(new URL('../../', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'store-interop-'))
let peerBinary = ''

test.before(() => {
  if (!dart) return
  // A Dart project made here: the package by path, built with the repository's own SQLite
  // amalgamation (as the package's own tests are).
  const project = join(root, 'peer')
  mkdirSync(join(project, 'bin'), { recursive: true })
  copyFileSync(
    fileURLToPath(new URL('./interop/store_peer.dart', import.meta.url)),
    join(project, 'bin', 'store_peer.dart'),
  )
  writeFileSync(
    join(project, 'pubspec.yaml'),
    JSON.stringify({
      name: 'store_peer',
      publish_to: 'none',
      environment: { sdk: '^3.10.0' },
      dependencies: {
        dudko_agent_store_sqlite: { path: join(packages, 'agent-store-sqlite-dart') },
      },
      dependency_overrides: { dudko_agent_store: { path: join(packages, 'agent-store-dart') } },
      hooks: {
        user_defines: {
          sqlite3: {
            source: 'source',
            path: join(packages, 'agent-dart-sqlite/third_party/sqlite/sqlite3.c'),
          },
        },
      },
    }),
  )
  const run = (args: string[]): void => {
    execFileSync(dart, args, { cwd: project, stdio: ['ignore', 'pipe', 'pipe'] })
  }
  run(['pub', 'get'])
  run(['build', 'cli', '-t', 'bin/store_peer.dart', '-o', 'out'])
  peerBinary = join(
    project,
    'out/bundle/bin',
    `store_peer${process.platform === 'win32' ? '.exe' : ''}`,
  )
})

test.after(() => rmSync(root, { recursive: true, force: true }))

/** Either backend: an operation of the contract in, its answer out. */
interface Backend {
  call<T = unknown>(op: string, args?: object): Promise<T>
}

interface Peer extends Backend {
  close(): Promise<void>
}

const startPeer = async (t: TestContext, path: string): Promise<Peer> => {
  const child = spawn(peerBinary, [path], { stdio: ['pipe', 'pipe', 'pipe'] })
  // A test that fails leaves no child behind (which would keep the run from ending).
  t.after(() => void child.kill())
  const waiting = new Map<number, (line: Record<string, unknown>) => void>()
  let ready: () => void
  const isReady = new Promise<void>((resolve) => (ready = resolve))
  let text = ''
  let err = ''
  child.stderr.on('data', (d) => (err += d))
  child.stdout.on('data', (d) => {
    text += d
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n')) {
      const line = JSON.parse(text.slice(0, at)) as Record<string, unknown>
      text = text.slice(at + 1)
      if (line.ready) ready()
      else waiting.get(line.id as number)!(line)
    }
  })
  // A peer that dies fails every call that waits for it, with what it wrote to stderr.
  let gone: Error | undefined
  const exited = new Promise<number | null>((resolve) =>
    child.on('close', (code) => {
      gone = new Error(`the Dart peer exited with ${code}: ${err}`)
      for (const answer of waiting.values()) answer({ gone: true })
      resolve(code)
    }),
  )
  await Promise.race([isReady, exited])
  if (gone) throw gone
  let next = 0
  return {
    call: <T>(op: string, args: object = {}) =>
      new Promise<T>((resolve, reject) => {
        if (gone) return reject(gone)
        const id = (next += 1)
        waiting.set(id, (line) => {
          waiting.delete(id)
          if (line.gone) return reject(gone!)
          const error = line.error as { code: string; message: string } | undefined
          if (error) reject(new StorageError(error.code, error.message))
          else resolve(line.result as T)
        })
        child.stdin.write(`${JSON.stringify({ id, op, args })}\n`)
      }),
    close: async () => {
      child.stdin.end()
      assert.equal(await exited, 0, err)
    },
  }
}

const b64 = (text: string): string => Buffer.from(text).toString('base64')
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

// A blob of two parts, its own for each writer (an upload of a complete blob is refused).
const bigParts = (by: string): [string, string] => [
  `${by}|${'part one|'.repeat(20_000)}`,
  'part two',
]
const big = (by: string): string => bigParts(by).join('')
const vector = (values: number[]): string =>
  Buffer.from(new Float32Array(values).buffer).toString('base64')

/** Every kind of thing the model holds, written through one backend. */
const fill = async (store: Backend, by: string): Promise<void> => {
  const small = `${by} small blob`
  await store.call('blobs.put', { data: b64(small) })
  await store.call('blobs.begin', { sha256: sha(big(by)), size: big(by).length })
  for (const [index, part] of bigParts(by).entries()) {
    await store.call('blobs.putPart', { sha256: sha(big(by)), index, data: b64(part) })
  }
  await store.call('blobs.commit', { sha256: sha(big(by)) })
  await store.call('chats.put', {
    id: `${by}-chat`,
    title: `${by} 中 é \u2028 "quoted"\nsecond line`,
    createdAt: 1000,
    contentAt: 2000,
    usage: { inputTokens: 3, outputTokens: 4 },
    source: 'web',
  })
  // A record of an older store: the id is the one its key gets, the key is kept beside it.
  await store.call('chats.put', {
    id: `${by}%09key`,
    title: 'legacy',
    createdAt: 1,
    contentAt: 1,
    legacyKey: `${by}\tkey`,
  })
  await store.call('messages.saveChat', {
    id: `${by}-chat`,
    title: `${by} saved`,
    createdAt: 1000,
    contentAt: 3000,
    messages: [
      { json: { id: 'msg-0', role: 'user', content: `asked by ${by}` }, blobRefs: [sha(small)] },
      {
        json: { id: 'msg-1', role: 'assistant', content: 'é\u{1f600}', nested: { a: [1.5, null] } },
      },
    ],
  })
  await store.call('chats.put', { id: `${by}-gone`, title: 't', createdAt: 1, contentAt: 1 })
  await store.call('chats.delete', { id: `${by}-gone` })
  await store.call('files.put', { ns: 'ws', path: `${by}/big.bin`, sha256: sha(big(by)) })
  await store.call('files.put', { ns: 'ws', path: `${by}/note.txt`, inline: b64('inline') })
  await store.call('kv.put', { ns: 'settings', key: by, json: { on: true, n: 0.5, list: [] } })
  await store.call('skills.put', { id: by, json: { name: by, body: 'text' } })
  await store.call('lessons.put', { id: by, json: { text: by } })
  await store.call('memory.put', { id: by, json: { fact: by } })
  await store.call('runs.save', {
    runId: `${by}-run`,
    sessionId: `${by}-chat`,
    status: 'running',
    resumable: true,
    snapshot: { step: 1 },
  })
  await store.call('runs.journalAppend', {
    runId: `${by}-run`,
    entryId: 'e1',
    json: { call: by },
  })
  await store.call('session.append', {
    sessionId: 'shared',
    items: [
      { by, n: 1 },
      { by, n: 2 },
    ],
  })
  await store.call('search.putDoc', {
    key: `file:ws/${by}`,
    kind: 'file',
    stamp: 's1',
    chunks: [{ text: `text of ${by}`, terms: `text of ${by}`, textHash: `h-${by}` }],
  })
  await store.call('vectors.setModel', { model: 'm1' })
  await store.call('vectors.put', {
    model: 'm1',
    items: [{ textHash: `h-${by}`, dim: 3, vec: vector([0.25, -1, 3]) }],
  })
  await store.call('importState.set', { store: `${by}-store`, lastKey: 'k', done: false })
}

/** Everything `fill(by)` wrote, as one backend reads it. */
const look = async (store: Backend, by: string): Promise<Record<string, unknown>> => {
  const reads: [string, object][] = [
    ['chats.list', { limit: 500 }],
    ['chats.get', { id: `${by}-chat` }],
    ['chats.get', { id: `${by}-gone` }],
    ['messages.list', { chatId: `${by}-chat` }],
    ['messages.get', { chatId: `${by}-chat`, msgId: 'msg-1' }],
    ['runs.get', { runId: `${by}-run` }],
    ['runs.journalRead', { runId: `${by}-run` }],
    ['runs.listInterrupted', {}],
    ['files.list', { ns: 'ws' }],
    ['files.get', { ns: 'ws', path: `${by}/big.bin` }],
    ['files.get', { ns: 'ws', path: `${by}/note.txt` }],
    ['blobs.get', { sha256: sha(big(by)) }],
    ['blobs.get', { sha256: sha(`${by} small blob`) }],
    ['blobs.has', { sha256: sha(big(by)) }],
    ['skills.list', {}],
    ['lessons.get', { id: by }],
    ['memory.list', {}],
    ['kv.list', { ns: 'settings' }],
    ['kv.get', { ns: 'settings', key: by }],
    ['session.read', { sessionId: 'shared' }],
    ['search.docs', {}],
    ['search.chunks', { doc: `file:ws/${by}` }],
    ['vectors.model', {}],
    ['vectors.list', {}],
    ['importState.get', { store: `${by}-store` }],
  ]
  const out: Record<string, unknown> = {}
  for (const [op, args] of reads) {
    out[`${op} ${JSON.stringify(args)}`] = comparable(await store.call(op, args))
  }
  return out
}

// `messageCount` is optional in the contract (the Dart backend leaves it out); long base64 is
// compared by its hash, so that a difference stays readable.
const comparable = (answer: unknown): unknown =>
  JSON.parse(JSON.stringify(answer), (key, value) => {
    if (key === 'messageCount') return undefined
    return typeof value === 'string' && value.length > 1000 ? `sha256:${sha(value)}` : value
  })

const schemaOf = (path: string): unknown => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(path)
  const out = {
    schema: db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name').all(),
    userVersion: db.prepare('PRAGMA user_version').all(),
    journal: db.prepare('PRAGMA journal_mode').all(),
    meta: db.prepare('SELECT * FROM meta ORDER BY key').all(),
  }
  db.close()
  return out
}

const integrity = (path: string): unknown[] => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(path)
  const out = db.prepare('PRAGMA integrity_check').all()
  db.close()
  return out.map((r) => r.integrity_check)
}

test('the two backends create the same database', { skip }, async (t) => {
  const node = join(root, 'schema-node.db')
  const other = join(root, 'schema-dart.db')
  await (await openSqliteStore({ path: node })).close()
  await (await startPeer(t, other)).close()
  assert.deepEqual(schemaOf(node), schemaOf(other))
})

// Each side reads what the other wrote and writes on top of it, with both holding the file open.
for (const first of ['node', 'dart'] as const) {
  test(`one file in both backends, created by ${first}`, { skip }, async (t) => {
    const path = join(root, `shared-${first}`, 'store.db')
    let node: SqliteStore
    let peer: Peer
    if (first === 'node') {
      node = await openSqliteStore({ path })
      await fill(node, 'node')
      peer = await startPeer(t, path)
    } else {
      peer = await startPeer(t, path)
      await fill(peer, 'dart')
      node = await openSqliteStore({ path })
    }
    assert.deepEqual(await look(peer, first), await look(node, first))

    const [second, then] = first === 'node' ? (['dart', peer] as const) : (['node', node] as const)
    await fill(then, second)
    for (const by of ['node', 'dart']) {
      assert.deepEqual(await look(peer, by), await look(node, by), by)
    }

    // One counter of changes for both.
    const chats = await node.call<{ items: { id: string; changeSeq: number }[] }>('chats.list')
    const seq = (id: string) => chats.items.find((c) => c.id === id)!.changeSeq
    assert.ok(seq(`${second}-chat`) > seq(`${first}-chat`))

    // A save merged over what the other backend saved since.
    const chat = await node.call<{ changeSeq: number; contentAt: number }>('chats.get', {
      id: `${first}-chat`,
    })
    const stored = await node.call<{ items: { json: object }[] }>('messages.list', {
      chatId: `${first}-chat`,
    })
    const view = stored.items.map((m) => ({ json: m.json }))
    const base = { contentAt: chat.contentAt, changeSeq: chat.changeSeq, known: [0, 1] }
    const save = (store: Backend, content: string) =>
      store.call('messages.saveChat', {
        id: `${first}-chat`,
        title: 'both',
        createdAt: 1000,
        contentAt: 4000,
        messages: [...view, { json: { id: 'msg-2', role: 'user', content } }],
        base,
      })
    await save(peer, 'from dart')
    await save(node, 'from node')
    const merged = await node.call<{ items: { json: { content: string } }[] }>('messages.list', {
      chatId: `${first}-chat`,
    })
    assert.deepEqual(merged.items.map((m) => m.json.content).slice(2), ['from dart', 'from node'])

    // What one deletes is gone for the other, and the bytes nothing refers to are collected.
    await peer.call('chats.delete', { id: `${first}-chat` })
    await node.call('files.delete', { ns: 'ws', path: 'dart/big.bin' })
    assert.equal(await node.call('chats.get', { id: `${first}-chat` }), null)
    assert.deepEqual(await look(peer, first), await look(node, first))

    await peer.close()
    await node.close()
    assert.deepEqual(integrity(path), ['ok'])
  })
}

test('both backends writing one file at the same time lose nothing', { skip }, async (t) => {
  const path = join(root, 'together', 'store.db')
  const node = await openSqliteStore({ path })
  const peer = await startPeer(t, path)
  const turns = 60
  const write = async (store: Backend, by: string): Promise<void> => {
    for (let turn = 0; turn < turns; turn += 1) {
      const text = `${by}-${turn}`
      await store.call('session.append', { sessionId: 's', items: [{ text }] })
      const chat = await store.call<{ changeSeq: number; contentAt: number } | null>('chats.get', {
        id: 'shared',
      })
      const stored = await store.call<{ items: { json: object }[] }>('messages.list', {
        chatId: 'shared',
        limit: 500,
      })
      await store.call('messages.saveChat', {
        id: 'shared',
        title: 'shared',
        createdAt: 1,
        contentAt: Date.now(),
        messages: [
          ...stored.items.map((m) => ({ json: m.json })),
          { json: { id: text, role: 'user', content: text } },
        ],
        base: chat
          ? {
              contentAt: chat.contentAt,
              changeSeq: chat.changeSeq,
              known: stored.items.map((_, i) => i),
            }
          : undefined,
      })
      await store.call('blobs.put', { data: b64(`${text} ${'x'.repeat(3000)}`) })
      await sleep(Math.random() * 3)
    }
  }
  await Promise.all([write(node, 'node'), write(peer, 'dart')])
  const expected = ['dart', 'node']
    .flatMap((by) => Array.from({ length: turns }, (_, i) => `${by}-${i}`))
    .sort()
  for (const store of [node, peer] as Backend[]) {
    const session = await store.call<{ items: { seq: number; json: { text: string } }[] }>(
      'session.read',
      { sessionId: 's', limit: 500 },
    )
    assert.deepEqual(session.items.map((i) => i.json.text).sort(), expected)
    const messages = await store.call<{ items: { json: { content: string } }[] }>('messages.list', {
      chatId: 'shared',
      limit: 500,
    })
    assert.deepEqual(messages.items.map((m) => m.json.content).sort(), expected)
  }
  await peer.close()
  await node.close()
  assert.deepEqual(integrity(path), ['ok'])
})

// A process that writes into a SQLite store beside others (store-sqlite-processes.test.ts):
// every kind of write, one shared chat and session, its own keys.
//
//   node --experimental-strip-types tests/helpers/store-sqlite-writer.ts <path> <name> <turns>
//
// It prints `ready` once the store is open, starts at the first byte on stdin (so that several
// writers write at the same time) and prints `done` at the end.
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { openSqliteStore } from '../../src/store-sqlite/index.ts'

const [path, name, turns] = process.argv.slice(2) as [string, string, string]
const store = await openSqliteStore({ path })
const go = new Promise((resolve) => process.stdin.once('data', resolve))
process.stdout.write('ready\n')
await go
process.stdin.destroy()

interface Chat {
  changeSeq: number
  contentAt: number
}
type Page = { items: { json: Record<string, unknown> }[]; next?: string }

for (let turn = 0; turn < Number(turns); turn += 1) {
  const text = `${name}-${turn}`
  // A moment between turns, as a person or a model takes: the others get the lock then.
  await sleep(Math.random() * 4)
  await store.call('session.append', { sessionId: 'shared', items: [{ text }] })
  // The counter first, then the messages: what is written between the two is then "saved since".
  const chat = await store.call<Chat | null>('chats.get', { id: 'shared' })
  // The whole chat: a view that lacked a part of it would delete that part.
  const stored: Page['items'] = []
  let cursor: string | undefined
  do {
    const page = await store.call<Page>('messages.list', { chatId: 'shared', limit: 500, cursor })
    stored.push(...page.items)
    cursor = page.next
  } while (cursor !== undefined)
  const view = stored.map((m) => ({ json: m.json }))
  const data = Buffer.from(`${text} ${'x'.repeat(2000)}`)
  const hash = createHash('sha256').update(data).digest('hex')
  await store.call('blobs.put', { data: data.toString('base64') })
  view.push({
    json: { id: text, role: 'user', content: text, startedAt: Date.now() },
    blobRefs: [hash],
  } as never)
  await store.call('messages.saveChat', {
    id: 'shared',
    title: 'shared',
    createdAt: 1,
    contentAt: Date.now(),
    messages: view,
    // Absent when there was no chat (the contract's `base` is never null).
    base:
      chat === null
        ? undefined
        : {
            contentAt: chat.contentAt,
            changeSeq: chat.changeSeq,
            known: stored.map((_, i) => i),
          },
  })
  await store.call('files.put', { ns: 'ws', path: `${name}/${turn}`, sha256: hash })
  await store.call('kv.put', { ns: name, key: 'last', json: turn })
  if (turn % 5 === 4) {
    await store.call('files.delete', { ns: 'ws', path: `${name}/${turn - 1}` })
    await store.call('blobs.collect')
  }
}
await store.close()
process.stdout.write('done\n')

// The search index's Web Worker: the index of the person's files and chats, kept where the page
// says - the reserved database `STORAGE.knowledge`, or, on the storage ports, `STORAGE.search` with
// the vectors behind the ports - and ranked in this worker's memory. The page sends documents one
// at a time and asks searches; nothing here reads the workspace, the chats or the network. Once its
// database is deleted or upgraded elsewhere it answers every request with an error and says
// `closed` (id 0): the page then stops using it.
import {
  KnowledgeEngine,
  answerKnowledge,
  type KnowledgeRequest,
  type KnowledgeResponse,
  type KnowledgeStore,
} from './engine.ts'
import { IdbKnowledgeStore, type IndexSetup } from './db.ts'
import { STORAGE } from '../storage.ts'

const post = (message: KnowledgeResponse) => (self as unknown as Worker).postMessage(message)

let closed = false
const onClosed = () => {
  if (closed) return
  closed = true
  post({ id: 0, op: 'closed' })
}

const storeOf = async (setup: IndexSetup['setup']): Promise<KnowledgeStore> => {
  if (setup.side === 'old')
    return new IdbKnowledgeStore(onClosed, STORAGE.knowledge, () => setup.version)
  // Only a build with the storage switch says so.
  if (__STORAGE_SWITCH__) return (await import('../switch/index-store.ts')).portIndexStore(onClosed)
  throw new Error('this build has no storage ports')
}

// The page says it before anything else. Without it nothing is opened: a worker that guessed
// would make a database on a side the app is not on.
let engine: Promise<KnowledgeEngine> | undefined

// One request at a time, in the order sent: a document's put and the search after it never cross.
let queue: Promise<unknown> = Promise.resolve()

self.addEventListener('message', (event: MessageEvent<KnowledgeRequest | IndexSetup>) => {
  const req = event.data
  if ('setup' in req) {
    engine ??= storeOf(req.setup).then((store) => new KnowledgeEngine(store))
    // Said to each request.
    engine.catch(() => {})
    return
  }
  const ready = engine
  queue = queue.then(async () => {
    if (closed) return post({ id: req.id, op: 'error', error: 'closed' })
    const made = await ready?.catch(() => undefined)
    if (!made) return post({ id: req.id, op: 'error', error: 'NoStore' })
    post(await answerKnowledge(made, req))
  })
})

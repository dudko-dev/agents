// The search index's Web Worker: the index of the person's files and chats, kept in the reserved
// database `STORAGE.knowledge` and ranked in this worker's memory. The page sends documents one at
// a time and asks searches; nothing here reads the workspace, the chats or the network. Once its
// database is deleted or upgraded elsewhere it answers every request with an error and says
// `closed` (id 0): the page then stops using it.
import {
  KnowledgeEngine,
  answerKnowledge,
  type KnowledgeRequest,
  type KnowledgeResponse,
} from './engine.ts'
import { IdbKnowledgeStore } from './db.ts'

const post = (message: KnowledgeResponse) => (self as unknown as Worker).postMessage(message)

let closed = false
const store = new IdbKnowledgeStore(() => {
  if (closed) return
  closed = true
  post({ id: 0, op: 'closed' })
})
const engine = new KnowledgeEngine(store)

// One request at a time, in the order sent: a document's put and the search after it never cross.
let queue: Promise<unknown> = Promise.resolve()

self.addEventListener('message', (event: MessageEvent<KnowledgeRequest>) => {
  const req = event.data
  queue = queue.then(async () => {
    if (closed) return post({ id: req.id, op: 'error', error: 'closed' })
    post(await answerKnowledge(engine, req))
  })
})

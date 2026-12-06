// TEST-ONLY: the scripted node runner the pipeline pages share - a node answers when the test
// calls `window.finish(id)`; `window.requests` keeps what each node was asked.
const waiting = new Map()
window.requests = {}
window.finish = (id) => waiting.get(id)?.()

export const runNode = async (node, input) => {
  window.requests[node.id] = input.request
  await new Promise((resolve) => waiting.set(node.id, resolve))
  waiting.delete(node.id)
  return { text: `${node.id} done` }
}

export const definition = {
  version: 1,
  name: 'Release notes',
  entry: 'writer',
  nodes: [
    { id: 'writer', name: 'Writer', position: { x: 0, y: 0 } },
    { id: 'reviewer', name: 'Reviewer', position: { x: 320, y: 0 } },
  ],
  edges: [{ id: 'e1', from: 'writer', to: 'reviewer' }],
}

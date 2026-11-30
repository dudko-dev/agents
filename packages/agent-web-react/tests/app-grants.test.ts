// "Always allow" given to an MCP App's tool lives as long as the PAGE, not the agent: useAgent
// keeps the set and hands it to the core's `approveAppToolCall`, so a new agent (a `deps` change,
// a remount of the chat) does not ask again. A reload - a new module - forgets it.
import { renderHook, turn } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useAgent } from '../dist/index.js'
import { scriptedModel, type Reply } from './helpers/scripted-model.ts'

const call = {
  tool: 'wx__flights_book',
  toolName: 'flights.book',
  server: 'wx',
  resourceUri: 'ui://wx/travel',
  input: { flight: 'SL 418' },
  readOnly: false,
}

const config = () => ({
  model: scriptedModel((): Reply => ({ text: 'ok' })).model,
  toolMode: 'native' as const,
  toolApproval: { mode: 'ask-writes' as const },
})

type Hook = ReturnType<typeof useAgent>

const mount = async (deps: unknown[], grants?: Set<string>) => {
  const cfg = config()
  const hook = renderHook(
    (p: { deps: unknown[] }) =>
      useAgent(cfg, { deps: p.deps, ...(grants ? { appToolGrants: grants } : {}) }),
    { deps },
  )
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  return hook
}

/** Ask for the app's call; answer "Always allow" when it is asked. Resolves with whether it was. */
const askOnce = async (
  hook: Awaited<ReturnType<typeof mount>>,
  answer: (h: Hook, id: string) => void,
): Promise<boolean> => {
  let done = false
  const pending = hook.result.current.approveAppToolCall(call).then(() => {
    done = true
  })
  let asked = false
  await hook.settle(
    () => done || hook.result.current.pendingApprovals.some((a) => a.app),
    'the request or the answer',
  )
  const req = hook.result.current.pendingApprovals.find((a) => a.app)
  if (req) {
    asked = true
    answer(hook.result.current, req.id)
  }
  await pending
  await turn()
  return asked
}

test('app grants: "always allow" for an app survives a new agent of the hook, and a remount', async () => {
  const always = (h: Hook, id: string) => h.approve(id, { remember: true })
  const a = await mount([1])
  assert.equal(await askOnce(a, always), true, 'asked the first time')
  assert.equal(await askOnce(a, always), false, 'remembered for this agent')
  // A new agent (deps changed): still remembered.
  await a.commit({ deps: [2] })
  await a.settle(() => a.result.current.status === 'ready', 'the new agent')
  assert.equal(await askOnce(a, always), false, 'remembered across a rebuild')
  await a.unmount()
  // A remount (the chat left and came back): the page's set, still remembered.
  const b = await mount([1])
  assert.equal(await askOnce(b, always), false, 'remembered across a remount')
  await b.unmount()
  // A host's own set is its own: a fresh one asks.
  const c = await mount([1], new Set())
  assert.equal(await askOnce(c, always), true, "a host's own set starts empty")
  await c.unmount()
})

test('app grants: guard - another connection under the same name is asked again; the request names its frame', async () => {
  const grants = new Set<string>()
  const hook = await mount([1], grants)
  const always = (h: Hook, id: string) => h.approve(id, { remember: true })
  const askWith = async (patch: Record<string, unknown>) => {
    let done = false
    const pending = hook.result.current
      .approveAppToolCall({ ...call, ...patch })
      .then(() => (done = true))
    await hook.settle(
      () => done || hook.result.current.pendingApprovals.some((a) => a.app),
      'the request or the answer',
    )
    const req = hook.result.current.pendingApprovals.find((a) => a.app)
    if (req) always(hook.result.current, req.id)
    await pending
    await turn()
    return req
  }
  // travel.a.com: asked, "Always allow"; the request is drawn with the frame that asked.
  const first = await askWith({ serverId: 'conn-a', frame: 'frame-1' })
  assert.equal(first?.app?.frame, 'frame-1')
  assert.equal(await askWith({ serverId: 'conn-a', frame: 'frame-1' }), undefined, 'remembered')
  // Removed, and travel.b.com added under the same name: another connection, asked again.
  assert.ok(await askWith({ serverId: 'conn-b', frame: 'frame-2' }), 'asked for the new server')
  await hook.unmount()
})

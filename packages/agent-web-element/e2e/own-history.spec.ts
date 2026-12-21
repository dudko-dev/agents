import { expect, test } from './test.ts'
import { mockGemini } from '../../agent-web-react/e2e/gemini.ts'
import { answers, openPage, send } from './helpers.ts'
import { startPageServer, type IPageServer } from './page-server.ts'

/**
 * `history` takes any `ChatHistory`, not only the IndexedDB `ChatHistoryStore`: a page whose chats
 * live somewhere else hands the element its own store. Here a store in the page's memory that
 * records every call it gets; the element lists its chats, opens one, saves a turn through its
 * `save`, and makes no IndexedDB database of its own for it.
 */

let site: IPageServer
test.beforeAll(async () => {
  site = await startPageServer()
})
test.afterAll(async () => {
  await site.close()
})

const OWN = `
  const chats = new Map([
    ['old-1', { id: 'old-1', title: 'seeded topic', createdAt: 1, updatedAt: 5,
      messages: [
        { id: 'm0', role: 'user', content: 'seeded topic', pending: false },
        { id: 'm1', role: 'assistant', content: 'Seeded answer.', pending: false },
      ] }],
  ])
  window.calls = []
  window.own = {
    dbName: undefined,
    async list() {
      calls.push('list')
      return [...chats.values()]
        .map(({ messages, ...rest }) => ({ ...rest, messageCount: messages.length }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
    },
    async get(id) { calls.push('get ' + id); return chats.get(id) },
    async put(record) { calls.push('put ' + record.id); chats.set(record.id, record) },
    async save(view) { calls.push('save'); chats.set(view.id, view); return { record: view, merged: false } },
    async delete(id) { calls.push('delete ' + id); chats.delete(id) },
    async clear() { calls.push('clear'); chats.clear() },
  }
  window.chats = chats
  document.getElementById('chat').history = window.own
`

test('a store of the host’s own: the element lists its chats, opens one, saves a turn through it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockGemini(page, answers('Noted.'))
  const body = '<dd-agent-chat id="chat" style="height: 800px"></dd-agent-chat>'
  await openPage(page, site, 'own-history.html', { body, setup: OWN })
  const chat = page.locator('#chat')
  const list = chat.locator('.awr-history')

  // Its list is the sidebar, and its latest chat is open.
  await expect(list.locator('.awr-history__open', { hasText: 'seeded topic' })).toBeVisible()
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Seeded answer.')

  // A new turn is saved by the store's own `save`.
  await list.getByRole('button', { name: 'New chat' }).click()
  await send(chat, 'a new question')
  await expect(chat.locator('.awr-msg--assistant')).toContainText('Noted.')
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { chats: Map<string, unknown> }).chats.size),
    )
    .toBe(2)
  const calls = await page.evaluate(() => (window as unknown as { calls: string[] }).calls)
  expect(calls).toContain('save')
  expect(calls).toContain('list')
  // Nothing outside the six members was asked of it.
  for (const call of calls) expect(call).toMatch(/^(list|get .+|put .+|save|delete .+|clear)$/)
  await expect(list.locator('.awr-history__open', { hasText: 'a new question' })).toBeVisible()

  // The default store was never made: no `agent-web-react` database on this page.
  const databases = await page.evaluate(async () =>
    (await indexedDB.databases()).map((d) => d.name),
  )
  expect(databases).not.toContain('agent-web-react')
})

import { expect, test, type Page } from '@playwright/test'

// Opening the chat with saved chats: the latest one is read and shown. Until it is in the state
// the transcript shows a quiet placeholder - never the empty state, which flashed for a moment
// before the conversation popped in (reported by the owner). The DOM is recorded from the first
// node on (a MutationObserver installed before the page's scripts): no frame of the empty state
// may come between the start and the restored messages.

const seedChat = async (page: Page) => {
  await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const r = indexedDB.open('agent-web-demo-chats-notes', 1)
      r.onupgradeneeded = () => r.result.createObjectStore('chats', { keyPath: 'id' })
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const tx = db.transaction('chats', 'readwrite')
    const now = Date.now()
    tx.objectStore('chats').put({
      id: 'seeded-restore',
      title: 'Restored',
      createdAt: now,
      updatedAt: now,
      messages: [
        { id: 'u1', role: 'user', content: 'Saved question', pending: false },
        { id: 'a1', role: 'assistant', content: 'Saved answer', pending: false },
      ],
    })
    await new Promise((resolve) => (tx.oncomplete = resolve))
    db.close()
  })
}

/** Records, in order, every time the empty state, the placeholder or a message is added. */
const recordTranscript = () => {
  const seen: string[] = []
  ;(window as unknown as { transcriptLog: string[] }).transcriptLog = seen
  const look = (node: Node) => {
    if (!(node instanceof Element)) return
    for (const [selector, name] of [
      ['.awr-messages__empty', 'empty'],
      ['.awr-messages__restoring', 'restoring'],
      ['.awr-msg', 'message'],
    ] as const)
      if (node.matches(selector) || node.querySelector(selector)) {
        if (seen.at(-1) !== name) seen.push(name)
      }
  }
  new MutationObserver((records) => {
    for (const r of records) r.addedNodes.forEach(look)
  }).observe(document, { childList: true, subtree: true })
}

test('a saved chat opens without an empty-state frame before it', async ({ page }) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await seedChat(page)
  await page.addInitScript(recordTranscript)
  await page.reload()
  await expect(page.locator('.awr-msg').filter({ hasText: 'Saved answer' })).toBeVisible()
  const log = await page.evaluate(
    () => (window as unknown as { transcriptLog: string[] }).transcriptLog,
  )
  expect(log).not.toContain('empty')
  expect(log.at(-1)).toBe('message')
  // What was there already is not a message arriving: no rise-in for it.
  await expect(page.locator('.awr-msg--enter')).toHaveCount(0)
  // Nothing busy left, and no placeholder.
  await expect(page.locator('.awr-messages__restoring')).toHaveCount(0)
  await expect(page.locator('.awr-chat__body[aria-busy]')).toHaveCount(0)
})

test('with no saved chat, the empty state shows as before', async ({ page }) => {
  await page.goto('/')
  await page.getByPlaceholder('AIza…').fill('AIza-test-key')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.awr-messages__empty')).toBeVisible()
})

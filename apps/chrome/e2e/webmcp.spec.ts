import { expect, test, type Page } from '@playwright/test'
import { launchExtension, startSite, type Extension, type Site } from './extension.ts'
import {
  allowOnce,
  callsInTurn,
  callsTool,
  chatOf,
  guardNetwork,
  lastAnswer,
  openPanel,
  scripted,
  send,
  setSiteRule,
  toolResponse,
} from './panel.ts'

/**
 * Stage 3 in a browser: a site's own tools (WebMCP). `e2e/pages/webmcp.html` registers
 * `add_to_cart` on a stand-in `navigator.modelContext`; the extension lists it in the page's own
 * world and calls it - asked every time, Deny sends nothing, Allow calls it once and the result
 * reaches the (scripted) model. The switch off: the tools are not there at all.
 */

let ext: Extension
let site: Site
let leaked: string[]
const SITE = '127.0.0.1'

const start = async (webmcp: boolean) => {
  site = await startSite()
  ext = await launchExtension({ granted: true })
  await ext.worker.evaluate((on) => chrome.storage.local.set({ 'dd-agent/webmcp': on }), webmcp)
  leaked = []
  await guardNetwork(ext, site, leaked)
}

test.afterEach(async () => {
  await ext?.close()
  await site?.close()
  expect(leaked).toEqual([])
})

const openShop = async (): Promise<{ page: Page; tabId: number }> => {
  const page = await ext.context.newPage()
  await page.goto(site.url('page/webmcp'))
  const tabId = await ext.worker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)!.id!,
    page.url(),
  )
  return { page, tabId }
}

const deny = (panel: Page) => chatOf(panel).getByRole('button', { name: 'Deny', exact: true })

test('listing asks on an Ask site; a call asks with the site, the tool and the input - Deny sends nothing', async () => {
  await start(true)
  const { page, tabId } = await openShop()
  const calls = await scripted(
    ext,
    callsInTurn(
      [
        { name: 'site_tools_list', args: () => ({ tabId }) },
        {
          name: 'site_tool_call',
          args: () => ({ tabId, name: 'add_to_cart', input: { item: 'pizza' } }),
        },
      ],
      () => 'Not added.',
    ),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Add a pizza with the shop’s own tool')
  const chat = chatOf(panel)
  await expect(chat).toContainText(`site_tools_list@${SITE}`)
  await allowOnce(panel).click()
  await expect(chat).toContainText(`site_tool_call@${SITE}`)
  await expect(chat).toContainText('add_to_cart')
  await expect(chat).toContainText('"item": "pizza"')
  await expect(chat.getByRole('button', { name: 'Always allow', exact: true })).toHaveCount(0)
  await deny(panel).click()
  await expect(lastAnswer(panel)).toHaveText('Not added.')
  await expect(page.locator('#count')).toHaveText('0')
  // The list reached the model as the site's data, fenced.
  const list = JSON.stringify(toolResponse(calls, 'site_tools_list'))
  expect(list).toContain('add_to_cart')
  expect(list).toContain('"untrusted":true')
  expect(list).toMatch(/<<<page-content [0-9a-f]{12}>>>\\nAdd an item to the cart/)
  expect(JSON.stringify(toolResponse(calls, 'site_tool_call'))).not.toContain('added')
})

test('on a site set to Allow a call is still asked; Allow calls it once and the result reaches the model', async () => {
  await start(true)
  const { page, tabId } = await openShop()
  await setSiteRule(ext, SITE, 'allow')
  const calls = await scripted(
    ext,
    callsTool(
      'site_tool_call',
      { tabId, name: 'add_to_cart', input: { item: 'pizza' } },
      () => 'Added.',
    ),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Add a pizza with the shop’s own tool')
  await expect(chatOf(panel)).toContainText(`site_tool_call@${SITE}`)
  await expect(page.locator('#count')).toHaveText('0')
  await allowOnce(panel).click()
  await expect(lastAnswer(panel)).toHaveText('Added.')
  await expect(page.locator('#count')).toHaveText('1')
  await expect(page.locator('#last')).toHaveText('pizza')
  const result = JSON.stringify(toolResponse(calls, 'site_tool_call'))
  expect(result).toContain('\\"added\\":\\"pizza\\"')
  expect(result).toContain('"untrusted":true')
})

test('the switch off: the site tools are not offered to the model at all', async () => {
  await start(false)
  await openShop()
  const calls = await scripted(
    ext,
    callsTool('tabs_list', {}, () => 'Listed.'),
  )
  const panel = await openPanel(ext)
  await send(panel, 'List my tabs')
  await expect(lastAnswer(panel)).toHaveText('Listed.')
  expect(calls.length).toBeGreaterThan(0)
  for (const c of calls) {
    expect(c.tools).not.toContain('site_tool_call')
    expect(c.raw).not.toContain('site_tool_call')
  }
})

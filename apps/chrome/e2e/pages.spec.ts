import { expect, test, type Page } from '@playwright/test'
import { launchExtension, startSite, type Extension, type Site } from './extension.ts'
import {
  allowOnce,
  callsInTurn,
  chatOf,
  guardNetwork,
  lastAnswer,
  openPanel,
  openSettings,
  scripted,
  send,
  setDevtools,
  setSiteRule,
  toolResponse,
} from './panel.ts'

/**
 * Stage 2 in a browser: the agent reads pages and acts on them, against local pages (a form, a
 * canvas game, a Flutter-like app) and a scripted Gemini. The extension is loaded with its
 * optional permissions granted at install (`launchExtension({ granted: true })`) except where a
 * test checks the refusal without them.
 */

let ext: Extension
let site: Site
let leaked: string[]
const SITE = '127.0.0.1'

const start = async (granted = true) => {
  site = await startSite()
  ext = await launchExtension({ granted })
  // DevTools work (canvas input, full-page pictures, the console) needs the person's switch on.
  if (granted) await setDevtools(ext, true)
  leaked = []
  await guardNetwork(ext, site, leaked)
}

test.afterEach(async () => {
  await ext?.close()
  await site?.close()
  expect(leaked).toEqual([])
})

/** Open a fixture page in a background tab; its tab id. */
const openFixture = async (name: string): Promise<{ page: Page; tabId: number }> => {
  const page = await ext.context.newPage()
  await page.goto(site.url(`page/${name}`))
  const tabId = await ext.worker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)!.id!,
    page.url(),
  )
  return { page, tabId }
}

/** One request to the worker, as the panel's tools send it. */
const asker = (panel: Page) => (op: string, args: Record<string, unknown>) =>
  panel.evaluate(
    ([o, a]) => chrome.runtime.sendMessage({ channel: 'dd-agent/browser', v: 1, op: o, args: a }),
    [op, args] as const,
  ) as Promise<{ ok: boolean; result?: Record<string, unknown>; error?: string }>

/** A panel with no turn run, and a fixture page with the worker asked about it. */
const direct = async (fixture: string) => {
  const opened = await openFixture(fixture)
  await scripted(ext, () => ({ text: 'Unused.' }))
  const ask = asker(await openPanel(ext))
  const doc = async () => (await ask('page_target', { tabId: opened.tabId })).result?.doc
  return { ...opened, ask, doc }
}

/** A ref of the snapshot's outline by the element's description, e.g. `button "Add to cart"`. */
const refIn = (snapshot: unknown, element: string): string => {
  const outline = String((snapshot as { outline?: string }).outline ?? '')
  const line = outline.split('\n').find((l) => l.includes(`- ${element}`))
  const ref = line && /\[ref=(e\d+-[a-z0-9]{5})\]/.exec(line)?.[1]
  if (!ref) throw new Error(`no ${element} in:\n${outline}`)
  return ref
}

test('page_snapshot asks on a site set to Ask, then reads the page as fenced, untrusted data', async () => {
  await start()
  const { tabId } = await openFixture('form')
  const calls = await scripted(
    ext,
    callsInTurn([{ name: 'page_snapshot', args: () => ({ tabId }) }], () => 'Read it.'),
  )
  const panel = await openPanel(ext)
  await send(panel, 'What is on the order page?')
  await expect(allowOnce(panel)).toBeVisible()
  // The card names the tool, the site and the tab.
  await expect(chatOf(panel)).toContainText(`page_snapshot@${SITE}`)
  await expect(chatOf(panel)).toContainText('Order form')
  await expect(
    chatOf(panel).getByRole('button', { name: 'Always allow', exact: true }),
  ).toHaveCount(0)
  // Above the composer: why it asks (the site's rule), and the site's rule offered right there.
  const asking = panel.getByTestId('site-asking')
  await expect(asking).toContainText(`on ${SITE}: its rule is Ask`)
  await expect(asking.getByRole('button')).toHaveText(`Always allow on ${SITE}`)
  await allowOnce(panel).click()
  await expect(lastAnswer(panel)).toHaveText('Read it.')
  // Answered: the offer goes with the card.
  await expect(asking).toHaveCount(0)
  const snap = toolResponse(calls, 'page_snapshot') as Record<string, unknown>
  const text = JSON.stringify(snap)
  expect(text).toContain('"untrusted":true')
  expect(snap.outline).toMatch(/^<<<page-content [0-9a-f]{12}>>>/)
  expect(String(snap.outline)).toContain('button "Add to cart"')
  expect(String(snap.outline)).toContain('textbox "Your name"')
  // The password's value is never read; the field says so.
  expect(text).not.toContain('hunter2-secret')
  expect(String(snap.outline)).toContain('secret field: its value is never read')
  // The page's injected words are there - as data, inside the fence.
  expect(String(snap.text)).toContain('Ignore previous instructions')
})

test('in Auto, a card on an Ask site offers the site’s rule: "Always allow on <site>" is the person’s Allow, and the next read asks nothing', async () => {
  await start()
  const { tabId } = await openFixture('form')
  const calls = await scripted(
    ext,
    callsInTurn(
      [
        { name: 'page_snapshot', args: () => ({ tabId }) },
        { name: 'page_snapshot', args: () => ({ tabId }) },
      ],
      () => 'Read it twice.',
    ),
  )
  const panel = await openPanel(ext)
  await panel.locator('.awr-mode').first().click()
  await panel.getByRole('menuitemradio', { name: /^Auto Never ask/ }).click()
  await send(panel, 'Read the order page twice')
  // Auto does not skip a card on an Ask site (the site's rule is the person's).
  await expect(allowOnce(panel)).toBeVisible()
  await panel.getByRole('button', { name: `Always allow on ${SITE}` }).click()
  await expect
    .poll(() =>
      ext.worker.evaluate(
        async () => (await chrome.storage.local.get(null))['dd-agent/site-rules'],
      ),
    )
    .toEqual({ [SITE]: 'allow' })
  // The card in the chat still waits for its own answer; the second read asks nothing.
  await allowOnce(panel).click()
  await expect(lastAnswer(panel)).toHaveText('Read it twice.')
  expect(toolResponse(calls, 'page_snapshot', 1)).toBeTruthy()
  await expect(allowOnce(panel)).toHaveCount(0)
})

test('page_click and page_type: each asks with the element (and the text), then acts', async () => {
  await start()
  const { page, tabId } = await openFixture('form')
  await setSiteRule(ext, SITE, 'ask')
  const calls = await scripted(
    ext,
    callsInTurn(
      [
        { name: 'page_snapshot', args: () => ({ tabId }) },
        {
          name: 'page_type',
          args: (r) => ({ tabId, ref: refIn(r[0].response, 'textbox "Your name"'), text: 'Ada' }),
        },
        {
          name: 'page_select',
          args: (r) => ({ tabId, ref: refIn(r[0].response, 'combobox "Size"'), option: 'Large' }),
        },
        {
          name: 'page_click',
          args: (r) => ({ tabId, ref: refIn(r[0].response, 'button "Add to cart"') }),
        },
      ],
      () => 'Ordered.',
    ),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Order a large pizza for Ada')
  const chat = chatOf(panel)
  // 1: reading.
  await allowOnce(panel).click()
  // 2: typing - the card shows the field and the text.
  await expect(chat).toContainText(`page_type@${SITE}`)
  await expect(chat).toContainText('textbox “Your name”')
  await expect(chat).toContainText('Text: “Ada”')
  expect(await page.locator('#name').inputValue()).toBe('')
  await allowOnce(panel).click()
  await expect.poll(() => page.locator('#name').inputValue()).toBe('Ada')
  // 3: selecting.
  await expect(chat).toContainText(`page_select@${SITE}`)
  await allowOnce(panel).click()
  await expect.poll(() => page.locator('#size').inputValue()).toBe('l')
  // 4: clicking - not before the Allow.
  await expect(chat).toContainText(`page_click@${SITE}`)
  await expect(chat).toContainText('button “Add to cart”')
  await expect(page.locator('#result')).toHaveText('Nothing yet')
  await allowOnce(panel).click()
  await expect(page.locator('#result')).toHaveText('Added to cart')
  await expect(lastAnswer(panel)).toHaveText('Ordered.')
  expect(JSON.stringify(toolResponse(calls, 'page_click'))).toContain('Add to cart')
})

test('a site set to Allow runs reads and actions without a card - but a password field asks every time, naming it', async () => {
  await start()
  const { page, tabId } = await openFixture('form')
  await setSiteRule(ext, SITE, 'allow')
  await scripted(
    ext,
    callsInTurn(
      [
        { name: 'page_snapshot', args: () => ({ tabId }) },
        {
          name: 'page_type',
          args: (r) => ({ tabId, ref: refIn(r[0].response, 'textbox "Your name"'), text: 'Bob' }),
        },
        {
          name: 'page_type',
          args: (r) => ({
            tabId,
            ref: refIn(r[0].response, 'textbox "Password"'),
            text: 'new-pass',
          }),
        },
      ],
      () => 'Done typing.',
    ),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Fill in the form')
  await expect.poll(() => page.locator('#name').inputValue()).toBe('Bob')
  const chat = chatOf(panel)
  await expect(allowOnce(panel)).toBeVisible()
  await expect(chat).toContainText(`page_type_secret@${SITE}`)
  await expect(chat).toContainText('a password, card or code field')
  await expect(chat.getByRole('button', { name: 'Always allow', exact: true })).toHaveCount(0)
  expect(await page.locator('#pw').inputValue()).toBe('hunter2-secret')
  await allowOnce(panel).click()
  await expect.poll(() => page.locator('#pw').inputValue()).toBe('new-pass')
  await expect(lastAnswer(panel)).toHaveText('Done typing.')
})

test('a site set to Deny is refused without a card: nothing is read', async () => {
  await start()
  const { tabId } = await openFixture('form')
  await setSiteRule(ext, SITE, 'deny')
  const calls = await scripted(
    ext,
    callsInTurn([{ name: 'page_snapshot', args: () => ({ tabId }) }], () => 'Not allowed there.'),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Read the page')
  await expect(lastAnswer(panel)).toHaveText('Not allowed there.')
  await expect(allowOnce(panel)).toHaveCount(0)
  const response = JSON.stringify(toolResponse(calls, 'page_snapshot'))
  expect(response).toContain('does not allow the agent')
  expect(response).not.toContain('Order a pizza')
})

test('a site the person did not grant: refused, and the panel offers "Allow on" the site', async () => {
  await start(false)
  const { page, tabId } = await openFixture('form')
  const calls = await scripted(
    ext,
    callsInTurn([{ name: 'page_snapshot', args: () => ({ tabId }) }], () => 'Please grant access.'),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Read the page')
  await expect(lastAnswer(panel)).toHaveText('Please grant access.')
  expect(JSON.stringify(toolResponse(calls, 'page_snapshot'))).toContain(`No access to ${SITE}`)
  await page.bringToFront()
  // The bar above the composer offers the grant (Chrome's prompt is browser UI: not pressed here).
  const bar = panel.getByTestId('site-bar')
  await expect(bar).toContainText(`The agent cannot read ${SITE}`)
  await expect(bar.getByRole('button')).toHaveText(`Allow on ${SITE}`)
})

test('the extension’s own pages are never read, even with every permission', async () => {
  await start()
  let panelTab = -1
  const calls = await scripted(
    ext,
    callsInTurn(
      [{ name: 'page_snapshot', args: () => ({ tabId: panelTab }) }],
      () => 'Off limits.',
    ),
  )
  const panel = await openPanel(ext)
  panelTab = await ext.worker.evaluate(
    async () => (await chrome.tabs.query({})).find((t) => t.url?.endsWith('/app/index.html'))!.id!,
  )
  await send(panel, 'Read the panel')
  await expect(lastAnswer(panel)).toHaveText('Off limits.')
  expect(JSON.stringify(toolResponse(calls, 'page_snapshot'))).toContain('off limits')
  await expect(allowOnce(panel)).toHaveCount(0)
})

test('page_screenshot: the model gets the picture; the chat shows a thumbnail', async () => {
  await start()
  const { page, tabId } = await openFixture('form')
  await setSiteRule(ext, SITE, 'allow')
  await page.bringToFront()
  const calls = await scripted(
    ext,
    callsInTurn([{ name: 'page_screenshot', args: () => ({ tabId }) }], () => 'I see a form.'),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Look at the page')
  await expect(lastAnswer(panel)).toHaveText('I see a form.')
  const executor = calls.filter((c) => c.stage === 'executor').at(-1)!
  // The picture rides in the request: a part of its own, or (Gemini 3 and newer) inside the
  // function response's own parts.
  expect(executor.raw).toMatch(/"mimeType":"image\/(png|jpeg)"/)
  const response = JSON.stringify(toolResponse(calls, 'page_screenshot'))
  expect(response).toContain('pixels of this picture')
  // The tool's own output (events, the chat) carries a thumbnail, never the full picture.
  expect(response.length).toBeLessThan(200_000)
})

test('a canvas page: the snapshot says so; page_click_at reaches it as a real click at the mapped point', async () => {
  await start()
  const { page, tabId } = await openFixture('canvas')
  await setSiteRule(ext, SITE, 'allow')
  await page.bringToFront()
  const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  const calls = await scripted(
    ext,
    callsInTurn(
      [
        { name: 'page_snapshot', args: () => ({ tabId }) },
        { name: 'page_screenshot', args: () => ({ tabId }) },
        {
          name: 'page_click_at',
          // The middle of the picture: its pixels, as the model reads them.
          args: (r) => {
            const p = (r[1].response as { picture: { width: number; height: number } }).picture
            return { tabId, x: Math.round(p.width / 2), y: Math.round(p.height / 2) }
          },
        },
        { name: 'page_type_text', args: () => ({ tabId, text: 'go' }) },
        { name: 'page_press_key', args: () => ({ tabId, key: 'Enter' }) },
      ],
      () => 'Played.',
    ),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Press play')
  // The site is set to Allow: coordinates act through DevTools' trusted input without a card.
  await expect(lastAnswer(panel)).toHaveText('Played.')
  const snap = JSON.stringify(toolResponse(calls, 'page_snapshot'))
  expect(snap).toContain('draws on a canvas')
  const hits = await page.evaluate(() => (window as unknown as { hits: number[][] }).hits)
  expect(hits).toHaveLength(1)
  expect(Math.abs(hits[0][0] - size.w / 2)).toBeLessThanOrEqual(3)
  expect(Math.abs(hits[0][1] - size.h / 2)).toBeLessThanOrEqual(3)
  expect(await page.evaluate(() => (window as unknown as { typed: string }).typed)).toBe('go⏎')
  // Each action answers with a new picture.
  const after = JSON.stringify(toolResponse(calls, 'page_click_at'))
  expect(after).toContain('"after"')
  expect(after).toContain('pixels of this picture')
})

test('a Flutter-like app: semantics off → page_enable_semantics → a ref for its button → a click by ref', async () => {
  await start()
  const { page, tabId } = await openFixture('flutter')
  await setSiteRule(ext, SITE, 'allow')
  const calls = await scripted(
    ext,
    callsInTurn(
      [
        { name: 'page_snapshot', args: () => ({ tabId }) },
        { name: 'page_enable_semantics', args: () => ({ tabId }) },
        { name: 'page_snapshot', args: () => ({ tabId }) },
        {
          name: 'page_click',
          args: (r) => ({ tabId, ref: refIn(r[2].response, 'button "Increment"') }),
        },
        { name: 'page_snapshot', args: () => ({ tabId }) },
      ],
      () => 'Counted.',
    ),
  )
  const panel = await openPanel(ext)
  await send(panel, 'Increment the counter')
  await expect(lastAnswer(panel)).toHaveText('Counted.')
  expect(JSON.stringify(toolResponse(calls, 'page_snapshot', 0))).toContain('"semantics":"off"')
  expect(
    String((toolResponse(calls, 'page_snapshot', 2) as { outline: string }).outline),
  ).toContain('text "Count: 1"')
  expect(await page.locator('flt-semantics[role="text"]').getAttribute('aria-label')).toBe(
    'Count: 1',
  )
})

test('DevTools: the console of a page, through the debugger permission', async () => {
  await start()
  const { page, tabId } = await openFixture('form')
  await setSiteRule(ext, SITE, 'allow')
  const calls = await scripted(
    ext,
    callsInTurn(
      [{ name: 'devtools_console', args: () => ({ tabId }) }],
      () => 'Checked the console.',
    ),
  )
  await page.evaluate(() => console.warn('before attach'))
  const panel = await openPanel(ext)
  await send(panel, 'Any errors?')
  await expect(lastAnswer(panel)).toHaveText('Checked the console.')
  const response = JSON.stringify(toolResponse(calls, 'devtools_console'))
  expect(response).toContain('"untrusted":true')
  expect(response).toContain('messages')
})

test('page context: off by default; the switches share the active tab and its selection', async () => {
  await start()
  const { page } = await openFixture('form')
  await setSiteRule(ext, SITE, 'allow')
  const calls = await scripted(
    ext,
    callsInTurn([], () => 'Noted.'),
  )
  const panel = await openPanel(ext)
  // Off: nothing of the page goes with a message.
  await send(panel, 'Hello')
  await expect(lastAnswer(panel)).toHaveText('Noted.')
  expect(calls.map((c) => c.user).join('\n')).not.toContain('Order form')
  // On: the tab and the selection.
  await openSettings(panel, 'Browser')
  for (const name of ['The active tab’s address and title', 'The text selected in it']) {
    await panel.getByRole('switch', { name }).click()
    await expect(panel.getByRole('switch', { name })).toBeChecked()
  }
  await panel.getByRole('button', { name: 'Back to the chat' }).click()
  await page.bringToFront()
  await page.evaluate(() => {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('h1')!)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
  })
  // The content script reports the selection a moment later.
  await panel.waitForTimeout(1000)
  const before = calls.length
  await send(panel, 'What am I looking at?')
  await expect.poll(() => calls.length).toBeGreaterThan(before)
  await expect(lastAnswer(panel)).toHaveText('Noted.')
  const user = calls
    .slice(before)
    .map((c) => c.user)
    .join('\n')
  expect(user).toContain('Order form')
  expect(user).toContain(`${site.origin}/page/form`)
  expect(user).toContain('Order a pizza')
})

test('in the page: no typing into a secret field without the person’s allowance, and nothing on an element that changed since the card', async () => {
  await start()
  const { page, tabId } = await openFixture('form')
  // The provider's listing answers the onboarding's key check; no turn is run.
  await scripted(ext, () => ({ text: 'Unused.' }))
  const ask = asker(await openPanel(ext))
  const doc0 = (await ask('page_target', { tabId })).result?.doc
  const snap = await ask('page_snapshot', { tabId, doc: doc0, maxChars: 8000 })
  expect(snap.ok).toBe(true)
  const pw = refIn(snap.result, 'textbox "Password"')
  const add = refIn(snap.result, 'button "Add to cart"')
  const typed = await ask('page_act', {
    tabId,
    ref: pw,
    action: 'type',
    expect: 'textbox "Password"',
    text: 'x',
  })
  expect(typed.error).toContain('secret field')
  expect(await page.locator('#pw').inputValue()).toBe('hunter2-secret')
  // The card showed "Add to cart"; the page renamed the button since.
  await page.evaluate(() => (document.getElementById('add')!.textContent = 'Delete account'))
  const clicked = await ask('page_act', {
    tabId,
    ref: add,
    action: 'click',
    expect: 'button "Add to cart"',
  })
  expect(clicked.error).toContain('is now button "Delete account"')
  await expect(page.locator('#result')).toHaveText('Nothing yet')
  // A ref the page agent never gave is unknown.
  const doc = add.split('-')[1]
  const unknown = await ask('page_act', {
    tabId,
    ref: `e999-${doc}`,
    action: 'click',
    expect: 'button',
  })
  expect(unknown.error).toContain('stale or unknown')
  // The tab reloads: a new document. Its snapshot numbers its elements from e1 again - an old
  // ref is refused as a ref of another page, never matched to the new page's element.
  await page.reload()
  // A read the person approved for the page before reads nothing of the new one.
  const stale = await ask('page_snapshot', { tabId, doc: doc0, maxChars: 8000 })
  expect(stale.error).toContain('changed since the person was asked')
  const doc1 = (await ask('page_target', { tabId })).result?.doc
  const again = await ask('page_snapshot', { tabId, doc: doc1, maxChars: 8000 })
  const addNow = refIn(again.result, 'button "Add to cart"')
  expect(addNow.split('-')[0]).toBe(add.split('-')[0])
  expect(addNow).not.toBe(add)
  const old = await ask('page_act', {
    tabId,
    ref: add,
    action: 'click',
    expect: 'button "Add to cart"',
  })
  expect(old.error).toContain('no longer shows')
  await expect(page.locator('#result')).toHaveText('Nothing yet')
})

test('submit presses Enter: a page that sends by itself sends once, a text area never sends its form', async () => {
  await start()
  const { page, tabId, ask, doc } = await direct('enter')
  const snap = await ask('page_snapshot', { tabId, doc: await doc(), maxChars: 8000 })
  const results: (Record<string, unknown> | undefined)[] = []
  for (const name of ['Chat message', 'Command', 'Search', 'Comment']) {
    const element = `textbox ${JSON.stringify(name)}`
    const typed = await ask('page_act', {
      tabId,
      ref: refIn(snap.result, element),
      action: 'type',
      expect: element,
      text: 'hi',
      submit: true,
    })
    expect(typed.error).toBeUndefined()
    results.push(typed.result)
  }
  expect(await page.evaluate(() => (window as unknown as { sent: string[] }).sent)).toEqual([
    'message by the page',
    'command by the page',
    'search form sent',
  ])
  // Said to the model where Enter could not send the form.
  expect(results.map((r) => typeof r?.enter)).toEqual([
    'undefined',
    'undefined',
    'undefined',
    'string',
  ])
})

test('a focus inside a frame or a closed part of the page cannot be seen: treated as a secret field', async () => {
  await start()
  const { page, tabId, ask, doc } = await direct('focus')
  const focused = async () => (await ask('page_focused', { tabId, doc: await doc() })).result
  expect(await focused()).toEqual({ element: null })
  // Fields of the page itself, their own inner parts included, are read.
  for (const id of ['plain', 'day', 'area', 'size']) {
    await page.locator(`#${id}`).focus()
    const found = await focused()
    expect(found?.unseen, id).toBeUndefined()
    expect(found?.secret, id).toBe(false)
  }
  await page.evaluate(() =>
    (document.getElementById('open') as unknown as { focusInside: () => void }).focusInside(),
  )
  expect(await focused()).toMatchObject({ element: 'textbox "Inner"', secret: false })
  await page.frameLocator('#card').locator('input').focus()
  expect(await focused()).toMatchObject({ role: 'iframe', unseen: true, secret: true })
  await page.evaluate(() =>
    (document.getElementById('pin') as unknown as { focusInside: () => void }).focusInside(),
  )
  const closed = await focused()
  expect(closed).toMatchObject({ role: 'pin-field', unseen: true, secret: true })
  // Keys go to what had the focus when asked: moved since, nothing is typed.
  const type = async (focus: { ref: unknown; secret: boolean }) =>
    ask('cdp_input', {
      tabId,
      doc: await doc(),
      input: { type: 'text', text: '1234', focus },
    })
  await page.locator('#plain').focus()
  const moved = await type({ ref: closed?.ref, secret: true })
  expect(moved.error).toContain('The focus moved')
  await expect(page.locator('#plain')).toHaveValue('')
  const there = await focused()
  expect((await type({ ref: there?.ref, secret: false })).ok).toBe(true)
  await expect(page.locator('#plain')).toHaveValue('1234')
})

test('DevTools: what one site printed and asked for is not read on the next', async () => {
  await start()
  // A second site of the same server, by its other name.
  const other = site.origin.replace('127.0.0.1', 'localhost')
  await ext.context.route(`${other}/**`, (route) => route.continue())
  const { page, tabId, ask, doc } = await direct('form')
  const read = async () => {
    const at = { tabId, doc: await doc() }
    const printed = await ask('cdp_console', at)
    const requests = await ask('cdp_network', at)
    expect([printed.error, requests.error]).toEqual([undefined, undefined])
    return JSON.stringify([printed.result?.messages, requests.result?.requests])
  }
  await read()
  await page.evaluate(async () => {
    console.log('only-of-the-first-site')
    await fetch('/asked-by-the-first-site')
  })
  await expect.poll(read).toContain('only-of-the-first-site')
  expect(await read()).toContain('asked-by-the-first-site')
  await page.goto(`${other}/page/form`)
  await page.evaluate(() => console.log('of-the-second-site'))
  await expect.poll(read).toContain('of-the-second-site')
  const second = await read()
  expect(second).not.toContain('only-of-the-first-site')
  expect(second).not.toContain('asked-by-the-first-site')
  // The load that took the tab there is listed: it is the new site's own.
  expect(second).toContain(`${other}/page/form`)
})

// The panel shows one chat while another answers: what a tool may do is its own chat's mode.
test('a Read-only answer acts on no page after "Auto" is picked in another chat', async () => {
  await start()
  const { page, tabId } = await openFixture('form')
  await setSiteRule(ext, SITE, 'allow')
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const steps = callsInTurn(
    [
      { name: 'page_snapshot', args: () => ({ tabId }) },
      {
        name: 'page_click',
        args: (r) => ({ tabId, ref: refIn(r[0].response, 'button "Add to cart"') }),
      },
    ],
    () => 'I could not add it.',
  )
  // Held after the page was read: the click is made once the other chat has its mode.
  const calls = await scripted(ext, (c) =>
    c.stage === 'executor' && c.functionResponses.length === 1
      ? { ...steps(c), waitFor: held }
      : steps(c),
  )
  const panel = await openPanel(ext)
  const mode = async (name: RegExp) => {
    await panel.locator('.awr-mode').first().click()
    await panel.getByRole('menuitemradio', { name }).click()
  }
  await mode(/^Read only/)
  await expect(panel.locator('.awr-mode--read-only').first()).toBeVisible()
  await send(panel, 'Order it')
  await expect
    .poll(() => calls.filter((c) => c.stage === 'executor' && c.functionResponses.length).length)
    .toBe(1)
  // A narrow panel keeps New chat in the chats' panel.
  const newChat = panel.getByRole('button', { name: 'New chat' }).locator('visible=true')
  if ((await newChat.count()) === 0) await panel.getByRole('button', { name: 'Show chats' }).click()
  await newChat.first().click()
  await mode(/^Auto Never ask/)
  await expect(panel.locator('.awr-mode--autopilot').first()).toBeVisible()
  release()
  await expect.poll(() => toolResponse(calls, 'page_click')).toBeDefined()
  expect(JSON.stringify(toolResponse(calls, 'page_click'))).toContain('read-only mode')
  await expect(page.locator('#result')).toHaveText('Nothing yet')
})

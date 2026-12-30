import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'
import { workspacePaths } from './saved.ts'

/**
 * Settings → Tools: "Run JavaScript", "SQL tables", "Files", "Reading sites" and "Questions to
 * you", each ON by default. Off, the tool is in no request to the model (and the Files panel, its
 * button and the saving of attachments are gone with "Files"); on again, everything is back - and
 * the files were never deleted. `web_fetch` reads the listed sites, and another one only on a yes
 * (ask-site.spec.ts). "Approvals" is the chat's consent mode, seen both ways.
 * `TOOLS_RENDERS=<dir>` writes the Settings renders (1280 / 390 / 320 px, Standard and
 * Glass) and the chat with Files off.
 */

const script = (c: GeminiCall): GeminiReply => {
  if (c.stage === 'planner') return plan('Answer the question')
  if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
  if (c.stage === 'executor') return { text: 'Done.' }
  if (c.stage === 'synthesizer') return { text: 'Here you are.' }
  return { text: 'Hello.' }
}

const start = async (page: Page) => {
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  return gemini
}

const ask = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}

const answered = (page: Page) =>
  expect(page.locator('.awr-msg--assistant').last()).not.toHaveClass(/is-pending/, {
    timeout: 45_000,
  })

const send = async (page: Page, text: string) => {
  await ask(page, text)
  await answered(page)
}

/** Every tool name offered in the requests since `from`. */
const offered = (calls: GeminiCall[], from: number) =>
  new Set(calls.slice(from).flatMap((c) => c.tools))

const openTools = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Tools', exact: true }).click()
  await expect(page.getByTestId('tools-setting')).toBeVisible()
}

const SWITCH = {
  runJs: ['runjs-setting', 'Run JavaScript'],
  runSql: ['runsql-setting', 'SQL tables'],
  workspace: ['workspace-setting', 'Files'],
} as const
const toggleOf = (page: Page, feature: keyof typeof SWITCH) =>
  page.getByTestId(SWITCH[feature][0]).getByRole('switch', { name: SWITCH[feature][1] })

/** Turn one switch to `on` in Settings and come back to the chat. */
const setFeature = async (page: Page, feature: keyof typeof SWITCH, on: boolean) => {
  await openTools(page)
  const toggle = toggleOf(page, feature)
  if ((await toggle.isChecked()) !== on) await toggle.click()
  if (on) await expect(toggle).toBeChecked()
  else await expect(toggle).not.toBeChecked()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
}

const attach = (page: Page, name: string) =>
  page
    .locator('.awr-composer2 input[type="file"]')
    .setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(discPng()) })

const render = async (page: Page, name: string, fullPage = false) => {
  const dir = process.env.TOOLS_RENDERS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  if (fullPage) await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage })
}

test('on by default: run_js, run_sql, sql_tables and the file tools are offered, the Files button is there', async ({
  page,
}) => {
  const { calls } = await start(page)
  await expect(page.getByRole('button', { name: 'Show files' })).toBeVisible()
  await send(page, 'What is 2 + 2?')
  const tools = offered(calls, 0)
  for (const name of ['run_js', 'run_sql', 'sql_tables', 'fs_list', 'fs_read', 'fs_write'])
    expect([...tools], name).toContain(name)
  await openTools(page)
  for (const feature of ['runJs', 'runSql', 'workspace'] as const)
    await expect(toggleOf(page, feature)).toBeChecked()
})

test('"Run JavaScript" off: no run_js in any request; SQL and files stay; on again, back', async ({
  page,
}) => {
  const { calls } = await start(page)
  await setFeature(page, 'runJs', false)
  let from = calls.length
  await send(page, 'What is 2 + 2?')
  let tools = offered(calls, from)
  expect(tools.size).toBeGreaterThan(0)
  expect([...tools]).not.toContain('run_js')
  for (const name of ['run_sql', 'sql_tables', 'fs_read']) expect([...tools]).toContain(name)
  for (const c of calls.slice(from)) expect(c.system).not.toContain('run_js')

  // Kept across a reload.
  await page.reload()
  await openTools(page)
  await expect(toggleOf(page, 'runJs')).not.toBeChecked()
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  await setFeature(page, 'runJs', true)
  from = calls.length
  await send(page, 'And 3 + 3?')
  tools = offered(calls, from)
  expect([...tools]).toContain('run_js')
})

test('"SQL tables" off: no run_sql, sql_tables or sql_load_file; run_js and files stay', async ({
  page,
}) => {
  const { calls } = await start(page)
  await setFeature(page, 'runSql', false)
  const from = calls.length
  await send(page, 'Sum the numbers 1 to 10.')
  const tools = offered(calls, from)
  for (const name of ['run_sql', 'sql_tables', 'sql_load_file'])
    expect([...tools]).not.toContain(name)
  for (const name of ['run_js', 'fs_read']) expect([...tools]).toContain(name)
  for (const c of calls.slice(from)) expect(c.system).not.toMatch(/run_sql|sql_tables/)
})

test('"Files" off: no file tool, no Files panel or button, an attachment still sent but not kept - and nothing deleted', async ({
  page,
}) => {
  const { calls } = await start(page)
  // A file kept while Files is on.
  await attach(page, 'before.png')
  await send(page, 'Keep this picture.')
  await expect.poll(() => workspacePaths(page)).toContain('/attachments/before.png')

  await setFeature(page, 'workspace', false)
  await expect(page.getByRole('button', { name: 'Show files' })).toHaveCount(0)
  await expect(page.locator('.awr-chat__files')).toHaveCount(0)
  const kept = await workspacePaths(page)

  let from = calls.length
  await attach(page, 'after.png')
  await send(page, 'What is in this picture?')
  let tools = offered(calls, from)
  expect(tools.size).toBeGreaterThan(0)
  for (const name of tools) {
    expect(name.startsWith('fs_'), name).toBe(false)
    expect(
      ['sql_load_file', 'pdf_to_markdown', 'vectorize_image', 'search_files', 'transcribe_audio'],
      name,
    ).not.toContain(name)
  }
  for (const name of ['run_js', 'run_sql']) expect([...tools]).toContain(name)
  // The picture went with the message...
  expect(calls.slice(from).some((c) => c.images.includes('image/png'))).toBe(true)
  // ...and was not kept; nothing that was there is gone.
  expect(await workspacePaths(page)).toEqual(kept)
  await render(page, 'chat-files-off')
  await page.setViewportSize({ width: 390, height: 844 })
  await render(page, 'chat-files-off-390')
  await page.setViewportSize({ width: 1280, height: 860 })

  // Its help says that off deletes nothing.
  await openTools(page)
  await expect(page.getByTestId('workspace-setting')).toContainText(
    'Turning it off deletes nothing',
  )
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  // On again: the tools, the panel and the file kept before.
  await setFeature(page, 'workspace', true)
  await expect(page.getByRole('button', { name: 'Show files' })).toBeVisible()
  from = calls.length
  await send(page, 'Thanks.')
  tools = offered(calls, from)
  for (const name of ['fs_list', 'fs_read', 'fs_write']) expect([...tools]).toContain(name)
  expect(await workspacePaths(page)).toContain('/attachments/before.png')
})

/** The model reads two addresses, one on a listed host and one not, then answers. */
const reading = (c: GeminiCall): GeminiReply => {
  if (c.stage === 'executor' && c.tools.includes('web_fetch')) {
    const read = c.functionResponses.length
    if (read < 2)
      return {
        call: {
          name: 'web_fetch',
          args: { url: read ? 'https://other.example.com/x' : 'https://en.wikipedia.org/x' },
        },
      }
  }
  return script(c)
}

const openSettingsTab = async (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true }).click()

const back = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

/** "No" to the chat's question about a site off the list. */
const refuseSite = (page: Page, host: string) =>
  page
    .locator(`.awr-approval--site[data-site="${host}"]`)
    .getByRole('button', { name: 'No', exact: true })
    .click()

/** The system prompt of the executor's first call since `from`. */
const executorSystem = (calls: GeminiCall[], from: number) =>
  calls.slice(from).find((c) => c.stage === 'executor')!.system

test('"Reading sites": web_fetch reads a listed site, another only on a yes; the list by rows; "Any" is only chosen; off, no tool and no word of it', async ({
  page,
}) => {
  const asked: string[] = []
  for (const host of ['en.wikipedia.org', 'other.example.com'])
    await page.route(`https://${host}/**`, (route) => {
      asked.push(host)
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'text/plain',
        body: 'WIKI-PAGE-TEXT',
      })
    })
  const { calls } = await mockGemini(page, reading)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await ask(page, 'Read it.')
  await refuseSite(page, 'other.example.com')
  await answered(page)

  const executor = calls.filter((c) => c.stage === 'executor')
  expect(executor[0]!.tools).toContain('web_fetch')
  expect(executor[0]!.system).toContain(
    'read a page or an API answer with web_fetch (https, from these sites without asking: en.wikipedia.org, api.github.com)',
  )
  expect(executor[0]!.system).not.toContain('You cannot browse the web')
  const answers = executor.at(-1)!.functionResponses.map((r) => JSON.stringify(r.response))
  expect(answers[0]).toContain('WIKI-PAGE-TEXT')
  expect(answers[1]).not.toContain('WIKI-PAGE-TEXT')
  expect(asked).toEqual(['en.wikipedia.org'])

  await openTools(page)
  const card = page.getByTestId('webfetch-setting')
  const rows = card.getByRole('listitem')
  const field = card.getByRole('textbox', { name: 'Site address' })
  const add = async (text: string) => {
    await field.fill(text)
    await field.press('Enter')
  }
  const remove = (site: string) => card.getByRole('button', { name: `Remove ${site}` }).click()
  await expect(rows).toHaveText([/en\.wikipedia\.org/, /api\.github\.com/])
  // A key pasted into the field is said and not kept; so is what is no site, or is listed.
  await add('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789')
  await expect(card.getByRole('alert')).toHaveText('This looks like a password or a key.')
  await add('nonsense')
  await expect(card.getByRole('alert')).toContainText('Enter a site address')
  await add('API.github.com')
  await expect(card.getByRole('alert')).toContainText('already on the list')
  await expect(rows).toHaveCount(2)
  // A pasted address is cut to its host.
  await add('https://Example.org:443/some/page?x=1#top')
  await expect(card.getByRole('alert')).toHaveCount(0)
  await expect(field).toHaveValue('')
  await expect(rows).toHaveText([/en\.wikipedia\.org/, /api\.github\.com/, /example\.org/])
  // The last site is not removed: a list with none would mean any site.
  await remove('en.wikipedia.org')
  await remove('api.github.com')
  await remove('example.org')
  await expect(card.getByRole('alert')).toContainText('The last site stays on the list')
  await expect(rows).toHaveText([/example\.org/])
  await expect(card.getByRole('radio', { name: 'Only allowed' })).toBeChecked()
  await back(page)
  let from = calls.length
  await ask(page, 'Again.')
  // Neither is on the list now: each is asked about.
  await refuseSite(page, 'en.wikipedia.org')
  await refuseSite(page, 'other.example.com')
  await answered(page)
  expect(executorSystem(calls, from)).toContain('from these sites without asking: example.org')
  expect(asked).toEqual(['en.wikipedia.org'])

  // "Any": said with a warning, and the list comes back with "Only allowed" in the same visit.
  await openTools(page)
  await card.getByRole('radio', { name: 'Any' }).check()
  await expect(page.getByTestId('any-site-warning')).toBeVisible()
  await expect(rows).toHaveCount(0)
  await openSettingsTab(page, 'Memory')
  await openSettingsTab(page, 'Tools')
  await card.getByRole('radio', { name: 'Only allowed' }).check()
  await expect(rows).toHaveText([/example\.org/])
  await card.getByRole('radio', { name: 'Any' }).check()
  await back(page)
  from = calls.length
  await ask(page, 'Anywhere.')
  // With no list of sites each request is asked first.
  const consent = (host: string) => page.locator('.awr-approval').filter({ hasText: host })
  await consent('en.wikipedia.org').getByRole('button', { name: 'Allow once' }).click()
  await consent('other.example.com').getByRole('button', { name: 'Deny' }).click()
  await answered(page)
  expect(executorSystem(calls, from)).toContain('from any public site')
  expect(asked).toEqual(['en.wikipedia.org', 'en.wikipedia.org'])

  await openTools(page)
  await card.getByRole('switch', { name: 'Reading sites' }).click()
  await expect(card.getByRole('radio')).toHaveCount(0)
  await back(page)
  from = calls.length
  await send(page, 'Once more.')
  expect(offered(calls, from)).not.toContain('web_fetch')
  expect(executorSystem(calls, from)).toContain('You cannot browse the web')
  expect(executorSystem(calls, from)).not.toContain('web_fetch')
})

test('"Questions to you" off: no ask_user in any request, nor a word of it', async ({ page }) => {
  const { calls } = await start(page)
  await send(page, 'Hi.')
  expect([...offered(calls, 0)]).toContain('ask_user')
  await openTools(page)
  const toggle = page.getByTestId('askuser-setting').getByRole('switch')
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await back(page)
  const from = calls.length
  await send(page, 'Again.')
  expect(offered(calls, from).size).toBeGreaterThan(0)
  expect([...offered(calls, from)]).not.toContain('ask_user')
  for (const c of calls.slice(from)) expect(c.system).not.toContain('ask_user')
})

test('"Approvals" and the chat’s consent switch are one setting, seen both ways', async ({
  page,
}) => {
  await start(page)
  const chip = page.locator('.awr-mode')
  await expect(chip).toHaveClass(/awr-mode--ask-writes/)
  await openTools(page)
  const card = page.getByTestId('approvals-setting')
  const mode = (name: string) => card.getByRole('radio', { name, exact: true })
  await expect(mode('Ask')).toBeChecked()
  // From Settings to the chat...
  await mode('Auto').check()
  await back(page)
  await expect(chip).toHaveClass(/awr-mode--autopilot/)
  // ...and from the chat to Settings, and across a reload.
  await chip.click()
  await page.getByRole('menuitemradio', { name: /^Read only/ }).click()
  await expect(chip).toHaveClass(/awr-mode--read-only/)
  await openTools(page)
  await expect(mode('Read only')).toBeChecked()
  await page.reload()
  await openTools(page)
  await expect(mode('Read only')).toBeChecked()
})

test('Settings → Tools at 1280, 390 and 320 px: no sideways scroll, Standard and Glass', async ({
  page,
}) => {
  await start(page)
  await openTools(page)
  // One off, so a render shows both states.
  await toggleOf(page, 'workspace').click()
  await expect(toggleOf(page, 'workspace')).not.toBeChecked()
  for (const look of ['standard', 'glass'] as const) {
    if (look === 'glass') {
      await openSettingsTab(page, 'App and data')
      await page.locator('.look[data-look="glass"]').click()
      await openSettingsTab(page, 'Tools')
    }
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: width > 400 ? 860 : 800 })
      await page.getByTestId('tools-setting').scrollIntoViewIfNeeded()
      expect(await sidewaysScroll(page), `${look} ${width}`).toBe(0)
      for (const feature of ['runJs', 'runSql', 'workspace'] as const)
        await expect(toggleOf(page, feature)).toBeVisible()
      for (const id of ['webfetch-setting', 'askuser-setting', 'approvals-setting'])
        await expect(page.getByTestId(id)).toBeVisible()
      await render(page, `settings-tools-${look}-${width}`)
    }
  }
})

/**
 * An update of the extension, on an unpacked copy whose version goes up: what Chrome drops with
 * one and the panel has to put back.
 */
import { expect, test } from '@playwright/test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DIST, launchExtension, reloadExtension, startSite } from './extension.ts'
import {
  guardNetwork,
  lastAnswer,
  openPanel,
  openSettings,
  panelPage,
  scripted,
  send,
} from './panel.ts'

test('after an update the selection is shared again, from a tab that was already open', async () => {
  const site = await startSite()
  // Page access at install: Chrome's prompt is browser UI a headless test cannot press.
  const dir = mkdtempSync(join(tmpdir(), 'dd-agent-chrome-update-'))
  cpSync(DIST, dir, { recursive: true })
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  manifest.host_permissions = manifest.optional_host_permissions
  delete manifest.optional_host_permissions
  const write = () => writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  write()
  const ext = await launchExtension({ dir })
  try {
    const leaked: string[] = []
    await guardNetwork(ext, site, leaked)
    const calls = await scripted(ext, () => ({ text: 'Noted.' }))
    const page = await ext.context.newPage()
    await page.goto(site.url('page/form'))
    let panel = await openPanel(ext)
    await openSettings(panel, 'Browser')
    const selection = panel.getByRole('switch', { name: 'The text selected in it' })
    await selection.click()
    await expect(selection).toBeChecked()
    const registered = () =>
      ext.context
        .serviceWorkers()
        .at(-1)!
        .evaluate(async () =>
          (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id),
        )
    await expect.poll(registered).toEqual(['dd-agent-page-context'])

    // The update: the same folder, a later version.
    manifest.version = `${manifest.version}.1`
    write()
    await reloadExtension(ext, panel)
    panel = await panelPage(ext)
    await expect(panel.getByRole('textbox', { name: 'Message' })).toBeVisible()
    await expect.poll(registered).toEqual(['dd-agent-page-context'])
    // And the tab that was open before reports to the new panel.
    await page.bringToFront()
    await expect
      .poll(async () => {
        await page.evaluate(() => {
          const range = document.createRange()
          range.selectNodeContents(document.querySelector('h1')!)
          getSelection()!.removeAllRanges()
          getSelection()!.addRange(range)
        })
        await panel.waitForTimeout(600)
        const before = calls.length
        await send(panel, 'What did I select?')
        await expect.poll(() => calls.length).toBeGreaterThan(before)
        await expect(lastAnswer(panel)).toHaveText('Noted.')
        return calls
          .slice(before)
          .map((c) => c.user)
          .join('\n')
      })
      .toContain('Order a pizza')
    expect(leaked).toEqual([])
  } finally {
    await ext.close()
    await site.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

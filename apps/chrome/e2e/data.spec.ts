import { expect, test } from '@playwright/test'
import { launchExtension, startSite, type Extension, type Site } from './extension.ts'
import { guardNetwork, openPanel, openSettings, scripted } from './panel.ts'

/** The panel's data: what happens to the page when all of it is deleted. */

let ext: Extension
let site: Site
let leaked: string[]

test.beforeEach(async () => {
  site = await startSite()
  ext = await launchExtension()
  leaked = []
  await guardNetwork(ext, site, leaked)
  await scripted(ext, () => ({ text: 'Done.' }))
})

test.afterEach(async () => {
  await ext?.close()
  await site?.close()
  expect(leaked).toEqual([])
})

test('"Delete everything" leaves the panel on the app, empty', async () => {
  const panel = await openPanel(ext)
  await openSettings(panel, 'App and data')
  await panel.getByRole('button', { name: 'Delete everything on this device' }).click()
  await panel
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything' })
    .click()
  await expect(
    panel.getByRole('heading', { name: 'Your assistant, in this browser' }),
  ).toBeVisible()
  expect(panel.url()).toBe(ext.url('app/index.html'))
})

// The Files panel's rows in the built app: the tree shows a file's name under its folder, and each
// row knows the file's whole path.
import type { Locator, Page } from '@playwright/test'

/** The file rows listed now (not one on its way out). */
export const fileRows = (page: Page | Locator): Locator =>
  page.locator('.awr-filelist__item[data-path]:not([data-awr-ghost])')

/** Their paths, in the order they are listed. */
export const filePaths = (page: Page | Locator): Promise<string[]> =>
  fileRows(page).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-path')!))

/** The row of one file. */
export const fileRow = (page: Page | Locator, path: string): Locator =>
  page.locator(`.awr-filelist__item[data-path="${path}"]:not([data-awr-ghost])`)

/**
 * What the panel lists, read the same from ANY release of the panel (the storage move's tests
 * compare a released build with this one): each row's path, from its tooltip, and its size.
 */
export const listedFiles = async (page: Page): Promise<string[]> =>
  (
    await page.locator('.awr-filelist__item:not([data-awr-ghost])').evaluateAll((rows) =>
      rows.map((row) => {
        const open = row.querySelector('.awr-filelist__open')
        const path = open?.getAttribute('title')?.replace(/^[^/]*/, '')
        return `${path} ${row.querySelector('.awr-filelist__size')?.textContent}`
      }),
    )
  ).sort()

/** The open button of one file, in any release. */
export const fileButton = (page: Page, path: string): Locator =>
  page.locator(`.awr-filelist__open[title$=" ${path}"]`)

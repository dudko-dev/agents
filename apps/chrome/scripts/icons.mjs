import { chromium } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Renders the extension's icons (16, 32, 48, 128 px PNG) from the site's brand mark
 * (`apps/site/public/favicon.svg`) on a rounded light tile. Run by hand after the mark changes
 * (`pnpm --filter chrome icons`) and commit `public/icons/`: the build only copies them.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const svg = readFileSync(join(root, '../site/public/favicon.svg'), 'utf8')
const outDir = join(root, 'public/icons')
mkdirSync(outDir, { recursive: true })

const PREINSTALLED = '/opt/pw-browsers/chromium'
const browser = await chromium.launch(
  existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {},
)
const page = await browser.newPage({ deviceScaleFactor: 1 })
for (const size of [16, 32, 48, 128]) {
  const pad = Math.round(size * 0.06)
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<html><body style="margin:0;background:transparent">
      <div style="width:${size}px;height:${size}px;box-sizing:border-box;padding:${pad}px;
        border-radius:${Math.round(size * 0.22)}px;background:#ffffff">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div>
    </body></html>`,
  )
  writeFileSync(join(outDir, `icon-${size}.png`), await page.screenshot({ omitBackground: true }))
}
await browser.close()
console.log('icons written to public/icons')

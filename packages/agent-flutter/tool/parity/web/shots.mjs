// Screenshots of every state of states.json in the built harness (PARITY_WEB_DIST), into
// PARITY_OUT as web-<state>-<width>-<theme>[-<preset>].png. Phone widths run as phones (touch,
// a coarse pointer), 1280 as a desktop.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../../../..')
const require = createRequire(path.join(repo, 'packages/agent-web-react/package.json'))
// The React package's Playwright, or the machine's own when its browser is another build.
const launch = async () => {
  try {
    return await require('@playwright/test').chromium.launch()
  } catch {
    return await createRequire(import.meta.url)('playwright').chromium.launch()
  }
}
const dist = process.env.PARITY_WEB_DIST ?? path.join(here, 'dist')
const out = process.env.PARITY_OUT ?? path.join(here, 'out')
mkdirSync(out, { recursive: true })
const data = JSON.parse(readFileSync(path.join(here, '../states.json'), 'utf8'))

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const server = createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname
  const file = path.join(dist, p === '/' ? 'index.html' : p)
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}/`

export const SIZES = [
  { width: 1280, height: 800, scale: 1, phone: false },
  { width: 390, height: 844, scale: 2, phone: true },
  { width: 320, height: 640, scale: 2, phone: true },
]
const only = process.env.PARITY_ONLY?.split(',')
const browser = await launch()
for (const size of SIZES) {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
      isMobile: size.phone,
      hasTouch: size.phone,
      colorScheme: theme,
    })
    for (const [name, spec] of Object.entries(data.states)) {
      if (only && !only.includes(name)) continue
      for (const preset of [undefined, ...(name === 'conversation' ? [process.env.PARITY_PRESET ?? 'graphite'] : [])]) {
        if (preset && theme === 'light') continue
        const page = await context.newPage()
        const q = new URLSearchParams({ state: name, theme, ...(preset ? { preset } : {}) })
        await page.goto(`${base}?${q}`)
        await page.waitForFunction(() => window.parityReady === true)
        await page.waitForSelector('.awr-chat')
        if (spec.attachments) {
          await page.setInputFiles(
            'input[type=file]',
            spec.attachments.map((a) => ({
              name: a.name,
              mimeType: a.mediaType,
              buffer: Buffer.from(a.text),
            })),
          )
          await page.waitForSelector('.awr-file')
        }
        await page.waitForTimeout(250)
        const overflow = await page.evaluate(() => {
          const el = document.scrollingElement
          return el.scrollWidth - el.clientWidth
        })
        if (overflow > 0) console.log(`sideways scroll: ${name} ${size.width} ${theme}: ${overflow}`)
        // PARITY_RECTS=<css selector>: the boxes of what it matches, to measure a part by.
        if (process.env.PARITY_RECTS && theme === 'light' && !preset) {
          const rects = await page.evaluate((selector) => {
            return [...document.querySelectorAll(selector)].map((el) => {
              const r = el.getBoundingClientRect()
              const c = getComputedStyle(el)
              const box = [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10)
              return `${el.tagName.toLowerCase()}.${el.className} ${box.join(' ')} ${c.fontSize}/${c.lineHeight} ${c.fontWeight}`
            })
          }, process.env.PARITY_RECTS)
          console.log(`${name} ${size.width}\n  ${rects.join('\n  ')}`)
        }
        const file = `web-${name}-${size.width}-${theme}${preset ? `-${preset}` : ''}.png`
        await page.screenshot({ path: path.join(out, file) })
        await page.close()
      }
    }
    await context.close()
  }
}
await browser.close()
server.close()

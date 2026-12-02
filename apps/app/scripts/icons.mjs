// Renders the PWA's PNG icons from `public/favicon.svg` - the one source of the mark - so they
// never drift from it again (the PNGs before this script were an older raster with the mark
// cut off: the ">" flat on its right, the brackets' corners clipped).
//
//   node apps/app/scripts/icons.mjs
//
// Chromium through Playwright (the app's dev dependency). Every icon is the mark on the theme's
// background, centred on its own box (not the SVG's 64 x 64 frame, which leaves it right of
// centre), with room around it:
// - `any` and the Apple touch icon: the mark at MARK_ANY of the side - iOS and Android round the
//   corners of the square, nothing more;
// - `maskable`: at MARK_MASKABLE, so the whole mark sits inside the safe zone (a circle of 80 %
//   of the side, which every launcher's mask keeps).
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BACKGROUND = '#04070e' // THEME_COLOR in src/pwa/manifest.ts
// The mark's box in the SVG's units, stroke and round joins included (measured below too).
const MARK_ANY = 0.6
const MARK_MASKABLE = 0.52

const ICONS = [
  { file: 'icon-192.png', size: 192, mark: MARK_ANY },
  { file: 'icon-512.png', size: 512, mark: MARK_ANY },
  { file: 'apple-touch-icon.png', size: 180, mark: MARK_ANY },
  { file: 'icon-maskable-192.png', size: 192, mark: MARK_MASKABLE },
  { file: 'icon-maskable-512.png', size: 512, mark: MARK_MASKABLE },
]

const svg = await readFile(join(root, 'public/favicon.svg'), 'utf8')
const browser = await chromium.launch(
  process.env.ICONS_CHANNEL ? { channel: process.env.ICONS_CHANNEL } : {},
)
try {
  const page = await browser.newPage()
  // The mark's real box, as the browser draws it (stroke included).
  await page.setContent(`<body style="margin:0">${svg.replace('<svg ', '<svg id="m" ')}</body>`)
  const box = await page.evaluate(() => {
    const m = document.getElementById('m')
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const el of m.querySelectorAll('path, circle')) {
      const b = el.getBBox()
      const pad = el.getAttribute('stroke') === 'none' ? 0 : 5.5 / 2
      x0 = Math.min(x0, b.x - pad)
      y0 = Math.min(y0, b.y - pad)
      x1 = Math.max(x1, b.x + b.width + pad)
      y1 = Math.max(y1, b.y + b.height + pad)
    }
    return { x0, y0, x1, y1 }
  })
  const cx = (box.x0 + box.x1) / 2
  const cy = (box.y0 + box.y1) / 2
  const side = Math.max(box.x1 - box.x0, box.y1 - box.y0)
  for (const { file, size, mark } of ICONS) {
    const frame = side / mark
    const viewBox = `${cx - frame / 2} ${cy - frame / 2} ${frame} ${frame}`
    const drawn = svg.replace(
      /viewBox="[^"]*"/,
      `viewBox="${viewBox}" width="${size}" height="${size}"`,
    )
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(
      `<body style="margin:0;background:${BACKGROUND}"><div style="display:block;line-height:0">${drawn}</div></body>`,
    )
    await page.screenshot({ path: join(root, 'public/icons', file), omitBackground: false })
    console.log(`${file} ${size}px, the mark ${Math.round(mark * 100)} %`)
  }
} finally {
  await browser.close()
}

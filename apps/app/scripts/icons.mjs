// Renders the PWA's PNG icons from `public/favicon.svg` - the one source of the mark - so they
// never drift from it again (the PNGs before this script were an older raster with the mark
// cut off: the ">" flat on its right, the brackets' corners clipped).
//
//   node apps/app/scripts/icons.mjs
//
// Chromium through Playwright (the app's dev dependency). It writes the app's icons AND the site's
// (apps/site/public: the same mark, the same background), so the two never drift apart either.
// Every icon is the mark on the theme's background, centred on its INK box, then moved right by
// OPTICAL_SHIFT (not the SVG's 64 x 64 frame, which leaves it right of centre), with room around it:
// - `any` and the Apple touch icon: the mark at MARK_ANY of the side - iOS and Android round the
//   corners of the square, nothing more. Measured on the home screen: 0.72 (the first raster)
//   put the brackets' corners into iOS's rounded corners, 0.6 left a small mark in a big dark
//   square; 0.68 is between them - its farthest point at 0.86 of the half side, well inside iOS's
//   squircle (whose corner reaches ~1.2 on the diagonal), the mark 2/3 of the tile;
// - `maskable`: at MARK_MASKABLE, so the whole mark sits inside the safe zone (a circle of 80 %
//   of the side, which every launcher's mask keeps): 0.6 puts its farthest point at 0.76 of the
//   half side - inside the 0.8 circle with a little to spare (0.52 left it at 0.66, small again).
// Before shipping a change here, look at the result on iOS's rounded square and on Android's
// circle / squircle masks.
import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BACKGROUND = '#04070e' // THEME_COLOR in src/pwa/manifest.ts
// The mark's box in the SVG's units, stroke and round joins included (measured below too).
const MARK_ANY = 0.68
const MARK_MASKABLE = 0.6
// Optical centring, as a share of the side: the mark's ink box is centred exactly (the box below,
// measured as drawn - never the SVG's 64 x 64 viewBox, whose ink sits right of its centre), but
// its weight is not: the bracket and the dot are heavy, the chevron light, so the ink's centre of
// mass lies at ~42 % of the width and the mark read as shifted left on a home screen (reported on
// #279). Moved right by about half of that: the ink's margins 32 / 32 px of 180 became 39 / 25.
// The chevron's tip stays well inside every mask (the maskable icons' farthest point is still a
// bracket corner, now nearer the centre).
const OPTICAL_SHIFT = 0.04

const APP = join(root, 'public/icons')
const SITE = join(root, '../site/public')
const ICONS = [
  { file: join(APP, 'icon-192.png'), size: 192, mark: MARK_ANY },
  { file: join(APP, 'icon-512.png'), size: 512, mark: MARK_ANY },
  { file: join(APP, 'apple-touch-icon.png'), size: 180, mark: MARK_ANY },
  { file: join(APP, 'icon-maskable-192.png'), size: 192, mark: MARK_MASKABLE },
  { file: join(APP, 'icon-maskable-512.png'), size: 512, mark: MARK_MASKABLE },
  // The site (apps/site/public/manifest.webmanifest, the layout's apple-touch-icon).
  { file: join(SITE, 'apple-touch-icon.png'), size: 180, mark: MARK_ANY },
  { file: join(SITE, 'icons/icon-192.png'), size: 192, mark: MARK_ANY },
  { file: join(SITE, 'icons/icon-512.png'), size: 512, mark: MARK_ANY },
  { file: join(SITE, 'icons/icon-maskable-512.png'), size: 512, mark: MARK_MASKABLE },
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
    const viewBox = `${cx - frame / 2 - OPTICAL_SHIFT * frame} ${cy - frame / 2} ${frame} ${frame}`
    const drawn = svg.replace(
      /viewBox="[^"]*"/,
      `viewBox="${viewBox}" width="${size}" height="${size}"`,
    )
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(
      `<body style="margin:0;background:${BACKGROUND}"><div style="display:block;line-height:0">${drawn}</div></body>`,
    )
    await page.screenshot({ path: file, omitBackground: false })
    console.log(
      `${relative(join(root, '..'), file)} ${size}px, the mark ${Math.round(mark * 100)} %`,
    )
  }
} finally {
  await browser.close()
}

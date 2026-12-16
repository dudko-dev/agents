// The app's icons on every platform, drawn from ONE source: the mark of the site
// (apps/site/public/favicon.svg, the same strokes as AppMark / _MarkPainter in
// lib/app/controls.dart) in the site's blue on the site's background (its manifest's colour).
//
//   node tool/gen_icons.mjs           render every icon and write it into the platform folders
//   node tool/gen_icons.mjs --check   fail when an icon is missing, has the wrong size, or an
//                                     iOS icon carries an alpha channel (App Store Connect
//                                     refuses a 1024 icon with one)
//   node tool/gen_icons.mjs --sheet <dir>   also write icon-1024.png and contact-sheet.png there
//
// Chromium draws the SVG (Playwright, preinstalled: never a browser of its own); this script
// encodes the PNGs itself (RGB for the opaque ones, so no alpha) and the Windows ICO (PNG
// entries). The outputs are committed; run it again only when the mark or the colours change.
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const demo = resolve(here, '..')
const SITE_MARK = resolve(demo, '../site/public/favicon.svg')

export const BACKGROUND = '#04070e'
export const MARK = '#2f9fe0'

/** The mark's strokes, read from the site's favicon (the one source of the mark). */
function markBody() {
  const svg = readFileSync(SITE_MARK, 'utf8')
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  if (!inner.includes('<path')) throw new Error(`no mark in ${SITE_MARK}`)
  return `<g fill="none" stroke="${MARK}" stroke-width="5.5" stroke-linejoin="round">${inner.replaceAll('#2f9fe0', MARK)}</g>`
}

/**
 * One icon as SVG in a 64 x 64 box.
 * shape: 'square' (full bleed, opaque), 'rounded' (a rounded square on transparency),
 * 'mac' (Apple's 824 / 1024 rounded rect on transparency), 'none' (the mark alone).
 * scale: the mark's size against the box (1 = as the site's icon draws it).
 */
function svgFor({ shape, scale, fit, shift = 0 }) {
  let transform = `translate(32 32) scale(${scale}) translate(-32 -32)`
  if (fit) {
    // As the web app draws its icons (apps/app/scripts/icons.mjs): the mark's INK box centred,
    // its longer side `fit` of the tile, then moved right by `shift` of the tile (optical centring).
    if (!INK) throw new Error('the ink box is measured before rendering')
    const k = (64 * fit) / INK.side
    transform = `translate(${32 + 64 * shift} 32) scale(${k}) translate(${-INK.cx} ${-INK.cy})`
  }
  const mark = `<g transform="${transform}">${markBody()}</g>`
  let plate = ''
  if (shape === 'square') plate = `<rect width="64" height="64" fill="${BACKGROUND}"/>`
  if (shape === 'rounded') plate = `<rect width="64" height="64" rx="12" fill="${BACKGROUND}"/>`
  if (shape === 'mac') {
    const inset = (100 / 1024) * 64
    const side = (824 / 1024) * 64
    const r = (185.4 / 1024) * 64
    plate = `<rect x="${inset}" y="${inset}" width="${side}" height="${side}" rx="${r}" fill="${BACKGROUND}"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${plate}${mark}</svg>`
}

// The web app's Apple touch icon: the ink box at 0.68 of the side, moved 0.04 right
// (MARK_ANY and OPTICAL_SHIFT in apps/app/scripts/icons.mjs) - so the installed web app and the
// native app look the same on a home screen (the owner's call).
const WEB_FIT = 0.68
const WEB_SHIFT = 0.04
// Apple's macOS plate is 824 of 1024: the same proportions inside it.
const MAC_PLATE = 824 / 1024
// The part of Android's 108 dp adaptive foreground a launcher shows.
const ADAPTIVE_SHOWN = 72 / 108

const STYLES = {
  ios: { shape: 'square', fit: WEB_FIT, shift: WEB_SHIFT, opaque: true },
  mac: { shape: 'mac', fit: WEB_FIT * MAC_PLATE, shift: WEB_SHIFT * MAC_PLATE },
  legacy: { shape: 'rounded', fit: WEB_FIT, shift: WEB_SHIFT },
  // Android's adaptive foreground is 108 dp of which the launcher shows the middle 72: the web
  // icon's proportions in those 72 (the farthest point at 0.86 of the half side, inside the
  // 66 dp safe zone).
  foreground: { shape: 'none', fit: WEB_FIT * ADAPTIVE_SHOWN, shift: WEB_SHIFT * ADAPTIVE_SHOWN },
  web: { shape: 'square', fit: WEB_FIT, shift: WEB_SHIFT, opaque: true },
  // The web app's maskable icons (MARK_MASKABLE in apps/app/scripts/icons.mjs).
  maskable: { shape: 'square', fit: 0.6, shift: WEB_SHIFT, opaque: true },
  favicon: { shape: 'none', scale: 1.2 },
}

const iosSizes = JSON.parse(
  readFileSync(join(demo, 'ios/Runner/Assets.xcassets/AppIcon.appiconset/Contents.json'), 'utf8'),
).images.map((i) => ({
  file: `ios/Runner/Assets.xcassets/AppIcon.appiconset/${i.filename}`,
  px: Math.round(parseFloat(i.size) * parseInt(i.scale)),
}))

const density = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

/** Every PNG: its path, pixel size and style. */
export const PNGS = [
  ...[...new Map(iosSizes.map((s) => [s.file, s])).values()].map((s) => ({ ...s, style: 'ios' })),
  ...[16, 32, 64, 128, 256, 512, 1024].map((px) => ({
    file: `macos/Runner/Assets.xcassets/AppIcon.appiconset/app_icon_${px}.png`,
    px,
    style: 'mac',
  })),
  ...Object.entries(density).flatMap(([d, k]) => [
    { file: `android/app/src/main/res/mipmap-${d}/ic_launcher.png`, px: 48 * k, style: 'legacy' },
    {
      file: `android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`,
      px: 108 * k,
      style: 'foreground',
    },
  ]),
  { file: 'web/icons/Icon-192.png', px: 192, style: 'web' },
  { file: 'web/icons/Icon-512.png', px: 512, style: 'web' },
  { file: 'web/icons/Icon-maskable-192.png', px: 192, style: 'maskable' },
  { file: 'web/icons/Icon-maskable-512.png', px: 512, style: 'maskable' },
  { file: 'web/favicon.png', px: 32, style: 'favicon' },
  { file: 'linux/runner/resources/app_icon.png', px: 256, style: 'legacy' },
]
export const ICO = { file: 'windows/runner/resources/app_icon.ico', sizes: [16, 24, 32, 48, 64, 128, 256] }

// ---- PNG -------------------------------------------------------------------------------------

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td) >>> 0)
  return Buffer.concat([len, td, crc])
}

/** RGBA pixels → PNG; `opaque` drops the alpha channel (colour type 2). */
function encodePng(rgba, px, opaque) {
  const channels = opaque ? 3 : 4
  const raw = Buffer.alloc((px * channels + 1) * px)
  for (let y = 0; y < px; y++) {
    const row = y * (px * channels + 1)
    raw[row] = 0
    for (let x = 0; x < px; x++) {
      const s = (y * px + x) * 4
      const d = row + 1 + x * channels
      raw[d] = rgba[s]
      raw[d + 1] = rgba[s + 1]
      raw[d + 2] = rgba[s + 2]
      if (!opaque) raw[d + 3] = rgba[s + 3]
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(px, 0)
  ihdr.writeUInt32BE(px, 4)
  ihdr[8] = 8
  ihdr[9] = opaque ? 2 : 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Width, height and colour type of a PNG (for --check). */
export function pngInfo(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG')
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), colorType: buf[25] }
}

function encodeIco(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(pngs.length, 4)
  let offset = head.length
  pngs.forEach(({ px, data }, i) => {
    const e = 6 + 16 * i
    head[e] = px >= 256 ? 0 : px
    head[e + 1] = px >= 256 ? 0 : px
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(data.length, e + 8)
    head.writeUInt32LE(offset, e + 12)
    offset += data.length
  })
  return Buffer.concat([head, ...pngs.map((p) => p.data)])
}

/** The mark's ink box in its 64 x 64 units (stroke included), as the browser draws it. */
let INK = null

async function measureInk(page) {
  const box = await page.evaluate((svg) => {
    const host = document.createElement('div')
    host.innerHTML = svg
    document.body.append(host)
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const el of host.querySelectorAll('path, circle')) {
      const b = el.getBBox()
      const pad = el.getAttribute('stroke') === 'none' ? 0 : 5.5 / 2
      x0 = Math.min(x0, b.x - pad)
      y0 = Math.min(y0, b.y - pad)
      x1 = Math.max(x1, b.x + b.width + pad)
      y1 = Math.max(y1, b.y + b.height + pad)
    }
    host.remove()
    return { x0, y0, x1, y1 }
  }, readFileSync(SITE_MARK, 'utf8'))
  INK = {
    cx: (box.x0 + box.x1) / 2,
    cy: (box.y0 + box.y1) / 2,
    side: Math.max(box.x1 - box.x0, box.y1 - box.y0),
  }
}

// ---- render ----------------------------------------------------------------------------------

async function render(page, style, px) {
  const svg = svgFor(STYLES[style])
  const rgba = await page.evaluate(
    async ({ svg, px }) => {
      const img = new Image()
      img.src = 'data:image/svg+xml;base64,' + btoa(svg)
      await img.decode()
      const c = document.createElement('canvas')
      c.width = c.height = px
      const g = c.getContext('2d')
      g.imageSmoothingQuality = 'high'
      g.drawImage(img, 0, 0, px, px)
      return Array.from(g.getImageData(0, 0, px, px).data)
    },
    { svg, px },
  )
  return Buffer.from(rgba)
}

function check() {
  const problems = []
  for (const { file, px, style } of PNGS) {
    const path = join(demo, file)
    if (!existsSync(path)) {
      problems.push(`${file}: missing`)
      continue
    }
    const info = pngInfo(readFileSync(path))
    if (info.w !== px || info.h !== px) problems.push(`${file}: ${info.w}x${info.h}, want ${px}`)
    if (STYLES[style].opaque && info.colorType !== 2) problems.push(`${file}: has alpha`)
  }
  if (!existsSync(join(demo, ICO.file))) problems.push(`${ICO.file}: missing`)
  if (problems.length) {
    console.error(problems.join('\n') + '\nRun: node tool/gen_icons.mjs')
    process.exit(1)
  }
  console.log(`${PNGS.length} icons and the ICO are in place`)
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--check')) return check()
  const sheetAt = args.includes('--sheet') ? resolve(args[args.indexOf('--sheet') + 1]) : null

  const require = createRequire(import.meta.url)
  const { chromium } = require('playwright')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent('<!doctype html><body></body>')
    await measureInk(page)
    for (const { file, px, style } of PNGS) {
      const rgba = await render(page, style, px)
      const path = join(demo, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, encodePng(rgba, px, !!STYLES[style].opaque))
    }
    const entries = []
    for (const px of ICO.sizes) {
      entries.push({ px, data: encodePng(await render(page, 'legacy', px), px, false) })
    }
    writeFileSync(join(demo, ICO.file), encodeIco(entries))
    console.log(`wrote ${PNGS.length} PNGs and ${ICO.file}`)

    if (sheetAt) {
      mkdirSync(sheetAt, { recursive: true })
      writeFileSync(
        join(sheetAt, 'icon-1024.png'),
        readFileSync(join(demo, 'ios/Runner/Assets.xcassets/AppIcon.appiconset/Icon-App-1024x1024@1x.png')),
      )
      const pick = [
        ['iOS 1024 (no alpha)', 'ios/Runner/Assets.xcassets/AppIcon.appiconset/Icon-App-1024x1024@1x.png'],
        ['iOS 60@3x', 'ios/Runner/Assets.xcassets/AppIcon.appiconset/Icon-App-60x60@3x.png'],
        ['macOS 1024', 'macos/Runner/Assets.xcassets/AppIcon.appiconset/app_icon_1024.png'],
        ['macOS 32', 'macos/Runner/Assets.xcassets/AppIcon.appiconset/app_icon_32.png'],
        ['Android legacy xxxhdpi', 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png'],
        ['Android adaptive fg', 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png'],
        ['Web 512', 'web/icons/Icon-512.png'],
        ['Web maskable 512', 'web/icons/Icon-maskable-512.png'],
        ['favicon 32', 'web/favicon.png'],
        ['Linux 256', 'linux/runner/resources/app_icon.png'],
      ]
      const fg = (f) =>
        'data:image/png;base64,' + readFileSync(join(demo, f)).toString('base64')
      const fgFile = 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png'
      const cells = pick
        .map(
          ([label, f]) =>
            `<figure><div class="tile"><img src="${fg(f)}"></div><figcaption>${label}</figcaption></figure>`,
        )
        .join('')
      const adaptive = ['50%', '22%', '0']
        .map(
          (r) =>
            `<figure><div class="tile"><div style="width:160px;height:160px;border-radius:${r};overflow:hidden;background:${BACKGROUND};position:relative"><img src="${fg(fgFile)}" style="position:absolute;left:50%;top:50%;width:235px;height:235px;max-width:none;max-height:none;transform:translate(-50%,-50%)"></div></div><figcaption>Android adaptive, mask ${r}</figcaption></figure>`,
        )
        .join('')
      await page.setViewportSize({ width: 1200, height: 900 })
      await page.setContent(`<!doctype html><style>
        body{margin:0;padding:24px;background:#e9edf2;font:13px system-ui;display:grid;grid-template-columns:repeat(5,1fr);gap:16px}
        figure{margin:0;text-align:center}
        .tile{height:180px;display:grid;place-items:center;background:repeating-conic-gradient(#fff 0 25%,#d6dbe2 0 50%) 0 0/16px 16px;border-radius:8px}
        img{max-width:160px;max-height:160px;image-rendering:auto}
      </style>${cells}${adaptive}`)
      await page.screenshot({ path: join(sheetAt, 'contact-sheet.png'), fullPage: true })
      console.log(`sheet in ${sheetAt}`)
    }
  } finally {
    await browser.close()
  }
}

await main()

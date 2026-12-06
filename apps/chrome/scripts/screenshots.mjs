// The README's screenshots (`docs/screenshots/*.png`): runs `e2e/screenshots.spec.ts` (the
// unpacked `dist/` in Chromium at twice the pixels, a sample shop page on loopback, Gemini
// scripted, a dummy key - nothing leaves the machine), then puts the page and the side panel side
// by side as Chrome shows them and quantizes every PNG (sharp's palette PNG: libimagequant).
// Build first (`pnpm nx build chrome`). Run again, it gives the same pictures.
//
//   node scripts/screenshots.mjs [--out docs/screenshots]
//
// The pictures belong to the docs, not to the extension: `pack.mjs` zips `dist/` only.
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const i = process.argv.indexOf('--out')
const OUT = path.resolve(root, i >= 0 ? process.argv[i + 1] : 'docs/screenshots')
const raw = await mkdtemp(path.join(os.tmpdir(), 'dd-chrome-shots-'))

const run = spawnSync(
  process.execPath,
  [
    path.join(root, 'node_modules', '@playwright', 'test', 'cli.js'),
    'test',
    'e2e/screenshots.spec.ts',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env, CHROME_SCREENSHOTS: raw } },
)
if (run.status !== 0) process.exit(run.status ?? 1)

/** Quantized to a palette: flat UI colours survive, the file shrinks several times. */
const quantize = (input) =>
  sharp(input)
    .png({ palette: true, quality: 90, effort: 10, compressionLevel: 9, dither: 0.6 })
    .toBuffer()

await mkdir(OUT, { recursive: true })
const written = []
const save = async (name, png) => {
  const out = await quantize(png)
  await writeFile(path.join(OUT, name), out)
  const { width, height } = await sharp(out).metadata()
  written.push(`${name} ${width}x${height} ${(out.length / 1024).toFixed(0)} KB`)
}

// The page and the panel side by side, a 2 px line between them (one CSS pixel at 2x).
const page = await readFile(path.join(raw, 'page.png'))
const panel = await readFile(path.join(raw, 'panel-answer.png'))
const [p, s] = await Promise.all([sharp(page).metadata(), sharp(panel).metadata()])
const gap = 2
const side = await sharp({
  create: {
    width: p.width + gap + s.width,
    height: Math.max(p.height, s.height),
    channels: 3,
    background: '#c7c7c7',
  },
})
  .composite([
    { input: page, left: 0, top: 0 },
    { input: panel, left: p.width + gap, top: 0 },
  ])
  .png()
  .toBuffer()
await save('chrome-side-panel.png', side)
for (const name of ['chrome-consent.png', 'chrome-settings.png'])
  await save(name, await readFile(path.join(raw, name)))
await rm(raw, { recursive: true, force: true })

console.log(`wrote ${written.length} screenshots to ${path.relative(process.cwd(), OUT) || '.'}:`)
for (const w of written) console.log(`  ${w}`)

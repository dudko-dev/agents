import { chromium } from '@playwright/test'
import fs from 'node:fs'
const out = process.argv[2]; const prompt = process.argv[3] ?? 'a red fox sitting in a snowy forest, photo'
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--enable-unsafe-webgpu','--enable-features=Vulkan','--use-angle=swiftshader','--use-webgpu-adapter=swiftshader','--js-flags=--max-old-space-size=8192'] })
const p = await b.newPage()
p.on('console', (m) => console.log(m.text().slice(0, 300)))
p.on('pageerror', (e) => console.log('pageerror', e.message))
await p.goto('http://localhost:8765/index.html')
const r = await p.evaluate(async ([prompt, opts]) => { const m = await import('/tts.js'); try { return await m.run(prompt, opts) } catch (e) { return { error: String(e?.stack ?? e) } } }, [prompt, JSON.parse(process.argv[4] ?? '{}')])
if (r.wav) { fs.writeFileSync(out, Buffer.from(r.wav, 'base64')); delete r.wav }
console.log(JSON.stringify(r))
await b.close()

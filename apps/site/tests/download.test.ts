// The desktop downloads' page (/download/) in the BUILT site, and its script: it takes from
// /api/version only the files the publisher writes (.github/scripts/desktop-publish.mjs), works
// without the list (before the first release, without JavaScript), and is linked from the landing
// page, the footer and the app's help. Its states in a browser: e2e/download.spec.ts.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { artifactName } from '../../../.github/scripts/desktop-publish.mjs'
import { formatSize, loadRelease, PLATFORMS, readRelease } from '../src/scripts/download.ts'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const page = (path: string) => {
  const file = join(dist, path, 'index.html')
  if (!existsSync(file)) {
    throw new Error(`${file} is not built: run \`pnpm nx build site\` first`)
  }
  return readFileSync(file, 'utf8')
}

const artifact = (platform: string) => {
  const name = artifactName('1.2.3', platform)
  return { name, url: `/builds/1.2.3/${name}`, sha256: 'a'.repeat(64), bytes: 54_708_146 }
}
const manifest = {
  version: '1.2.3',
  released: '2026-12-28T10:00:00.000Z',
  artifacts: PLATFORMS.map(artifact),
}

test('the manifest the publisher writes is read: every platform, the day, the sizes', () => {
  const release = readRelease(manifest)!
  assert.equal(release.version, '1.2.3')
  assert.equal(release.day, '2026-12-28')
  assert.deepEqual(Object.keys(release.files), ['macos', 'windows', 'linux'])
  assert.equal(release.files.linux!.url, '/builds/1.2.3/ai-agent-1.2.3-linux.tar.gz')
  assert.equal(formatSize(54_708_146), '55 MB')
  assert.equal(formatSize(4_500_000), '4.5 MB')
})

test('guard: the page links only to the publisher’s names under /builds/', () => {
  const linux = artifact('linux')
  for (const wrong of [
    { ...linux, url: 'https://elsewhere.example/ai-agent-1.2.3-linux.tar.gz' },
    { ...linux, url: 'javascript:alert(1)' },
    { ...linux, url: '/builds/1.2.2/ai-agent-1.2.3-linux.tar.gz' },
    { ...linux, name: 'setup.exe' },
    { ...linux, sha256: '<img src=x>' },
    { ...linux, bytes: -1 },
  ])
    assert.equal(readRelease({ ...manifest, artifacts: [wrong] }), null, JSON.stringify(wrong))
  for (const bad of [null, {}, { ...manifest, version: '<b>' }, { ...manifest, artifacts: {} }])
    assert.equal(readRelease(bad), null, JSON.stringify(bad))
  assert.deepEqual(Object.keys(readRelease({ ...manifest, artifacts: [null, linux] })!.files), [
    'linux',
  ])
})

test('nothing published (404) and no usable answer are two states, never an exception', async () => {
  const answering = (status: number, body: string) =>
    (async () => new Response(body, { status })) as typeof fetch
  assert.deepEqual(await loadRelease(answering(404, '{"error":"no release published yet"}')), {
    state: 'empty',
  })
  assert.deepEqual(await loadRelease(answering(404, '<!doctype html>')), { state: 'empty' })
  for (const [status, body] of [
    [503, '{"error":"downloads are not configured"}'],
    [200, '<!doctype html>'],
    [200, '{}'],
  ] as const)
    assert.deepEqual(await loadRelease(answering(status, body)), { state: 'error' })
  const offline = (async () => {
    throw new TypeError('fetch failed')
  }) as typeof fetch
  assert.deepEqual(await loadRelease(offline), { state: 'error' })
})

test('the page without its script: three platforms, their notes, no file offered', () => {
  const html = page('download')
  for (const platform of PLATFORMS) {
    assert.match(html, new RegExp(`data-platform="${platform}"`))
  }
  assert.equal(html.match(/<a[^>]*data-link[^>]*hidden[^>]*>/g)?.length, 3)
  assert.doesNotMatch(html, /href="\/builds\//)
  assert.match(html, /<noscript>[\s\S]*The list of downloads needs JavaScript\./)
  for (const text of ['Run anyway', 'Applications', 'glibc 2.38', 'sha256sum', 'Get-FileHash'])
    assert.ok(html.includes(text), text)
})

test('the page’s requirements are the builds’ own', () => {
  const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')
  assert.match(read('.github/workflows/publish-desktop.yml'), /GLIBC_2\.38\b/)
  assert.match(
    read('apps/app-flutter/macos/Runner.xcodeproj/project.pbxproj'),
    /MACOSX_DEPLOYMENT_TARGET = 14\.0;/,
  )
  assert.match(read('apps/app-flutter/linux/packaging/dev.dudko.agent.desktop'), /Exec=ai_agent/)
})

test('the landing page, every footer and the app’s help link the downloads', () => {
  for (const path of ['', 'help', 'privacy']) {
    assert.match(page(path), /href="\/download\/"/, `/${path} does not link /download/`)
  }
  assert.match(page(''), /class="app-cta__actions"[\s\S]{0,400}href="\/download\/"/)
  assert.match(page('help'), /class="help__lead"[\s\S]{0,600}href="\/download\/"/)
})

// The files' FIXTURES for Flutter, generated from agent-web-ui (never typed by hand):
// test/generated/files_cases.json - the sandboxed frame's security core (`html-preview.ts`: the
// policy, the sandbox tokens, escaping, the policy first, the shell, linked files, the source
// tokenizer, the frame's height), the names an answer gives files (`named-files.ts`: the path
// rules, the scan, the listing check, the caps) and the file kinds (`file-kinds.ts`) run on fixed
// and seeded random inputs - each case the function's name, its arguments and what the TypeScript
// answered. `test/files_logic_test.dart` runs the Dart port (lib/src/files/) on the same arguments
// and compares, and runs `--check`.
//
//   node tool/gen_files_fixtures.mjs           # write them (needs agent-web-ui built: dist/)
//   node tool/gen_files_fixtures.mjs --check   # fail when they are stale
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = join(here, '..')
const dist = join(pkg, '..', 'agent-web-ui', 'dist')
const CHECK = process.argv.includes('--check')
const OUT = join(pkg, 'test', 'generated', 'files_cases.json')

if (!existsSync(join(dist, 'index.js'))) {
  console.error('agent-web-ui is not built: pnpm nx build @dudko.dev/agent-web-ui')
  process.exit(2)
}
const U = await import(pathToFileURL(join(dist, 'index.js')).href)

let seed = 0xf11e
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
const pick = (xs) => xs[int(0, xs.length - 1)]

const cases = []
const add = (fn, args, out) => cases.push({ fn, args, out: out === undefined ? null : out })

// ── html-preview.ts ──────────────────────────────────────────────────────────
for (const scripts of [false, true]) {
  add('sandboxedCsp', [scripts], U.sandboxedCsp(scripts))
  add('sandboxTokens', [scripts], U.sandboxTokens(scripts))
}
const docs = [
  '<p>hi</p>',
  '<!DOCTYPE html><html><head><title>T</title></head><body><script>alert(1)</script></body></html>',
  '﻿  <!doctype html  public "x">\n<meta http-equiv="Content-Security-Policy" content="default-src *"><p>x</p>',
  '<base href="https://evil.test/"><a href="x">x</a>',
  '"quoted" & <tags> \'single\'',
  '',
  '<!doctype html',
  '<script>location="https://evil.test"</script><meta http-equiv="refresh" content="0;url=https://evil.test">',
  '<iframe srcdoc="&lt;script&gt;x&lt;/script&gt;"></iframe>',
]
for (const d of docs) {
  add('escapeAttribute', [d], U.escapeAttribute(d))
  for (const scripts of [false, true]) {
    add('withCspFirst', [d, scripts], U.withCspFirst(d, scripts))
    add('buildSandboxedDocument', [d, scripts], U.buildSandboxedDocument(d, { scripts }))
  }
  add('withPolicyFirst', [d, "default-src 'none'; img-src https://a.test \"x\""], U.withPolicyFirst(d, "default-src 'none'; img-src https://a.test \"x\""))
}
add('cspMetaTag', ['a "b" <c>'], U.cspMetaTag('a "b" <c>'))
for (const h of [
  '<link rel="stylesheet" href="style.css"><script src=\'./app.js\'></script><img src=img/a.png>',
  '<a href="#top">t</a><img src="data:image/png;base64,x"><script src="https://cdn.test/x.js"></script><a href="//h/x">',
  '<img src="a.png"><img src="a.png"><img SRC = "b.png"><img src=c.png><img src="d.png"><img src="e.png">',
  '<a href=" spaced.html ">x</a><a href="">e</a><a href="mailto:x@y">m</a>',
])
  for (const max of [4, 2]) add('linkedFilesOf', [h, max], U.linkedFilesOf(h, max))

const htmlBits = ['<', '>', '<p', '</p>', '<!--', '-->', ' ', '=', '"', "'", 'class', 'x', '<script>', '</script>', '<style>', '<br/>', '\n', '<!doctype html>', 'a=b', '<?xml', '<1', '&amp;']
const tokenOut = (s) => U.tokenizeHtml(s).map((t) => ({ kind: t.kind, text: t.text }))
for (const s of [
  '<!doctype html><html lang="en"><head><style>p>a{color:red}</style></head><body class=main data-x=\'1\'><!-- note --><p>Hi <b>there</b> 1 < 2</p><script>if (a<b) x="</p>"</script><br/></body></html>',
  '<a href="x',
  '<!-- unclosed',
  '<p unterminated',
  '<textarea><b>not markup</b></textarea><title>T<i></title>',
  'plain text only',
  '',
])
  add('tokenizeHtml', [s], tokenOut(s))
for (let i = 0; i < 40; i++) {
  const s = Array.from({ length: int(1, 18) }, () => pick(htmlBits)).join('')
  add('tokenizeHtml', [s], tokenOut(s))
}
for (const h of [-5, 0, 119.4, 119.5, 120, 300, 799.5, 800, 801, 1e9, NaN, Infinity, -Infinity])
  add('clampFrameHeight', [Number.isFinite(h) ? h : String(h)], U.clampFrameHeight(h))

// ── named-files.ts ───────────────────────────────────────────────────────────
for (const raw of [
  '/a/b.png',
  'a/b.png',
  '//host/a.png',
  '/',
  '/a/../etc/passwd',
  '/../a',
  '/a/./b',
  '/a//b',
  '/a/b/',
  '/a\\b',
  '/a\nb',
  '/a\u0000b',
  '/a\u007fb',
  '/a /b',
  '/a/ b',
  '/notes/My notes.md',
  `/${'x'.repeat(510)}`,
  `/${'x'.repeat(511)}`,
  `/${'x'.repeat(512)}`,
  '/été.png',
])
  add('workspacePathOf', [raw], U.workspacePathOf(raw) ?? null)

const texts = [
  'Found `/attachments/IMG_1756_1_.png` and ``/media/a`b.jpg``.',
  '`` /notes/a.md ``',
  '`/notes/My notes.md`',
  'See [the photo](/attachments/photo.jpg) and ![made](/media/image-1.jpg "the picture").\nAlso [notes](</notes/my notes.md>) and [report](/reports/q%203.csv).',
  '[b](/b.png) then `/a.png`, `/b.png` again and [a](/a.png)',
  'see /notes.md or https://x.test/a.png',
  '[x](https://x.test/a.png) [y](//host/a.png) [z](a.png)',
  ['Run this:', '```sh', 'cat `/etc/passwd`', '[x](/in-fence.md)', '```', '~~~', '`/tilde.md`', '~~~', 'and `/after.md`'].join('\n'),
  '```\n`/a.md`',
  '`[a](/a.md)`',
  '`/a/../b.md` [x](/a/./b.md) `/a//b.md`',
  '[a](/a/%2e%2e/b.png) [b](/a/%2E%2E/b.png) [c](/a/.%2e/b.png) [d](/%2F%2Fhost/a.png) [e](%2F%2Fhost/a.png)',
  '[f](/%2Fetc/passwd) [g](/a%5Cb.png) [h](/a%5C..%5Cb.png) [i](/a%00b.png) [j](/a%0Ab.png) [k](/a/b%2F)',
  '[l](javascript:alert(1)) [m](javascript:%2F%2F%0Aalert(1)) [n](data:text/html,%3Cscript%3E) ![p](/%2e%2e/p.png) [q](</a/%2e%2e/b.png>)',
  '[r](/reports/q%203.csv) [s](/a/%C3%A9t%C3%A9.png) [t](/bad%E0%A4%A.png) [u](/%ZZ.png)',
  '[a](/x.md \'title\') [b](/y.md (title)) [c]( /z.md ) [d](/w.md "unclosed)',
  '```js\ncode\n````\nstill code `/in.md`\n```\n`/out.md`',
  '```` x ` y\n`/a.md`',
  '  ~~~\n`/in.md`\n  ~~~  \n`/b.md`',
  'a `` `/x.md` `` b ``` /y.md ``` `',
  '',
  'no slash at all',
  `${'y'.repeat(100_000)} \`/late.md\``,
  `\`/first.md\` ${'z'.repeat(100_000)}`,
  `/${'['.repeat(2000)}`,
  `/${'[a]('.repeat(2000)}`,
  Array.from({ length: 250 }, (_, i) => `\`/f${i}.md\``).join(' '),
]
for (const t of texts) add('pathsNamedIn', [t], U.pathsNamedIn(t))
const pathBits = ['`', '``', '/a.md', '/b/c.png', '[x](', ')', '<', '>', ' ', '\n', '```', '~~~', '%2e', '%20', '..', '/', 'x', '"t"', '![', ']']
for (let i = 0; i < 60; i++) {
  const t = Array.from({ length: int(1, 24) }, () => pick(pathBits)).join('')
  add('pathsNamedIn', [t], U.pathsNamedIn(t))
}
{
  const named = ['/a.png', '/missing.png', '/media/b.jpg', '/etc/passwd', '/a.png', '/c.md']
  const listing = ['/a.png', '/media/b.jpg', '/c.md']
  for (const [exclude, max] of [
    [[], 12],
    [['/media/b.jpg'], 12],
    [[], 1],
    [['/a.png'], 2],
  ])
    add('namedFilesOf', [named, listing, exclude, max], U.namedFilesOf(named, (p) => listing.includes(p), { exclude, max }))
  const many = Array.from({ length: 30 }, (_, i) => `/f${i}.md`)
  add('namedFilesOf', [many, many, [], null], U.namedFilesOf(many, () => true))
}

// ── file-kinds.ts ────────────────────────────────────────────────────────────
for (const [path, type] of [
  ['/a.png', 'image/png'],
  ['/a.svg', 'image/svg+xml'],
  ['/a.bin', 'IMAGE/JPEG; q=1'],
  ['/x.html', ''],
  ['/x.XHTML', 'application/octet-stream'],
  ['/x', 'application/xhtml+xml'],
  ['/r.md', ''],
  ['/r.markdown', 'text/plain'],
  ['/d.csv', ''],
  ['/d.tsv', 'text/tab-separated-values'],
  ['/d.json', 'text/plain'],
  ['/d', 'application/json'],
  ['/c.ts', 'text/typescript'],
  ['/c.PY', ''],
  ['/c.svg', 'text/plain'],
  ['/t.log', ''],
  ['/t', 'text/plain'],
  ['/t', 'application/yaml'],
  ['/z.zip', 'application/zip'],
  ['/p.pdf', 'application/pdf'],
  ['/w.webp', 'image/webp'],
])
  add('fileKindOf', [path, type], U.fileKindOf(path, type))
for (const p of ['/a/b/c.txt', '/', '', 'name', '/dir/', '//x//y'])
  add('fileNameOf', [p], U.fileNameOf(p))
for (const t of ['image/png', 'IMAGE/GIF;x', 'image/svg+xml', 'audio/mpeg', 'audio/webm', 'video/mp4', ''])
  add('mediaFamilyOf', [t], U.mediaFamilyOf(t) ?? null)

const json = `${JSON.stringify(cases, null, 1)}\n`
if (CHECK) {
  const now = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (now !== json) {
    console.error(`${OUT} is stale: node tool/gen_files_fixtures.mjs`)
    process.exit(1)
  }
  console.log(`files fixtures up to date (${cases.length} cases)`)
} else {
  writeFileSync(OUT, json)
  console.log(`wrote ${cases.length} cases to ${OUT}`)
}

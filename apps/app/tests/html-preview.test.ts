import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { buildSandboxedDocument, sandboxTokens, sandboxedCsp } from '@dudko.dev/agent-web-react'

const ROOT = new URL('..', import.meta.url).pathname
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name)
    return statSync(join(ROOT, path)).isDirectory()
      ? sources(path)
      : /\.(ts|tsx)$/.test(name)
        ? [path]
        : []
  })

/** The app's Content-Security-Policy as deployed: the `/app/*` rule of the site's `_headers`. */
const appCsp = (): Map<string, string[]> => {
  const lines = read('../site/public/_headers').split('\n')
  const at = lines.findIndex((l) => l.trim() === '/app/*')
  assert.ok(at >= 0, 'the /app/* rule')
  const header = lines
    .slice(at + 1)
    .find((l) => /^\s+Content-Security-Policy:/.test(l))!
    .replace(/^\s+Content-Security-Policy:/, '')
  return new Map(
    header
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .map(([name, ...values]) => [name, values]),
  )
}

describe('the HTML preview: what holds it, pinned', () => {
  test("the app's own policy: scripts only its own files, never inline or eval; a frame may load the apps' sandbox page only", () => {
    const csp = appCsp()
    assert.deepEqual(csp.get('default-src'), ["'none'"])
    assert.deepEqual(csp.get('script-src'), ["'self'", "'wasm-unsafe-eval'"])
    // A previewed page is a `srcdoc` frame: it needs no source here. The one source is the MCP
    // Apps sandbox page (another site, `mcp/app-sandbox.ts`); a previewed page that navigates (a
    // link, `location = …`) is refused by its shell's own `frame-src 'none'` (below) all the same.
    assert.deepEqual(csp.get('frame-src'), ['https://agent-demo-apps.dudko.workers.dev'])
    assert.deepEqual(csp.get('frame-ancestors'), ["'none'"])
    assert.deepEqual(csp.get('object-src'), ["'none'"])
    assert.deepEqual(csp.get('base-uri'), ["'none'"])
    assert.deepEqual(csp.get('form-action'), ["'none'"])
    for (const [name, values] of csp) {
      if (name === 'style-src') continue
      for (const loose of [
        "'unsafe-inline'",
        "'unsafe-eval'",
        "'unsafe-hashes'",
        '*',
        'http:',
        'https:',
      ])
        // connect-src alone is wide (`https:`, for the person's own MCP servers:
        // tests/mcp.test.ts pins it whole). A previewed page has no script to connect with, and
        // the frame's own policy says `connect-src 'none'` on top (below).
        if (!(name === 'connect-src' && loose === 'https:'))
          assert.equal(values.includes(loose), false, `${name} has ${loose}`)
    }
    assert.equal(csp.has('sandbox'), false)
  })
  test('the app never asks for scripts in a preview, makes no frame of its own, and has no way around the sandbox', () => {
    const files = sources('src')
    assert.ok(files.length > 50)
    for (const path of files) {
      const source = read(path)
      const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
      assert.equal(/scripts\s*[:=]\s*\{?\s*true/.test(code), false, `${path}: scripts on`)
      assert.equal(/<iframe|createElement\(\s*['"]i?frame/.test(code), false, `${path}: a frame`)
      assert.equal(
        /allow-same-origin|allow-scripts|allow-top-navigation|allow-popups/.test(code),
        false,
        path,
      )
      assert.equal(
        /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(code),
        false,
        `${path}: markup from a string`,
      )
      assert.equal(/srcDoc|srcdoc/.test(code), false, `${path}: a srcdoc of its own`)
    }
    assert.match(
      read('src/ui/html-preview.ts'),
      /HTML_PREVIEW: HtmlPreviewOptions = Object\.freeze\(\{ scripts: false \}\)/,
    )
    // One setting for the frame under an answer and in the Files panel: the chat passes it to
    // both, and the app's Files panel hands it on unchanged.
    assert.match(read('src/ui/ChatScreen.tsx'), /htmlPreview=\{HTML_PREVIEW\}/)
    assert.doesNotMatch(read('src/ui/WorkspacePanel.tsx'), /htmlPreview/)
    assert.match(read('src/ui/WorkspacePanel.tsx'), /<FilesPanel\s+\{\.\.\.props\}/)
  })
  test('what the React package frames a page in, as the app uses it (scripts off)', () => {
    assert.equal(
      sandboxTokens(false),
      '',
      'everything off: an opaque origin, no script, no popup, no top navigation',
    )
    const policy = sandboxedCsp(false)
    for (const part of [
      "default-src 'none'",
      "script-src 'none'",
      "connect-src 'none'",
      "frame-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ])
      assert.ok(policy.includes(part), part)
    const shell = buildSandboxedDocument('<p id="x">hi</p>"></iframe><script>1</script>')
    assert.equal(shell.match(/<iframe /g)?.length, 1, 'the page cannot write into the shell')
    assert.match(shell, /<iframe sandbox="" /)
    assert.ok(shell.indexOf('Content-Security-Policy') < shell.indexOf('<iframe'))
    // The shell's own `frame-src 'none'`: what stops a previewed page navigating its frame now
    // that the app's policy names the apps' sandbox page.
    const shellPolicy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(shell)?.[1]
    assert.ok(shellPolicy?.includes("frame-src 'none'"), shellPolicy)
  })
})

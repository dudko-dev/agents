// The privacy policy (/privacy/) in the BUILT site: the page the stores (Google Play, the App
// Store, the Chrome Web Store) link. It exists at its own canonical address, carries its head,
// holds the statements the stores and people read it for, names its effective date and its
// contact, and every page links it from its footer - the site's pages (Base.astro) and the docs
// (DocsFooter.astro). A statement taken out of the page, or a footer that loses the link, fails
// here.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
// The page's date and contact, as src/data/site.ts holds them (that module imports package.json
// files without import attributes, which Node refuses: read the constants from its source).
const data = readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8')
const constant = (name: string) => {
  const value = new RegExp(`export const ${name} = '([^']+)'`).exec(data)?.[1]
  assert.ok(value, `${name} is not in src/data/site.ts`)
  return value
}
const PRIVACY_UPDATED = constant('PRIVACY_UPDATED')
const SUPPORT_EMAIL = constant('SUPPORT_EMAIL')
const file = join(dist, 'privacy', 'index.html')
if (!existsSync(file)) {
  throw new Error(`the privacy page is not built (${file}): run \`pnpm nx build site\` first`)
}
const html = readFileSync(file, 'utf8')
const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? ''
const main = /<main\b[\s\S]*?<\/main>/.exec(html)?.[0] ?? ''
// The words a person reads: tags out, entities and whitespace folded.
const text = main
  .replace(/<[^>]+>/g, ' ')
  .replace(/&#39;|&#x27;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')

test('the page is at /privacy/: one h1, its own title, description, canonical and Open Graph', () => {
  assert.match(head, /<title>Privacy policy · dudko\.dev agents<\/title>/)
  assert.match(head, /<link rel="canonical" href="https:\/\/agent\.dudko\.dev\/privacy\/">/)
  assert.match(head, /<meta property="og:url" content="https:\/\/agent\.dudko\.dev\/privacy\/">/)
  assert.match(head, /<meta property="og:title" content="Privacy policy · dudko\.dev agents">/)
  const description = /<meta name="description" content="([^"]*)"/.exec(head)?.[1] ?? ''
  assert.ok(description.length >= 120 && description.length <= 160, description)
  assert.doesNotMatch(head, /noindex/)
  assert.equal([...html.matchAll(/<h1[\s>]/g)].length, 1)
  const sitemap = readFileSync(join(dist, 'sitemap.xml'), 'utf8')
  assert.ok(sitemap.includes('<loc>https://agent.dudko.dev/privacy/</loc>'), 'not in the sitemap')
})

test('it names what it covers: the mobile app by its name and id, the extensions, the web apps', () => {
  for (const words of [
    'AI Agent by dudko.dev for Android and iOS',
    'dev.dudko.agent',
    'for Chrome and for VS Code',
    'the web apps on this site',
  ])
    assert.ok(text.includes(words), words)
})

test('it holds the key statements', () => {
  for (const words of [
    'There is no server of ours behind the apps',
    'directly to the AI provider you picked',
    'under your own API key',
    'Your keys are stored on your device, encrypted',
    'iOS Keychain',
    'Android Keystore',
    'AES-GCM',
    'No accounts, no ads, no analytics and no tracking',
    'From the apps: nothing.',
    'the site sets no cookies of its own and loads no analytics',
    'Backups are files you keep',
    'Delete everything on this device',
    'in an SQLite database file and a folder of file contents',
    'stays in that folder for three more releases',
    'in IndexedDB for this site',
    'stays in your browser for three more releases',
    'Nothing of this goes to us',
    // A site's own key: stored as the other secrets are, sent to that site alone.
    'header values of MCP servers and of sites you add - encrypted',
    'If you add a key for a site, it is sent only to that site',
    'The assistant can change data there only if you allow it',
    // The extension, allowed on a site, reads it whether or not the site lets other pages.
    'or, in the Chrome extension, where you allowed the extension on that site',
    'header values of MCP servers and of sites you add), encrypted in the extension',
    'are sent only to the provider, server or site they belong to, over HTTPS',
    // What does reach a server of ours, said as it is.
    'support chat',
    'under our account and our key',
    'deleted 7 days after it ends',
    // The contact form: what it sends, through whom, and how long it is kept.
    'The contact form sends what you type in it',
    'to us by e-mail through Cloudflare',
    'Cloudflare Turnstile checks that you are a person',
    'Cloudflare processes your IP address',
    'We keep the e-mail only to answer you',
    'you can ask us to delete it',
    // Where data goes besides the provider.
    'MCP servers you add',
    'Web search',
    'web_fetch',
    'Hugging Face',
    'Dictation',
    // A conversation by voice: in which apps, what goes on after it, and that it ends when the
    // app is left.
    'A conversation by voice (the web app, the mobile app and the Chrome extension; it starts only when you start it',
    'tasks at once, which go on after the conversation while the app is open',
    'nothing listens in the background',
    // VS Code reads aloud; its voice modes open the microphone only when started.
    "the text of the answer you listen to goes to that provider's text-to-speech",
    "The extension's voice modes (turn by turn, and a conversation by voice) start only when you start one",
    'Each thing you say is sent, as one recording, to the speech-to-text of the provider you chose',
    'no recording is stored',
    'stays open until the mode ends or the chat is hidden',
    'which judges whether they were said to the assistant',
    // Store sections.
    'Microphone',
    'Files and photos',
    '18 and over',
    'Limited Use',
  ])
    assert.ok(text.includes(words), `missing: ${words}`)
})

test('it has every section a store reviewer looks for', () => {
  const headings = [...main.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/g)].map((m) =>
    m[1]!.replace(/<[^>]+>/g, '').trim(),
  )
  for (const h of [
    'Who we are',
    'What we collect',
    'What the app stores on your device',
    'Where your data goes',
    'Third-party providers',
    'Permissions',
    'Children',
    'Security',
    'Your choices and deletion',
    'Changes',
    'Contact',
  ])
    assert.ok(headings.includes(h), `no section "${h}" (${headings.join(' | ')})`)
})

test('the effective date and the contact address are on the page', () => {
  assert.match(text, /Effective date:/)
  assert.ok(html.includes(`<time datetime="${PRIVACY_UPDATED}"`), PRIVACY_UPDATED)
  assert.ok(html.includes(`href="mailto:${SUPPORT_EMAIL}"`), SUPPORT_EMAIL)
})

test('every provider named links its own privacy policy, over https', () => {
  const section = /id="providers"[\s\S]*?<\/ul>/.exec(main)?.[0] ?? ''
  const links = [...section.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]!)
  assert.ok(links.length >= 8, `${links.length} links`)
  for (const href of links) assert.match(href, /^https:\/\//)
  for (const host of ['policies.google.com', 'anthropic.com', 'openai.com'])
    assert.ok(
      links.some((l) => new URL(l).hostname.endsWith(host)),
      host,
    )
})

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

test('every page of the site and of the docs links the policy from its footer', () => {
  // The pages Astro builds (the site's and the docs'); the mounted apps are other builds.
  const mounted = ['app', 'demo', 'app-flutter', 'studio', 'docs-media', '_astro']
  const pages = walk(dist)
    .filter((f) => f.endsWith('.html'))
    .filter((f) => !mounted.includes(relative(dist, f).split(/[\\/]/)[0]!))
  assert.ok(pages.length > 20, `${pages.length} pages`)
  for (const page of pages) {
    const h = readFileSync(page, 'utf8')
    // The site's footer (Base.astro), or the docs' legal links under Starlight's footer.
    const footer =
      /<footer class="footer"[\s\S]*?<\/footer>/.exec(h)?.[0] ??
      /<nav class="docs-legal"[^>]*>[\s\S]*?<\/nav>/.exec(h)?.[0] ??
      ''
    assert.match(
      footer,
      /href="\/privacy\/"/,
      `${relative(dist, page)}: no privacy link in its footer`,
    )
  }
})

// The contact page (/contact/) in the BUILT site: the apps' support page (a store's "Support
// URL"). It offers exactly what the Worker's endpoint accepts (worker/contact: the products, the
// kinds, the limits), keeps the address visible for a page without JavaScript, hides the form
// until its script runs, carries the honeypot out of reach, names the Turnstile keys the script
// picks from, and every page links it from its footer.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CONTACT_HONEYPOT,
  CONTACT_KINDS,
  CONTACT_LIMITS,
  CONTACT_PATH,
  CONTACT_PRODUCTS,
} from 'worker/contact'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const data = readFileSync(new URL('../src/data/site.ts', import.meta.url), 'utf8')
const constant = (name: string) => {
  const value = new RegExp(`export const ${name} = '([^']+)'`).exec(data)?.[1]
  assert.ok(value, `${name} is not in src/data/site.ts`)
  return value
}
const file = join(dist, 'contact', 'index.html')
if (!existsSync(file)) {
  throw new Error(`the contact page is not built (${file}): run \`pnpm nx build site\` first`)
}
const html = readFileSync(file, 'utf8')
const main = /<main\b[\s\S]*?<\/main>/.exec(html)?.[0] ?? ''
const tagOf = (re: RegExp) => re.exec(main)?.[0] ?? ''
const optionsOf = (name: string) => {
  const select = new RegExp(`<select[^>]*name="${name}"[^>]*>([\\s\\S]*?)</select>`).exec(main)
  assert.ok(select, `no select ${name}`)
  return [...select[1]!.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]!)
}

test('the page: its head, one h1, in the sitemap', () => {
  assert.match(html, /<title>Contact · dudko\.dev agents<\/title>/)
  assert.match(html, /<link rel="canonical" href="https:\/\/agent\.dudko\.dev\/contact\/">/)
  assert.equal([...html.matchAll(/<h1[\s>]/g)].length, 1)
  const sitemap = readFileSync(join(dist, 'sitemap.xml'), 'utf8')
  assert.ok(sitemap.includes('<loc>https://agent.dudko.dev/contact/</loc>'))
  const llms = readFileSync(join(dist, 'llms.txt'), 'utf8')
  assert.ok(llms.includes('](https://agent.dudko.dev/contact/)'), 'llms.txt does not link it')
})

test('without JavaScript: the address, and no form to fill in', () => {
  const email = constant('SUPPORT_EMAIL')
  assert.ok(main.includes(`href="mailto:${email}"`), 'no mailto link')
  assert.ok(main.includes(`>${email}</a>`), 'the address is not shown')
  assert.match(tagOf(/<form\b[^>]*>/), /\shidden[\s>]/, 'the form is not hidden without its script')
  assert.match(main, /data-contact-fallback/)
  assert.ok(main.includes('https://github.com/dudko-dev/agents/issues'), 'no link to the issues')
})

test('the fields are what the endpoint accepts: products, kinds, limits', () => {
  assert.deepEqual(optionsOf('product'), ['', ...Object.keys(CONTACT_PRODUCTS)])
  assert.deepEqual(optionsOf('kind'), ['', ...Object.keys(CONTACT_KINDS)])
  assert.match(tagOf(/<select[^>]*name="product"[^>]*>/), /\srequired/)
  assert.doesNotMatch(tagOf(/<select[^>]*name="kind"[^>]*>/), /\srequired/)
  const email = tagOf(/<input[^>]*name="email"[^>]*>/)
  assert.match(email, /type="email"/)
  assert.match(email, /\srequired/)
  assert.match(email, new RegExp(`maxlength="${CONTACT_LIMITS.email}"`))
  const name = tagOf(/<input[^>]*name="name"[^>]*>/)
  assert.doesNotMatch(name, /\srequired/)
  assert.match(name, new RegExp(`maxlength="${CONTACT_LIMITS.name}"`))
  const message = tagOf(/<textarea[^>]*name="message"[^>]*>/)
  assert.match(message, /\srequired/)
  assert.match(message, new RegExp(`maxlength="${CONTACT_LIMITS.message}"`))
  assert.match(main, /data-contact-counter/)
  // Each control has its label.
  for (const id of [
    'contact-product',
    'contact-kind',
    'contact-name',
    'contact-email',
    'contact-message',
  ])
    assert.ok(main.includes(`<label for="${id}"`), `no label for ${id}`)
  // The live region the outcome is said in.
  assert.match(tagOf(/<p[^>]*data-contact-status[^>]*>/), /aria-live="polite"/)
  assert.match(main, new RegExp(`data-endpoint="${CONTACT_PATH}"`))
})

test('the honeypot: out of the tab order and of the accessibility tree', () => {
  const trap = /<div class="contact__trap[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(main)
  assert.ok(trap, 'no honeypot')
  assert.match(trap[0], /aria-hidden="true"/)
  const input = /<input[^>]*>/.exec(trap[1]!)![0]
  assert.match(input, new RegExp(`name="${CONTACT_HONEYPOT}"`))
  assert.match(input, /tabindex="-1"/)
  assert.match(input, /autocomplete="off"/)
})

test('the Turnstile keys: the site key on the site, the documented test key elsewhere', () => {
  const root = tagOf(/<div[^>]*\sdata-contact(?=[\s>])[^>]*>/)
  assert.match(root, /data-host="agent\.dudko\.dev"/)
  // One widget for the site: the form uses the support chat's site key (its own action).
  assert.match(data, /export const CONTACT_TURNSTILE_SITE_KEY = TURNSTILE_SITE_KEY\n/)
  assert.match(root, new RegExp(`data-sitekey="${constant('TURNSTILE_SITE_KEY')}"`))
  assert.match(root, /data-testkey="1x00000000000000000000AA"/)
  // Turnstile's script is not in the page's HTML: the page's script adds it.
  assert.doesNotMatch(html, /<script[^>]*challenges\.cloudflare\.com/)
})

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

test('every page of the site and of the docs links /contact/ from its footer', () => {
  const pages = walk(dist).filter((f) => {
    const rel = relative(dist, f)
    // The mounted builds (the app, the demos, the Studio) draw their own pages.
    return (
      f.endsWith('.html') &&
      !/^(app|demo|app-flutter|studio)\//.test(rel.split('\\').join('/')) &&
      rel !== '404.html'
    )
  })
  assert.ok(pages.length > 20, `${pages.length} pages`)
  for (const page of pages) {
    const footer = readFileSync(page, 'utf8')
    assert.ok(/<(footer|nav)\b[\s\S]*href="\/contact\/"/.test(footer), relative(dist, page))
  }
})

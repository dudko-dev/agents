import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, test, type Page } from './test.ts'

// Every table of the docs on a phone, over the BUILT site: a wide table scrolls inside its own box
// and never pushes the page sideways, its box stays in the content column, its first cell is fully
// visible before any scroll, each column is wide enough to read (no column one letter wide, no word
// cut in two, no inline code split mid-word). docs.css is where the look comes from - one rule for
// every table, never a page's own fix. The pages are found in the build: every docs page with a
// <table>. Owner's report: a table inside a list item (Starlight's `li { overflow-wrap: anywhere }`
// was inherited by its cells) rendered one character per line on an iPhone.

const DIST = new URL('../dist/', import.meta.url).pathname
const RENDERS = process.env.DOCS_TABLES_RENDERS

/** Every docs page of the build, with whether it has a table. */
const docsPages = (): { path: string; table: boolean }[] => {
  const out: { path: string; table: boolean }[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name === 'index.html')
        out.push({
          path: '/' + relative(DIST, dir).split(sep).join('/') + '/',
          table: readFileSync(path, 'utf8').includes('<table'),
        })
    }
  }
  walk(join(DIST, 'docs'))
  return out.sort((a, b) => a.path.localeCompare(b.path))
}
const ALL_PAGES = docsPages()
const PAGES = ALL_PAGES.filter((p) => p.table).map((p) => p.path)

/** The owner's tables, by the words of the list item they stand in. */
const OWNER_TABLES = [
  { page: '/docs/browser/security/', words: 'decides what is sent where', name: 'registration' },
  { page: '/docs/browser/security/', words: 'What each collector can leak', name: 'collectors' },
]

/** The narrowest a column may be (px) - wider tables scroll instead. */
const MIN_COLUMN = 64

type Problem = string

/** Every rule above, measured in the page; one line per broken rule. */
const tableProblems = (page: Page) =>
  page.evaluate((MIN_COLUMN): Problem[] => {
    const problems: Problem[] = []
    const doc = document.documentElement
    if (doc.scrollWidth > window.innerWidth + 1)
      problems.push(`the page scrolls sideways: ${doc.scrollWidth} > ${window.innerWidth}`)
    const column = document.querySelector('.sl-markdown-content')!.getBoundingClientRect()
    /** The lines a cell's text takes: its text's boxes grouped by where they sit vertically (a
     * code chip's padding moves its box a little, not to another line). */
    const linesOf = (node: Node) => {
      const centres: number[] = []
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const r of range.getClientRects())
          if (r.width > 0) centres.push((r.top + r.bottom) / 2)
      }
      centres.sort((a, b) => a - b)
      let lines = 0
      let last = -Infinity
      for (const y of centres) {
        if (y - last > 8) lines++
        last = y
      }
      return lines
    }
    document
      .querySelectorAll<HTMLTableElement>('.sl-markdown-content table')
      .forEach((table, i) => {
        const head = (table.rows[0]?.textContent ?? '').replace(/\s+/g, ' ').trim()
        const label = `table ${i + 1} ("${head.slice(0, 40)}")`
        table.scrollLeft = 0
        const box = table.getBoundingClientRect()
        if (box.left < column.left - 1 || box.right > column.right + 1)
          problems.push(
            `${label}: its box ${Math.round(box.left)}..${Math.round(box.right)} leaves the column ${Math.round(column.left)}..${Math.round(column.right)}`,
          )
        const first = table.rows[0]?.cells[0]?.getBoundingClientRect()
        if (first && (first.left < box.left - 1 || first.left < -1))
          problems.push(`${label}: its first cell is cut on the left (${Math.round(first.left)})`)
        for (const row of table.rows)
          for (const cell of row.cells) {
            const r = cell.getBoundingClientRect()
            if (cell.colSpan === 1 && r.width < MIN_COLUMN - 0.5)
              problems.push(`${label}: a column ${Math.round(r.width)} px wide`)
            const text = (cell.textContent ?? '').replace(/\s+/g, ' ').trim()
            const lines = linesOf(cell)
            if (lines >= 3 && text.length / lines < 6)
              problems.push(
                `${label}: "${text.slice(0, 30)}" runs ${lines} lines for ${text.length} characters`,
              )
            // No word cut in two: a run of letters and digits (up to 30) stays on one line - a line
            // may end at a space, a hyphen, a slash or a dot, never inside "authorization".
            const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              const value = n.nodeValue ?? ''
              for (const m of value.matchAll(/[\p{L}\p{N}_]+/gu)) {
                if (m[0].length > 30) continue
                const range = document.createRange()
                range.setStart(n, m.index!)
                range.setEnd(n, m.index! + m[0].length)
                const tops = new Set([...range.getClientRects()].map((q) => Math.round(q.top / 4)))
                if (tops.size > 1) problems.push(`${label}: the word "${m[0]}" is cut across lines`)
              }
            }
          }
      })
    return problems
  }, MIN_COLUMN)

// The phones the report is about, a tablet and a desktop: the same rules at each.
for (const width of [320, 390, 768, 1280])
  test.describe(`${width} px`, () => {
    // A phone width is a phone: touch, overlay scrollbars.
    if (width < 768) test.use({ isMobile: true, hasTouch: true })
    test(`every docs table at ${width} px: scrolls in its own box, first cell visible, readable columns`, async ({
      page,
    }) => {
      test.setTimeout(PAGES.length * 15_000)
      expect(PAGES.length, 'docs pages with a table').toBeGreaterThan(10)
      expect(PAGES).toContain('/docs/browser/security/')
      await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
      await page.setViewportSize({ width, height: 800 })
      const all: string[] = []
      for (const path of PAGES) {
        await page.goto(path)
        await expect(page.locator('.sl-markdown-content table').first()).toBeAttached()
        for (const problem of await tableProblems(page)) all.push(`${path}: ${problem}`)
      }
      expect(all, all.slice(0, 40).join('\n')).toEqual([])
    })
  })

// The other wide things on a docs page - code blocks, long inline code, pictures, the "On this
// page" bar - never push a phone's page sideways either: every docs page, tables or not.
for (const width of [320, 390])
  test.describe(`${width} px, every docs page`, () => {
    test.use({ isMobile: true, hasTouch: true })
    test(`no docs page scrolls sideways at ${width} px`, async ({ page }) => {
      test.setTimeout(ALL_PAGES.length * 10_000)
      await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
      await page.setViewportSize({ width, height: 800 })
      const wide: string[] = []
      for (const { path } of ALL_PAGES) {
        await page.goto(path)
        await expect(page.locator('.sl-markdown-content')).toBeAttached()
        const { scroll, inner } = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
        }))
        if (scroll > inner + 1) wide.push(`${path}: ${scroll} > ${inner}`)
      }
      expect(wide).toEqual([])
    })
  })

test.describe('the tables of the report at 390 px', () => {
  test.use({ isMobile: true, hasTouch: true })
  for (const { page: path, words, name } of OWNER_TABLES)
    test(`${name}: every column readable, the first cell visible`, async ({ page }) => {
      await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(path)
      const item = page.locator('.sl-markdown-content li').filter({ hasText: words })
      const table = item.locator('table').first()
      await expect(table).toBeVisible()
      await table.scrollIntoViewIfNeeded()
      if (RENDERS) {
        mkdirSync(RENDERS, { recursive: true })
        await item.first().screenshot({ path: join(RENDERS, `${name}-390.png`) })
      }
      const { widths, scrolls, firstLeft, boxLeft } = await table.evaluate(
        (t: HTMLTableElement) => ({
          widths: [...t.rows[0]!.cells].map((c) => c.getBoundingClientRect().width),
          scrolls: t.scrollWidth > t.clientWidth,
          firstLeft: t.rows[0]!.cells[0]!.getBoundingClientRect().left,
          boxLeft: t.getBoundingClientRect().left,
        }),
      )
      for (const w of widths) expect(w).toBeGreaterThanOrEqual(MIN_COLUMN - 0.5)
      expect(firstLeft).toBeGreaterThanOrEqual(boxLeft - 1)
      // It is wider than a phone: it scrolls in its own box, and says so with a drawn scrollbar.
      expect(scrolls).toBe(true)
      expect(await table.evaluate((t) => getComputedStyle(t).overflowX)).toBe('auto')
      expect(await tableProblems(page)).toEqual([])
    })
})

import { Fragment, memo, useRef, type ReactNode } from 'react'
import { parseMarkdown, type Block, type Inline } from './parse.ts'
import { emptyStream, parseStreaming } from './stream.ts'

/**
 * An answer's Markdown as React elements - never as HTML, so nothing a model writes becomes
 * markup. `AgentChat`'s `renderContent` for the assistant's messages.
 */

const inlines = (runs: Inline[], key: string): ReactNode[] =>
  runs.map((r, i) => {
    const k = `${key}.${i}`
    switch (r.t) {
      case 'text':
        return <Fragment key={k}>{r.v}</Fragment>
      case 'br':
        return <br key={k} />
      case 'code':
        return <code key={k}>{r.v}</code>
      case 'strong':
        return <strong key={k}>{inlines(r.c, k)}</strong>
      case 'em':
        return <em key={k}>{inlines(r.c, k)}</em>
      case 'del':
        return <del key={k}>{inlines(r.c, k)}</del>
      case 'link':
        return (
          <a key={k} href={r.href} target="_blank" rel="noreferrer noopener">
            {inlines(r.c, k)}
          </a>
        )
    }
  })

/**
 * A table cell with a sentence in it wraps, in a column of its own width; every other cell is one
 * line, and a table wider than the screen scrolls in its box. So a table's rows keep their
 * height when another row arrives (columns that share the width re-wrap each other's cells).
 */
const LONG_CELL = 48
const length = (runs: Inline[]): number =>
  runs.reduce(
    (n, r) => n + (r.t === 'text' || r.t === 'code' ? r.v.length : r.t === 'br' ? 1 : length(r.c)),
    0,
  )
const longCell = (runs: Inline[]): boolean => length(runs) > LONG_CELL

const block = (b: Block, key: string): ReactNode => {
  switch (b.t) {
    case 'p':
      return <p key={key}>{inlines(b.c, key)}</p>
    case 'h': {
      const H = `h${Math.min(6, b.level + 2)}` as 'h3' | 'h4' | 'h5' | 'h6'
      return <H key={key}>{inlines(b.c, key)}</H>
    }
    case 'code':
      return (
        <pre key={key} data-lang={b.lang || undefined}>
          <code>{b.v}</code>
        </pre>
      )
    case 'quote':
      return <blockquote key={key}>{b.c.map((c, i) => block(c, `${key}.${i}`))}</blockquote>
    case 'hr':
      return <hr key={key} />
    case 'list': {
      const items = b.items.map((it, i) => (
        <li key={i}>
          {inlines(it.c, `${key}.${i}`)}
          {it.sub ? block(it.sub, `${key}.${i}.s`) : null}
        </li>
      ))
      return b.ordered ? (
        <ol key={key} start={b.start === 1 ? undefined : b.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      )
    }
    case 'table':
      return (
        <div key={key} className="md-table" role="region" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {b.head.map((c, i) => (
                  <th key={i} style={b.align[i] ? { textAlign: b.align[i] } : undefined}>
                    {inlines(c, `${key}.h${i}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((c, i) => (
                    <td
                      key={i}
                      className={longCell(c) ? 'md-cell--long' : undefined}
                      style={b.align[i] ? { textAlign: b.align[i] } : undefined}
                    >
                      {inlines(c, `${key}.${r}.${i}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

/**
 * Parsed answers by their text: a saved chat opened again, or a re-render, does not parse again.
 * Bounded (the oldest go first); the parse itself is linear (`parse.ts`).
 */
const parsed = new Map<string, Block[]>()
const PARSED_MAX = 64
export const parseCached = (text: string): Block[] => {
  const hit = parsed.get(text)
  if (hit) return hit
  const blocks = parseMarkdown(text)
  parsed.set(text, blocks)
  if (parsed.size > PARSED_MAX) parsed.delete(parsed.keys().next().value!)
  return blocks
}

/** One block: a finished block of a growing answer is the same object, and is not drawn again. */
const BlockView = memo(({ b, k }: { b: Block; k: string }) => block(b, k))

/**
 * `streaming`: the answer is still being written - drawn by the rules of `stream.ts`, so that
 * what is on the screen does not change its kind or height as the rest arrives; only its last
 * block is parsed again, and nothing goes to the cache of parses (each piece would be an entry).
 * One component for both, so the finished answer takes over the same elements.
 */
export const Markdown = memo(
  ({ text, streaming = false }: { text: string; streaming?: boolean }) => {
    // Kept across renders on purpose: the parse of the text so far is what the next one builds on.
    const parse = useRef(emptyStream())
    if (streaming) parse.current = parseStreaming(parse.current, text)
    else if (parse.current.done) parse.current = emptyStream()
    const blocks = streaming ? parse.current.blocks : parseCached(text)
    return (
      <div className="md">
        {blocks.map((b, i) => (
          <BlockView key={`b${i}`} b={b} k={`b${i}`} />
        ))}
      </div>
    )
  },
)

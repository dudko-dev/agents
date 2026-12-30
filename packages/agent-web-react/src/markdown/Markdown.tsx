import { Fragment, memo, useRef, type ReactNode } from 'react'
import {
  emptyMarkdownStream,
  markdownCellIsLong,
  markdownPlainText,
  parseMarkdownCached,
  parseMarkdownStreaming,
  type MarkdownBlock,
  type MarkdownInline,
} from '@dudko.dev/agent-web-ui/markdown'
import type { ChatMessage, WrittenFileView } from '@dudko.dev/agent-web-ui'
// The main entry, not its file: the build makes this `@dudko.dev/agent-web-react` itself
// (tsup.config.ts), so the file link reads the SAME listing context as the transcript's - one
// copy of the main entry on a page, in ESM and in CJS.
import { WorkspaceFileLink } from '../index.js'

/**
 * An answer's Markdown as React elements - never as HTML, so nothing a model writes becomes
 * markup: text is text nodes, no markup set from a string, a link only through the ui
 * package's `safeHref` (http(s) / mailto, in a new tab, `noreferrer noopener`), a link or a code
 * span to a workspace file the package's `WorkspaceFileLink` (a control that opens it in the page,
 * only for a file of the transcript's listing - never an `<a href>`), no picture loaded. The tree
 * is `@dudko.dev/agent-web-ui/markdown`'s, so a renderer of another front end draws the same.
 */

/**
 * `inLink`: inside a link's or a file link's words, where nothing is a link or a file again - a
 * link there is its words, a code span that is a path only code (`parse.ts` makes none there
 * either; this holds for any runs): no `<a>` inside an `<a>` or inside the file's control, no
 * control inside a link.
 */
/**
 * `allow`: the host's link policy (`linkAllowed`): a link it does not keep is its words, then its
 * address in brackets - both text, nothing to click.
 */
type LinkPolicy = ((href: string) => boolean) | undefined

const inlines = (
  runs: MarkdownInline[],
  key: string,
  inLink = false,
  allow: LinkPolicy = undefined,
): ReactNode[] =>
  runs.map((r, i) => {
    const k = `${key}.${i}`
    switch (r.t) {
      case 'text':
        return <Fragment key={k}>{r.v}</Fragment>
      case 'br':
        return <br key={k} />
      case 'code':
        // A code span that is a workspace path: the file's link, when the workspace has it.
        return r.path && !inLink ? (
          // Its words ARE the path: named by the file's name alone ("Open notes.txt").
          <WorkspaceFileLink key={k} path={r.path}>
            <code>{r.v}</code>
          </WorkspaceFileLink>
        ) : (
          <code key={k}>{r.v}</code>
        )
      case 'strong':
        return <strong key={k}>{inlines(r.c, k, inLink, allow)}</strong>
      case 'em':
        return <em key={k}>{inlines(r.c, k, inLink, allow)}</em>
      case 'del':
        return <del key={k}>{inlines(r.c, k, inLink, allow)}</del>
      case 'link': {
        if (!inLink && allow && !allow(r.href)) {
          const words = markdownPlainText(r.c)
          return (
            <Fragment key={k}>
              {inlines(r.c, k, true)}
              {words.trim() === r.href ? null : ` (${r.href})`}
            </Fragment>
          )
        }
        return inLink ? (
          <Fragment key={k}>{inlines(r.c, k, true)}</Fragment>
        ) : (
          <a key={k} href={r.href} target="_blank" rel="noreferrer noopener">
            {inlines(r.c, k, true)}
          </a>
        )
      }
      case 'file':
        // A link to a workspace file: a control that opens it in the page (the React package's
        // viewer / preview), never an `<a href>`; a file the workspace does not have is its words.
        return inLink ? (
          <Fragment key={k}>{inlines(r.c, k, true)}</Fragment>
        ) : (
          <WorkspaceFileLink key={k} path={r.path} text={markdownPlainText(r.c)}>
            {inlines(r.c, k, true)}
          </WorkspaceFileLink>
        )
    }
  })

const block = (b: MarkdownBlock, key: string, allow: LinkPolicy = undefined): ReactNode => {
  switch (b.t) {
    case 'p':
      return <p key={key}>{inlines(b.c, key, false, allow)}</p>
    case 'h': {
      const H = `h${Math.min(6, b.level + 2)}` as 'h3' | 'h4' | 'h5' | 'h6'
      return <H key={key}>{inlines(b.c, key, false, allow)}</H>
    }
    case 'code':
      return (
        <pre key={key} dir="ltr" data-lang={b.lang || undefined}>
          <code>{b.v}</code>
        </pre>
      )
    case 'quote':
      return <blockquote key={key}>{b.c.map((c, i) => block(c, `${key}.${i}`, allow))}</blockquote>
    case 'hr':
      return <hr key={key} />
    case 'list': {
      const items = b.items.map((it, i) => (
        <li key={i}>
          {inlines(it.c, `${key}.${i}`, false, allow)}
          {it.sub ? block(it.sub, `${key}.${i}.s`, allow) : null}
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
        <div key={key} className="awr-md__table" role="region" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {b.head.map((c, i) => (
                  <th key={i} style={b.align[i] ? { textAlign: b.align[i] } : undefined}>
                    {inlines(c, `${key}.h${i}`, false, allow)}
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
                      className={markdownCellIsLong(c) ? 'awr-md__cell--long' : undefined}
                      style={b.align[i] ? { textAlign: b.align[i] } : undefined}
                    >
                      {inlines(c, `${key}.${r}.${i}`, false, allow)}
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

/** One block: a finished block of a growing answer is the same object, and is not drawn again. */
const BlockView = memo(({ b, k, allow }: { b: MarkdownBlock; k: string; allow: LinkPolicy }) =>
  block(b, k, allow),
)

export interface MarkdownProps {
  /** The Markdown text (a model's answer, a `.md` file). */
  text: string
  /**
   * The text is still being written (`ChatMessage.pending`): drawn by the rules of the ui
   * package's `parseMarkdownStreaming`, so that what is on the screen does not change its kind or
   * height as the rest arrives; only its last block is parsed again, and nothing goes to the cache
   * of parses. The same element takes over the finished text.
   */
  streaming?: boolean
  /** Added to the root's `awr-md` class. */
  className?: string
  /**
   * Which links stay links: a link this answers `false` for is drawn as its words and its address,
   * as text (the ui package's `linkPolicyOf(hosts)` makes one from a list of hosts). Without it
   * every link the parser takes is a link.
   */
  linkAllowed?: (href: string) => boolean
}

/**
 * One component for both a finished and a growing text, so the finished answer takes over the
 * same elements. A `<div class="awr-md">` of block elements (`styles.css` draws them in the
 * chat's colours); a link to a workspace file opens it only inside a transcript with `files`.
 */
export const Markdown = memo(
  ({ text, streaming = false, className, linkAllowed }: MarkdownProps) => {
    // Kept across renders on purpose: the parse of the text so far is what the next one builds on.
    const parse = useRef(emptyMarkdownStream())
    if (streaming) parse.current = parseMarkdownStreaming(parse.current, text)
    else if (parse.current.done) parse.current = emptyMarkdownStream()
    const blocks = streaming ? parse.current.blocks : parseMarkdownCached(text)
    return (
      // The answer takes the direction of its own text (Arabic, Hebrew); code stays left to right.
      <div className={className ? `awr-md ${className}` : 'awr-md'} dir="auto">
        {blocks.map((b, i) => (
          <BlockView key={`b${i}`} b={b} k={`b${i}`} allow={linkAllowed} />
        ))}
      </div>
    )
  },
)
Markdown.displayName = 'Markdown'

/**
 * `<AgentChat renderContent={markdownContent}>` (or `MessageList`'s): an answer of the assistant
 * through {@link Markdown} - streamed while it is written -, everything else as the plain text it
 * is: what the person typed stays as typed, and a run's error (the core's words) is not read as
 * Markdown.
 */
export const markdownContent = (message: ChatMessage): ReactNode =>
  message.role === 'assistant' && !message.error ? (
    <Markdown text={message.content} streaming={Boolean(message.pending)} />
  ) : (
    message.content
  )

/**
 * {@link markdownContent} with options: `linkAllowed` - the links an answer may keep (a public
 * chat that sends people only to its own sites; every other link is text).
 */
export const markdownContentWith =
  (options: { linkAllowed?: (href: string) => boolean }) =>
  (message: ChatMessage): ReactNode =>
    message.role === 'assistant' && !message.error ? (
      <Markdown
        text={message.content}
        streaming={Boolean(message.pending)}
        {...(options.linkAllowed ? { linkAllowed: options.linkAllowed } : {})}
      />
    ) : (
      message.content
    )

/** The files {@link markdownFileContent} draws: `.md` and `.markdown`, any case. */
export const isMarkdownPath = (path: string): boolean => /\.(md|markdown)$/i.test(path)

/**
 * `<AgentChat renderFileContent={markdownFileContent}>` (or `FileChips`' / `WorkspaceFileLink`'s):
 * a Markdown file's preview through {@link Markdown}; any other file `undefined`, so the package
 * shows its source as before. Its links to workspace files open them on top of the preview.
 */
export const markdownFileContent = (file: WrittenFileView, text: string): ReactNode =>
  isMarkdownPath(file.path) ? <Markdown text={text} /> : undefined

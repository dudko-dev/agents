// The answers' Markdown, behind its own subpath: `@dudko.dev/agent-web-react/markdown`.
//
// Not in the main entry: `<AgentChat>` draws an answer as plain text unless a host passes
// `renderContent`, and a host that brings its own renderer (or none) should not carry a parser.
// Here: the React renderer (`Markdown`), the two functions a host passes to `<AgentChat>`
// (`markdownContent` - or `markdownContentWith({ linkAllowed })` -, `markdownFileContent`), and - re-exported, one copy - the framework-free
// tree of `@dudko.dev/agent-web-ui/markdown` (the parser, the streaming parser, `safeHref`).
export {
  Markdown,
  markdownContent,
  markdownContentWith,
  markdownFileContent,
  isMarkdownPath,
  type MarkdownProps,
} from './markdown/Markdown.js'
export * from '@dudko.dev/agent-web-ui/markdown'

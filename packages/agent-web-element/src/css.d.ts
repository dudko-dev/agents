// `@dudko.dev/agent-web-ui/styles.css` as TEXT (tsup.config.ts's `css-as-text` plugin).
declare module 'virtual:awr-chat-css' {
  const css: string
  export default css
}

// The geometry of the React package's icons: `[shape, attribute, value]` (tsup.config.ts's
// `icon-geometry` plugin).
declare module 'virtual:awr-icon-geometry' {
  const shapes: [string, string, string][]
  export default shapes
}

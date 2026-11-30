// `@dudko.dev/agent-web-ui/markdown`: the answers' Markdown as a tree any front end can draw -
// the parser (`parse.ts`), the parser of a text still being written (`stream.ts`) and the helpers
// every renderer needs (`render.ts`). Pure: no framework, no DOM, no import but this package's
// own `workspacePathOf`. Not in the main entry: a host without Markdown does not carry it.
export * from './parse.js'
export * from './stream.js'
export * from './render.js'

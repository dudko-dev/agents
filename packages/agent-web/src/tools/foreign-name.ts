// A tool whose NAME a third party wrote (a page's WebMCP tool): the name says nothing the host
// said. On the tool object itself, so that a host's copy (`{ ...tool, ... }`) keeps it and another
// bundle of this package reads it.
const FOREIGN_NAME = Symbol.for('@dudko.dev/agent-web:foreign-tool-name')

export const markForeignName = (tool: object): void => {
  ;(tool as Record<symbol, unknown>)[FOREIGN_NAME] = true
}

export const hasForeignName = (tool: object): boolean =>
  (tool as Record<symbol, unknown>)[FOREIGN_NAME] === true

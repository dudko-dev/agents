// The canvas's strings: what it shows and says to a screen reader. Generic - nothing of agents.

/** Every string the canvas shows or says. */
export interface CanvasLabels {
  /** The canvas's own name for a screen reader. */
  canvas: string
  /** How to use it with a keyboard; read once, when the canvas is focused. */
  help: string
  /** `aria-roledescription` of a node. */
  node: string
  edge: (from: string, to: string, description?: string) => string
  port: (node: string, port?: string) => string
  connectsTo: (names: string) => string
  receivesFrom: (names: string) => string
  zoomIn: string
  zoomOut: string
  fit: string
  zoomLevel: (percent: number) => string
  /** Shown (and announced) while a connection is being made without dragging. */
  connectHint: (from: string) => string
  cancel: string
  connected: (from: string, to: string) => string
}

export const defaultCanvasLabels: CanvasLabels = {
  canvas: 'Canvas',
  help: 'Tab moves between nodes and their connections. Arrow keys move the selected node, Enter opens it, Delete removes it, C starts a connection, Escape clears the selection. On the canvas itself the arrow keys pan, plus and minus zoom, 0 fits everything.',
  node: 'node',
  edge: (from, to, description) =>
    `Connection from ${from} to ${to}${description ? `: ${description}` : ''}`,
  port: (node, port) => `Connect ${node}${port ? ` (${port})` : ''} to another node`,
  connectsTo: (names) => `Connects to: ${names}.`,
  receivesFrom: (names) => `Receives from: ${names}.`,
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit to view',
  zoomLevel: (percent) => `${percent}%`,
  connectHint: (from) => `Pick the node to connect ${from} to`,
  cancel: 'Cancel',
  connected: (from, to) => `Connected ${from} to ${to}`,
}

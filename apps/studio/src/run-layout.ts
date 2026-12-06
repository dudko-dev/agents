// A run's canvas on a phone: the graph drawn left to right is too wide to read at 320 px (fitted
// to the width, a three-node chain is a third of its size). For DISPLAY only, the run panel stacks
// the graph's columns top to bottom - each column of the drawing (nodes at the same x) becomes a
// row, its nodes side by side in their top-to-bottom order - and the canvas takes that graph's
// proportions, so it fills the width and is no taller than the graph. The stored version, the
// editor and every node id are untouched.
import type { PipelineDefinition } from '@dudko.dev/agent-web-react/pipeline'

/** A card's width on the canvas, and the room each row and column take (world units). */
export const CARD_WIDTH = 240
const COLUMN_GAP = 40
const ROW_BASE = 120
const ROW_PER_PORT = 30
const ROW_GAP = 60
/** Room around the graph, as the canvas's fit keeps it. */
export const FIT_ROOM = 80

export interface StackedLayout {
  definition: PipelineDefinition
  /** The graph's box with room around it: the canvas's aspect ratio. */
  width: number
  height: number
}

/** A row's height: a card grows with its route ports. */
const rowHeight = (routes: number): number =>
  ROW_BASE + (routes ? ROW_PER_PORT * (routes + 1) : 0) + ROW_GAP

export const stackForNarrow = (def: PipelineDefinition): StackedLayout => {
  // Columns of the drawing: nodes whose x is within half a card of each other.
  const sorted = [...def.nodes].sort(
    (a, b) =>
      (a.position?.x ?? 0) - (b.position?.x ?? 0) || (a.position?.y ?? 0) - (b.position?.y ?? 0),
  )
  const columns: (typeof def.nodes)[] = []
  let lastX = -Infinity
  for (const n of sorted) {
    const x = n.position?.x ?? 0
    if (!columns.length || x - lastX > CARD_WIDTH / 2) columns.push([])
    columns[columns.length - 1]!.push(n)
    lastX = x
  }
  const at = new Map<string, { x: number; y: number }>()
  let y = 0
  let widest = 1
  for (const col of columns) {
    col.sort((a, b) => (a.position?.y ?? 0) - (b.position?.y ?? 0))
    col.forEach((n, i) => at.set(n.id, { x: i * (CARD_WIDTH + COLUMN_GAP), y }))
    widest = Math.max(widest, col.length)
    y += rowHeight(Math.max(0, ...col.map((n) => n.routes?.length ?? 0)))
  }
  return {
    definition: {
      ...def,
      nodes: def.nodes.map((n) => ({ ...n, position: at.get(n.id) ?? { x: 0, y: 0 } })),
    },
    width: widest * CARD_WIDTH + (widest - 1) * COLUMN_GAP + FIT_ROOM,
    height: Math.max(0, y - ROW_GAP) + FIT_ROOM,
  }
}

import type { PipelineDefinition } from '@dudko.dev/agent-web'
import { autoLayout } from './edit.js'

// The graph sheet's layout (`./pipeline` only: `edit.ts` imports the core, which the chat's main
// entry must not - `tests/entries.test.ts`).
export interface GraphSheetLayoutOptions {
  /** The canvas's box, in pixels. */
  width: number
  height: number
  /** Distance between the left sides of two columns (default 290). */
  columnGap?: number
  /** Distance between the tops of two nodes of a column (default 140). */
  rowGap?: number
  /** The fit's padding on each side and its largest zoom (the canvas's: 64, 1.5). */
  padding?: number
  maxZoom?: number
}

// A node card's size on the canvas, roughly (its width is fixed; its height grows with routes).
const CARD_WIDTH = 240
const CARD_HEIGHT = 100

/**
 * A viewer's layout of a graph in a wide canvas: the columns of `autoLayout` (distance from the
 * entry, left to right), wrapped into as many bands as draw it largest in `width` × `height` - a
 * chain of seven nodes in a wide, short canvas is two or three bands of readable cards, not one
 * row of tiny ones. One band when that is the largest. Positions only; nothing else changes.
 */
export const graphSheetLayout = (
  definition: PipelineDefinition,
  options: GraphSheetLayoutOptions,
): PipelineDefinition => {
  const { width, height, columnGap = 290, rowGap = 140, padding = 64, maxZoom = 1.5 } = options
  if (definition.nodes.length === 0) return definition
  // Unit steps: x is the node's column, y its place in the column.
  const unit = autoLayout(definition, { columnGap: 1, rowGap: 1, all: true })
  const columns = Math.max(...unit.nodes.map((n) => n.position?.x ?? 0)) + 1
  const tallest = Math.max(...unit.nodes.map((n) => n.position?.y ?? 0)) + 1
  const band = (tallest - 1) * rowGap + CARD_HEIGHT + 60
  let best = { perBand: columns, zoom: -1 }
  for (let perBand = columns; perBand >= 1; perBand--) {
    const bands = Math.ceil(columns / perBand)
    const w = (perBand - 1) * columnGap + CARD_WIDTH
    const h = (bands - 1) * band + (tallest - 1) * rowGap + CARD_HEIGHT
    const zoom = Math.min((width - 2 * padding) / w, (height - 2 * padding) / h, maxZoom)
    if (zoom > best.zoom + 1e-9) best = { perBand, zoom }
  }
  return {
    ...definition,
    nodes: unit.nodes.map((node) => {
      const column = node.position?.x ?? 0
      const place = node.position?.y ?? 0
      return {
        ...node,
        position: {
          x: (column % best.perBand) * columnGap,
          y: Math.round(Math.floor(column / best.perBand) * band + place * rowGap),
        },
      }
    }),
  }
}

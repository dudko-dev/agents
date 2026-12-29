/**
 * The side panels of a wide chat (the saved chats, the files) and their width: the bounds a
 * handle keeps to (pure - a view reads its own theme's `--awr-*-width` tokens first).
 */
export type ChatPanelSide = 'history' | 'files'

export interface ChatPanelLimits {
  /** The CSS custom property of the panel's width. */
  readonly width: string
  /** ...and of its narrowest and widest. */
  readonly minVar: string
  readonly maxVar: string
  /** The bounds where the theme names none, in px. */
  readonly min: number
  readonly max: number
}

export const CHAT_PANEL_LIMITS: Readonly<Record<ChatPanelSide, ChatPanelLimits>> = {
  history: {
    width: '--awr-sidebar-width',
    minVar: '--awr-sidebar-min-width',
    maxVar: '--awr-sidebar-max-width',
    min: 200,
    max: 480,
  },
  files: {
    width: '--awr-files-width',
    minVar: '--awr-files-min-width',
    maxVar: '--awr-files-max-width',
    min: 240,
    max: 640,
  },
}

/** The chat's column is kept at least this wide beside the panels (`--awr-chat-min-width`). */
export const CHAT_COLUMN_MIN_WIDTH = 360

/** A width within its bounds (the narrowest wins where the room is less than that). */
export const clampPanelWidth = (width: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, width))

/** How far past a bound a dragged edge gives. */
const GIVE = 8

/**
 * Where a dragged edge is drawn: the pointer's width within the bounds, and past one it gives a
 * little and no further (`gives: false` - reduced motion - stops at once).
 */
export const softPanelWidth = (width: number, min: number, max: number, gives = true): number => {
  if (!gives) return clampPanelWidth(width, min, max)
  if (width < min) return min - GIVE * (1 - Math.exp((width - min) / 24))
  if (width > max) return max + GIVE * (1 - Math.exp((max - width) / 24))
  return width
}

/**
 * The CSS value that keeps a chosen width within the panel's bounds, whatever the theme says of
 * them.
 */
export const panelWidthValue = (side: ChatPanelSide, width: number): string => {
  const limits = CHAT_PANEL_LIMITS[side]
  return `clamp(var(${limits.minVar}, ${limits.min}px), ${Math.round(width)}px, var(${limits.maxVar}, ${limits.max}px))`
}

/** iOS and iPadOS Safari: no install prompt, only Share → Add to Home Screen. */
export const isIosDevice = (userAgent: string, maxTouchPoints: number): boolean =>
  /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)

/** Already running as an installed app (any standalone-like display mode, or iOS's flag). */
export const isStandalone = (
  matches: (query: string) => boolean,
  iosStandalone: boolean | undefined,
): boolean =>
  iosStandalone === true ||
  ['standalone', 'window-controls-overlay', 'fullscreen', 'minimal-ui'].some((mode) =>
    matches(`(display-mode: ${mode})`),
  )

/** Waits, and throws once the figure has left the screen. */
export type Wait = (ms: number) => Promise<void>

/**
 * Replays a figure over and over while it is on the screen. Off the screen, or in a hidden tab, it
 * stops where it is and starts over when it comes back. With reduced motion it never starts: the
 * markup already shows the finished state.
 */
export const replayWhileVisible = (
  root: HTMLElement,
  play: (root: HTMLElement, wait: Wait) => Promise<void>,
): void => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  let visible = false
  let running = false
  const alive = () => visible && !document.hidden
  const wait: Wait = async (ms) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    if (!alive()) throw new Error('stopped')
  }
  const loop = async () => {
    if (running) return
    running = true
    root.dataset.playing = ''
    try {
      while (alive()) await play(root, wait)
    } catch {
      /* left the screen mid-run */
    }
    running = false
    // It came back while the last wait was still going: that wait ended this run, so start again.
    if (alive()) void loop()
  }
  new IntersectionObserver(
    ([entry]) => {
      visible = Boolean(entry?.isIntersecting)
      // For what moves by CSS alone: it pauses while this is off.
      root.toggleAttribute('data-onscreen', visible)
      if (visible) void loop()
    },
    { threshold: 0.35 },
  ).observe(root)
  document.addEventListener('visibilitychange', () => {
    if (alive()) void loop()
  })
}

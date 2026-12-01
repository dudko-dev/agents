// The centre square of a 1200×630 card: Telegram and WhatsApp show a small link preview as the
// centre 630×630 crop of og:image, so every word of a card must lie inside it (scripts/og-card.html
// puts them there; scripts/og-cards.mjs measures each card it draws with `safeAreaProblems` and
// refuses one that fails; tests/seo.test.ts pins this function).
export const CARD = { width: 1200, height: 630 }
export const SAFE = {
  left: (CARD.width - CARD.height) / 2,
  right: (CARD.width + CARD.height) / 2,
  top: 0,
  bottom: CARD.height,
}
/** Lines a title may take. */
export const MAX_TITLE_LINES = 2

/**
 * What is wrong with a card's words: each box ({ name, x, y, width, height }) must lie inside the
 * centre square with `margin` px to spare, and the title must take at most MAX_TITLE_LINES lines
 * (`titleLines`). An empty list is a card that passes.
 */
export const safeAreaProblems = (boxes, titleLines, margin = 16) => {
  const problems = []
  for (const b of boxes) {
    if (b.width <= 0 || b.height <= 0) problems.push(`${b.name} is not drawn`)
    else if (
      b.x < SAFE.left + margin ||
      b.x + b.width > SAFE.right - margin ||
      b.y < SAFE.top + margin ||
      b.y + b.height > SAFE.bottom - margin
    ) {
      problems.push(
        `${b.name} (x ${Math.round(b.x)}-${Math.round(b.x + b.width)}, y ${Math.round(b.y)}-${Math.round(b.y + b.height)}) leaves the centre square (x ${SAFE.left + margin}-${SAFE.right - margin})`,
      )
    }
  }
  if (titleLines > MAX_TITLE_LINES) problems.push(`the title takes ${titleLines} lines`)
  return problems
}

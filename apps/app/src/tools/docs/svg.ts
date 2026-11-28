/**
 * Checks on what the tracer made before it is written as an `.svg` file. The app only ever shows
 * an SVG as a picture (`<img>`, where nothing in it runs) or as its source - never as markup of
 * the page - but the file is also downloaded and opened elsewhere, so what is written is inert:
 * shapes, gradients and embedded pixels, and nothing that runs or loads.
 */
const ALLOWED_HREF = /^(#[\w:.-]+|data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]*)$/

/** Why an SVG is not written (undefined: it is inert). */
export const svgRefusal = (svg: string): string | undefined => {
  // An optional XML declaration, then <svg: a document type (and the entities it could declare)
  // would have to come before the root element, so it is refused here too.
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(svg)) return 'it is not an SVG document'
  if (
    /<\s*(script|foreignObject|iframe|object|embed|audio|video|style|a|set|animate\w*)\b/i.test(svg)
  )
    return 'it has an element that can run or load something'
  if (/[\s"'/]on[a-z]+\s*=/i.test(svg)) return 'it has an event handler'
  if (/(javascript|vbscript)\s*:/i.test(svg)) return 'it has a script address'
  for (const m of svg.matchAll(/\b(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const value = (m[1] ?? m[2] ?? m[3] ?? '').trim()
    if (!ALLOWED_HREF.test(value)) return 'it refers to something outside itself'
  }
  if (/url\(\s*["']?(?!#)/i.test(svg)) return 'it refers to something outside itself'
  return undefined
}

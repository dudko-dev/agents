// JSON for a fixture file: every object or array that fits a line (100 columns) kept on one.
export const pretty = (v: unknown, indent = ''): string => {
  const flat = JSON.stringify(v)
  if (flat.length + indent.length <= 100 || typeof v !== 'object' || v === null) return flat
  const inner = `${indent}  `
  if (Array.isArray(v)) {
    return `[\n${v.map((x) => `${inner}${pretty(x, inner)}`).join(',\n')}\n${indent}]`
  }
  return `{\n${Object.entries(v)
    .map(([k, x]) => `${inner}${JSON.stringify(k)}: ${pretty(x, inner)}`)
    .join(',\n')}\n${indent}}`
}

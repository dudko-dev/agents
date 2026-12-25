// A small highlighter for the generated code (TS / TSX / HTML / Vue / Svelte): comments, strings,
// keywords, tags, attributes and numbers, as spans with classes the block's CSS colours like the
// docs' night-owl code. The build-time highlighter (Expressive Code) cannot see code made in the
// browser. Everything else is text: the code is escaped before any span is added.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const TOKEN =
  /(\/\/[^\n]*|<!--[\s\S]*?--!?>|\/\*[\s\S]*?\*\/)|('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)|(<\/?[A-Za-z][\w.-]*|\/?>)|\b(import|from|export|const|let|await|async|function|return|new|true|false|class|as|type)\b|(@[A-Za-z]+)|\b(\d+(?:\.\d+)?)\b|([:@.[]?[A-Za-z_-][\w-]*(?:\.prop)?\]?(?==))/g

export const highlight = (code: string): string => {
  let out = ''
  let last = 0
  for (const m of code.matchAll(TOKEN)) {
    out += esc(code.slice(last, m.index))
    const [text, comment, str, tag, kw, deco, num, attr] = m
    const cls = comment
      ? 'c'
      : str
        ? 's'
        : tag
          ? 't'
          : kw
            ? 'k'
            : deco
              ? 'k'
              : num
                ? 'n'
                : attr
                  ? 'a'
                  : ''
    out += cls ? `<span class="tk-${cls}">${esc(text)}</span>` : esc(text)
    last = m.index + text.length
  }
  return out + esc(code.slice(last))
}

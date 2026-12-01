// The characters that read differently than they are: zero-width characters, bidirectional
// controls and isolates, the soft hyphen, fillers, variation selectors, the BOM, tag characters.
// One list for every place that takes text the person or the model reads - repository text
// (`conventions.ts`), what a language server or the model says (`code-tools.ts`), a command's
// output (`process.ts`) - and for the command line the card shows (`command-policy.ts`).
const INVISIBLE_CLASS =
  '\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff0-\\ufffb\\u{E0000}-\\u{E007F}'

/** One invisible character (no `g`: for `.test`). */
export const INVISIBLE = new RegExp(`[${INVISIBLE_CLASS}]`, 'u')

/** Every invisible character of a text taken out. */
export const stripInvisible = (text: string): string =>
  text.replace(new RegExp(`[${INVISIBLE_CLASS}]`, 'gu'), '')

/** An invisible character or a control character (the newline and the tab included). */
export const HIDDEN = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${INVISIBLE_CLASS}]`, 'u')

// What the REPL prints is model, tool and server text. A terminal escape sequence in it could
// rewrite what the person is reading - an approval question above all - so control characters
// are removed on the way out. Newline and tab stay.

export const plainText = (text: string): string =>
  text.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '')

// How much of a call's arguments an approval question shows before it says there is more.
export const APPROVAL_PREVIEW_CHARS = 240

const json = (input: unknown, indent?: number): string => {
  try {
    return JSON.stringify(input, null, indent) ?? String(input)
  } catch {
    return String(input)
  }
}

/** The arguments as one line of an approval question, and how many characters it leaves out. */
export const argumentsPreview = (input: unknown): { shown: string; hidden: number } => {
  const flat = json(input).replace(/\s+/g, ' ').trim()
  return {
    shown: flat.slice(0, APPROVAL_PREVIEW_CHARS),
    hidden: Math.max(flat.length - APPROVAL_PREVIEW_CHARS, 0),
  }
}

/** All of them, for the person who asked to see them. */
export const allArguments = (input: unknown): string => plainText(json(input, 2))

// `/review`: the chat's one-turn review command (`review.ts` says what that turn may do). Pure - no
// tool, no Node: the webview's bundle imports it for the message box's command list.

export const REVIEW_COMMAND = 'review'

/** The message box's entry (`webview/main.ts`). */
export const REVIEW_DESCRIPTION =
  "Review the branch's changes (or the staged ones, or what you name): findings as comments. Changes nothing."

/**
 * A turn's input that starts with `/review`: what the person named after it ('' for nothing).
 * Anything else: undefined (the normal chat).
 */
export const reviewRequestOf = (input: string): { args: string } | undefined => {
  const m = /^\s*\/review(?:\s+([\s\S]*))?$/i.exec(input)
  return m ? { args: (m[1] ?? '').trim() } : undefined
}

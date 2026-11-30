import type { Move } from './workspace.ts'

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A message as it is sent, with its files named where they really are. A file placed through
 * `placeAttachment` (the PDF and a long document's whole text that `keepSentAttachments` writes
 * when the message is sent, which the converted text names by the path it ASKED for) lands
 * beside a file of that name (`Workspace.place`: `report-2.pdf`) - and the message has to say so,
 * or the model would open the other file. (The composer's own attachments need none of it: the
 * view names them, `forComposer`'s `saveAttachment`, and the composer names that path.)
 *
 * Several files may have asked for one name. Of the mentions of that path in the message, the
 * LAST ones are the moved files', in the order they were written; a mention before them is the
 * file that got the name (the first of two same-named attachments of one message). A path is
 * matched whole (`/a/x.md` is not in `/a/x.md.bak`).
 */
export const applyMoves = <A extends { path?: string }>(
  goal: string,
  attachments: readonly A[] | undefined,
  moves: readonly Move[],
): { goal: string; attachments: A[] | undefined } => {
  const list = attachments ? [...attachments] : undefined
  if (moves.length === 0) return { goal, attachments: list }
  const byAsked = new Map<string, string[]>()
  for (const move of moves)
    byAsked.set(move.asked, [...(byAsked.get(move.asked) ?? []), move.actual])
  const edits: { at: number; length: number; to: string }[] = []
  for (const [asked, actuals] of byAsked) {
    const mentions = [...goal.matchAll(new RegExp(`${escape(asked)}(?![\\w\\-/]|\\.\\w)`, 'g'))]
    const keepers = Math.max(0, mentions.length - actuals.length)
    actuals.forEach((to, k) => {
      const mention = mentions[keepers + k]
      if (mention) edits.push({ at: mention.index, length: asked.length, to })
    })
    if (list) {
      const holders = list.flatMap((a, i) => (a.path === asked ? [i] : []))
      const kept = Math.max(0, holders.length - actuals.length)
      actuals.forEach((to, k) => {
        const i = holders[kept + k]
        if (i !== undefined) list[i] = { ...list[i], path: to }
      })
    }
  }
  let text = goal
  for (const edit of edits.sort((a, b) => b.at - a.at))
    text = text.slice(0, edit.at) + edit.to + text.slice(edit.at + edit.length)
  return { goal: text, attachments: list }
}

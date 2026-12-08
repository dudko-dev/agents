/**
 * An answer that says it saved a file the run never wrote (the owner's report of 2026-12-08: a
 * model on the device answered "saved to /media/bicycle.svg", and no write tool had run). The
 * core tells the answering model what was done (`actionEffectsNote`); this is the app's check
 * of what it answered anyway - conservative, so a true answer is never marked:
 *
 * - a path of the workspace: `/` and a file name with an extension (`/media/bicycle.svg`,
 *   `/notes/plan.md`), outside code blocks;
 * - in the same sentence as a word that claims it was made (`CLAIM`: saved, created, wrote,
 *   written, stored, exported, generated - and the same in the languages the app speaks most);
 * - and not written in this answer: not among the files the run wrote (`writtenFiles`) or the
 *   pictures and sounds it made (`media`).
 *
 * A path the answer only names ("I read /data.csv") is never one; nor is one the run wrote.
 */

/** A workspace path in an answer: from a `/`, segments, a file name with an extension. */
const PATH =
  /(^|[\s`'"(\[«“„*_])(\/(?:[\p{L}\p{N}_.\-]+\/)*[\p{L}\p{N}_\-][\p{L}\p{N}_.\-]*\.[\p{L}\p{N}]{1,8})(?=$|[\s`'")\]»”*_.,;:!?])/gu

/**
 * Words that say a file was made: English, and the stems of the app's most used languages
 * (Russian, Ukrainian, German, French, Spanish, Portuguese, Italian, Polish).
 */
const CLAIM =
  /\b(?:sav(?:e|ed|ing)|creat(?:e|ed|ing)|wr(?:ote|itten|ite|iting)|stor(?:e|ed)|export(?:ed)?|generat(?:ed)|put it|placed)\b|сохран|созда|записа|створ|збереж|gespeichert|erstellt|geschrieben|angelegt|enregistr|sauvegard|créé|écrit|guardad|guardé|cread|creé|escrit|escribí|salv[aeo]|criad|gravad|salvat|scritt|zapisa|utworz/iu

const FENCE = /```[\s\S]*?```/g

/** The paths an answer says it saved, created or wrote and that the run did not write. */
export const unwrittenClaims = (answer: string, written: Iterable<string>): string[] => {
  const done = new Set([...written].map((p) => p.toLowerCase()))
  const text = (answer ?? '').replace(FENCE, ' ')
  const out: string[] = []
  for (const m of text.matchAll(PATH)) {
    const path = m[2]
    const start = (m.index ?? 0) + m[1].length
    const end = start + path.length
    // The sentence around it: from the end of the one before to the end of its own (a dot in
    // the path is not one).
    const before = text.slice(0, start)
    const from = Math.max(
      before.lastIndexOf('\n'),
      ...['. ', '! ', '? '].map((s) => before.lastIndexOf(s)),
    )
    const after = text.slice(end)
    const stops = ['\n', '. ', '! ', '? '].map((s) => after.indexOf(s)).filter((i) => i >= 0)
    const to = end + (stops.length ? Math.min(...stops) : after.length)
    const sentence = `${text.slice(from + 1, start)} ${text.slice(end, to)}`
    if (!CLAIM.test(sentence)) continue
    if (done.has(path.toLowerCase()) || out.includes(path)) continue
    out.push(path)
  }
  return out
}

/** The files an answer's run wrote or made: what `unwrittenClaims` reads as done. */
export const writtenPaths = (m: {
  writtenFiles?: readonly { path: string }[]
  media?: readonly { path: string }[]
}): string[] => [...(m.writtenFiles ?? []), ...(m.media ?? [])].map((f) => f.path)

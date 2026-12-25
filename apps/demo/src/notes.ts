import { useCallback, useMemo, useRef, useState } from 'react'
import { markReadOnly, type AgentToolSet } from '@dudko.dev/agent-web'
import { tool } from 'ai'
import { z } from 'zod'

export const NOTE_COLORS = ['yellow', 'green', 'blue', 'pink', 'red', 'purple'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

export interface Note {
  id: number
  text: string
  color: NoteColor
}

export interface NotesBoard {
  notes: Note[]
  /** The AI SDK tools the agent uses to edit the board. Referentially stable. */
  tools: AgentToolSet
  /** Serializes the board for the agent's `describeState` grounding. Stable. */
  describeState: () => string
  /** Clear the board (UI button). */
  clear: () => void
}

const colorSchema = z.enum(NOTE_COLORS)
const colorHint = `"${NOTE_COLORS.join('" | "')}"`

/**
 * A tiny in-memory sticky-notes board plus the tools that let the agent edit
 * it. The board lives in a ref (so the tools stay valid without rebuilding the
 * agent, and answer from what is there now); React state follows it to re-render. `promptHint` is attached so weak local
 * (WebLLM) models get a readable parameter hint in the prompted tool catalogue.
 */
export const useNotesBoard = (): NotesBoard => {
  const [notes, setNotes] = useState<Note[]>([])
  const notesRef = useRef<Note[]>(notes)
  const idRef = useRef(1)

  // The ref first: React may run a setState updater after a tool has already answered.
  const change = useCallback((next: (notes: Note[]) => Note[]) => {
    notesRef.current = next(notesRef.current)
    setNotes(notesRef.current)
  }, [])

  const clear = useCallback(() => change(() => []), [change])

  const describeState = useCallback(() => {
    const list = notesRef.current
    if (list.length === 0) return 'The board is empty.'
    return `The board has ${list.length} note(s):\n${JSON.stringify(list)}`
  }, [])

  const tools = useMemo<AgentToolSet>(
    () => ({
      add_note: {
        ...tool({
          description: 'Add a sticky note to the board. Returns the new note id.',
          inputSchema: z.object({
            text: z.string().describe('The note text.'),
            color: colorSchema.optional().describe('One of the allowed colors.'),
          }),
          execute: async ({ text, color }) => {
            const note: Note = { id: idRef.current++, text, color: color ?? 'yellow' }
            change((prev) => [...prev, note])
            return { id: note.id }
          },
        }),
        promptHint: `{ text: string, color?: ${colorHint} }`,
      },
      update_note: {
        ...tool({
          description: 'Update the text and/or color of an existing note by id.',
          inputSchema: z.object({
            id: z.number(),
            text: z.string().optional(),
            color: colorSchema.optional(),
          }),
          execute: async ({ id, text, color }) => {
            const found = notesRef.current.some((n) => n.id === id)
            if (found)
              change((prev) =>
                prev.map((n) =>
                  n.id === id ? { ...n, text: text ?? n.text, color: color ?? n.color } : n,
                ),
              )
            return { ok: found }
          },
        }),
        promptHint: `{ id: number, text?: string, color?: ${colorHint} }`,
      },
      remove_note: {
        ...tool({
          description: 'Remove a note from the board by id.',
          inputSchema: z.object({ id: z.number() }),
          execute: async ({ id }) => {
            change((prev) => prev.filter((n) => n.id !== id))
            return { ok: true }
          },
        }),
        promptHint: '{ id: number }',
      },
      // Read-only: in "ask before changes" mode it runs without a prompt.
      list_notes: markReadOnly(
        tool({
          description: 'List all notes currently on the board.',
          inputSchema: z.object({}),
          execute: async () => ({ notes: notesRef.current }),
        }),
      ),
      clear_board: tool({
        description: 'Remove every note from the board.',
        inputSchema: z.object({}),
        execute: async () => {
          change(() => [])
          return { ok: true }
        },
      }),
    }),
    [change],
  )

  return { notes, tools, describeState, clear }
}

import '../zod-config.ts'
import { z } from 'zod'
import { defineTool, type AgentToolSet } from '@dudko.dev/agent-web'
import {
  FORGET_TOOL,
  MEMORY_LIMITS,
  REMEMBER_TOOL,
  factLine,
  findFact,
  inPromptOrder,
  type Fact,
} from './facts.ts'
import type { FactResult, FactsStore } from './store.ts'

/**
 * The assistant's two memory tools, on the app's store (`store.ts`): `remember_fact` (a new fact,
 * or a changed one with `replaces`) and `forget_fact`. Both are writes (not read-only), and both
 * run without a consent card (`CONSENT_RULES`): the fact stays on this device, and the card in the
 * answer shows it with Undo. Every save is checked by `checkFact` (no credential, no card number,
 * the caps, a fact kept twice); what the tools answer is what the chat's card shows (`cards.ts`):
 * the fact's id and text. Mounted only with memory on, never for a helper (`ask_model`).
 */

/** What a tool call answered, as the card reads it back (`cards.ts`). */
export type MemoryToolOutput =
  | { remembered: true; id: string; fact: string }
  | { remembered: false; already: true; id: string; fact: string }
  | { updated: true; id: string; fact: string; before: string }
  | { forgotten: true; id: string; fact: string; at: number }

/** Why a save was refused, in English for the model: what to do instead. */
export const refusalOf = (result: Exclude<FactResult, { ok: true }>): string => {
  switch (result.problem) {
    case 'empty':
      return 'the fact is empty - write it as one short sentence'
    case 'long':
      return `the fact is longer than ${MEMORY_LIMITS.maxChars} characters - keep one fact per note and write it shorter`
    case 'secret':
      return `refused: it looks like ${result.secret ?? 'a secret'}. Never keep a password, a key or a token in memory - tell the user it was not saved`
    case 'card':
      return 'refused: it looks like a payment card number. Never keep one in memory - tell the user it was not saved'
    case 'duplicate':
      return 'that fact is kept already'
    case 'full':
      return `memory is full (${MEMORY_LIMITS.maxFacts} notes). Nothing was saved: ask the user which note to forget, or change one with replaces`
    case 'tokens':
      return `memory is full (about ${MEMORY_LIMITS.maxTokens} tokens of notes). Nothing was saved: ask the user which note to forget, or change one with replaces`
    case 'missing':
      return 'that note is not kept any more'
  }
}

/** The notes as the error that names none of them lists them (at most ~2,000 characters). */
const notesList = (facts: readonly Fact[]): string => {
  const lines: string[] = []
  let size = 0
  for (const fact of inPromptOrder(facts)) {
    const line = `"${factLine(fact.text)}"`
    if (size + line.length > 2_000) {
      lines.push('…')
      break
    }
    lines.push(line)
    size += line.length + 2
  }
  return lines.length ? lines.join('; ') : 'none'
}

export const createMemoryTools = (store: FactsStore): AgentToolSet => ({
  [REMEMBER_TOOL]: defineTool({
    description:
      "Keep a short fact about the user for later conversations - their name, city, language, units, diet, the projects they work on, how they like answers. Use it when they ask you to remember something, or when they tell you something durable about themselves that will clearly help later; not for details of the task at hand. One fact per call, in the user's words and language. Never a password, a key, a code, a card or account number; no health, financial, religious, political or other sensitive details unless the user asks in so many words. To change a note that is no longer true, pass its exact text as replaces.",
    inputSchema: z.object({
      fact: z
        .string()
        .describe(`The fact, one short sentence (at most ${MEMORY_LIMITS.maxChars} characters)`),
      replaces: z
        .string()
        .optional()
        .describe('The exact text of the note this one replaces, when a fact changed'),
    }),
    promptHint: '{ fact: string, replaces?: string }',
    execute: async ({ fact, replaces }: { fact: string; replaces?: string }) => {
      await store.load()
      if (replaces !== undefined && replaces.trim()) {
        const old = findFact(store.list(), replaces)
        if (!old)
          throw new Error(
            `no note matches replaces "${factLine(replaces).slice(0, 120)}" - the notes are: ${notesList(store.list())}`,
          )
        const result = await store.update(old.id, fact)
        if (!result.ok) throw new Error(refusalOf(result))
        return {
          updated: true,
          id: result.fact.id,
          fact: result.fact.text,
          before: old.text,
        } satisfies MemoryToolOutput
      }
      const result = await store.add(fact, 'assistant')
      if (result.ok)
        return {
          remembered: true,
          id: result.fact.id,
          fact: result.fact.text,
        } satisfies MemoryToolOutput
      if (result.problem === 'duplicate' && result.same)
        return {
          remembered: false,
          already: true,
          id: result.same.id,
          fact: result.same.text,
        } satisfies MemoryToolOutput
      throw new Error(refusalOf(result))
    },
  }),
  [FORGET_TOOL]: defineTool({
    description:
      'Forget one note about the user, when they ask you to forget something ("forget where I live"). Pass the note\'s exact text as it is listed in your notes; call it once per note.',
    inputSchema: z.object({
      fact: z.string().describe('The exact text of the note to forget'),
    }),
    promptHint: '{ fact: string }',
    execute: async ({ fact }: { fact: string }) => {
      await store.load()
      const found = findFact(store.list(), fact)
      if (!found)
        throw new Error(
          `no note matches "${factLine(fact).slice(0, 120)}" - the notes are: ${notesList(store.list())}`,
        )
      const gone = await store.remove(found.id)
      if (!gone) throw new Error('that note is not kept any more')
      return {
        forgotten: true,
        id: gone.id,
        fact: gone.text,
        at: gone.at,
      } satisfies MemoryToolOutput
    },
  }),
})

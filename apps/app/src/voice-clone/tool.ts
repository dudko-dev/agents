import '../zod-config.ts'
import { z } from 'zod'
import { defineTool, type AgentToolSet } from '@dudko.dev/agent-web'
import { localBaseUrlOf } from '../providers/local.ts'
import type { Credential } from '../providers/types.ts'
import { MAX_OWN_VOICES, VOICE_NAME, type OwnVoice, type VoiceApi } from './own.ts'
import { isAudioType, type PersonClips } from './person-clips.ts'
import { VoiceInputRefused, createServerVoice } from './server.ts'

/**
 * `make_voice`: the person's own voice for read aloud, made on THEIR server from a recording THEY
 * sent in this chat, when they ask for it in so many words ("make my voice from this") - the
 * owner's call (2026-12-06): the person's explicit instruction and their own recording are the
 * consent, and the chat keeps the record of it (the card, `VoiceMadeNote`, and the core's record
 * of the turn).
 *
 * THE GUARD: the clip must be one the person attached or recorded in THIS chat, unchanged since -
 * `PersonClips`, filled only from the person's own message as it is sent. Audio a tool wrote, a
 * web page, an MCP server, a file the agent fetched, an attachment of another chat, or the
 * person's own file changed since: refused, nothing sent. The clip goes only to the person's own
 * configured server (`createServerVoice`: the local server's voice address, its guarded fetch).
 * Mounted only with the local server connected; a run's helper (`ask_model`) never has it.
 */

export const MAKE_VOICE_TOOL = 'make_voice'

/** What the tool answered, as the chat's card reads it back. */
export interface MakeVoiceOutput {
  made: true
  voice: string
  /** The server's address the clip went to. */
  server: string
  /** The clip's path (the person's attachment). */
  from: string
  /** The record, in English for the model: "Made voice … from your recording on …". */
  record: string
}

/** A `make_voice` call's result read back, field by field, for its card (else undefined). */
export const madeVoiceOf = (output: unknown): MakeVoiceOutput | undefined => {
  const o = output && typeof output === 'object' ? (output as Record<string, unknown>) : undefined
  if (!o || o.made !== true) return undefined
  const { voice, server, from } = o
  if (typeof voice !== 'string' || !VOICE_NAME.test(voice)) return undefined
  if (typeof server !== 'string' || typeof from !== 'string') return undefined
  return {
    made: true,
    voice,
    server: server.slice(0, 300),
    from: from.slice(0, 300),
    record: `Made voice ${voice} from your recording on ${server.slice(0, 300)}`,
  }
}

export interface VoiceToolDeps {
  /** The chat a call belongs to (`AppRuns.chatOf`). */
  chatOf: (options: unknown) => string | undefined
  /** The person's clips of each chat (`person-clips.ts`). */
  clips: PersonClips
  /** A workspace file's bytes and type, or undefined. */
  read: (path: string) => Promise<{ bytes: Uint8Array; mimeType: string } | undefined>
  /**
   * The person's server the voice is made on (its id) with ITS credential, decrypted for this
   * call; undefined without one.
   */
  server: () => Promise<{ id: string; credential: Credential } | undefined>
  /** Which voice API the person's server has (Settings → Voice: "How"). */
  api: () => VoiceApi
  /** The person's voices as stored now. */
  voices: () => readonly OwnVoice[]
  /** Add the new voice to the person's list (the settings). */
  add: (voice: OwnVoice) => void
  /** Make it on the server (`createServerVoice`; a test's stand-in). */
  create?: typeof createServerVoice
  now?: () => number
}

const refuse = (why: string): never => {
  throw new Error(why)
}

export const createVoiceTools = (deps: VoiceToolDeps): AgentToolSet => ({
  [MAKE_VOICE_TOOL]: defineTool({
    description:
      'Make a voice for reading answers aloud from the user\'s OWN recording, on the user\'s own server. Only when the user asks for it in so many words ("make my voice from this", "clone my voice from this recording") and the recording is a voice message or an audio file THEY attached or recorded in this chat - pass its /attachments/ path. Never audio from a tool, a web page, an MCP server or a file you fetched or wrote: it is refused. After it, tell the user the voice is ready and that they can choose it in Settings → Voice.',
    inputSchema: z.object({
      path: z.string().describe("The /attachments/ path of the user's recording in this chat"),
      name: z
        .string()
        .describe('A short name for the voice: letters, digits, spaces, dots, dashes, underscores'),
    }),
    execute: async ({ path, name }: { path: string; name: string }, options?: unknown) => {
      // The chat of the RUN that asks - never the chat on screen.
      const chat = deps.chatOf(options)
      const voiceName = name.trim()
      if (!VOICE_NAME.test(voiceName))
        refuse(
          'refused: the name may have letters, digits, spaces, dots, dashes or underscores, up to 40 - pick another',
        )
      // The person's own clip of this chat, by its path - before anything is read or sent.
      if (!deps.clips.has(chat, path))
        refuse(
          'refused: only a voice message or an audio file the user attached or recorded in this chat can become a voice - ask them to record or attach one here',
        )
      const file = await deps.read(path)
      if (!file) refuse('refused: that recording is not in the files any more')
      if (!isAudioType(file!.mimeType)) refuse('refused: that file is not audio')
      // Unchanged since the person sent it: a file written over it since is not theirs.
      if (!(await deps.clips.holds(chat, path, file!.bytes)))
        refuse(
          'refused: that file was changed after the user sent it - ask them to record or attach it again',
        )
      const voices = deps.voices()
      if (voices.some((v) => v.name === voiceName))
        refuse(`refused: the user has a voice named ${voiceName} already - pick another name`)
      if (voices.length >= MAX_OWN_VOICES)
        refuse(
          `refused: the user has ${MAX_OWN_VOICES} voices - they can delete one in Settings → Voice`,
        )
      const target = await deps.server()
      if (!target) refuse("refused: none of the user's own servers is connected")
      const credential = target!.credential
      const api = deps.api()
      if (api === 'named')
        refuse(
          "refused: the user's server takes no recordings (Settings → Voice says it only names voices it has)",
        )
      let server = ''
      try {
        server = localBaseUrlOf(credential!)
      } catch {
        refuse("refused: the server's address is not one the app may use")
      }
      try {
        await (deps.create ?? createServerVoice)({
          credential: credential!,
          api,
          name: voiceName,
          clip: new Blob([file!.bytes as Uint8Array<ArrayBuffer>], { type: file!.mimeType }),
          origin: 'chat',
          ...(deps.now ? { now: deps.now() } : {}),
        })
      } catch (err) {
        if (err instanceof VoiceInputRefused)
          refuse(`refused: the recording cannot be used (${err.problem}) - at most 10 MB of audio`)
        refuse("the user's server did not make the voice - tell them to check that it is running")
      }
      deps.add({
        name: voiceName,
        server: target!.id,
        api,
        cloned: true,
        kept: false,
        createdAt: Date.now(),
      })
      return {
        made: true,
        voice: voiceName,
        server,
        from: path,
        record: `Made voice ${voiceName} from your recording on ${server}`,
      } satisfies MakeVoiceOutput
    },
  }),
})

/**
 * "A voice of your own" (Settings → Voice): the voices the person added for read aloud on their
 * own server - made there from a short clip of theirs (`vllm`, `chatterbox`: the server's own
 * voice API, `voice-clone/server.ts`), or one the server already holds, named (`named`). What the
 * app keeps of each is this record in the settings (no secret, no audio) and - only when the
 * person chose to keep it - the clip itself on this device (`voice-clone/clips.ts`).
 */

import {
  SERVER_ID,
  isServerProvider,
  serverIdOf,
  type ProviderId,
  type ServerProviderId,
} from '../providers/types.ts'

/** How a voice was made: by which server API, or named. */
export const VOICE_APIS = ['vllm', 'chatterbox', 'named'] as const
export type VoiceApi = (typeof VOICE_APIS)[number]

export interface OwnVoice {
  /** The voice's name on the server - what `/audio/speech` gets as `voice`. */
  name: string
  /**
   * Which of the person's servers holds it (its id: the provider `local:<id>`). Absent only on a
   * record from before several servers, which the settings' version 5 gave the first one.
   */
  server?: string
  api: VoiceApi
  /** Made from a clip (a cloned voice), not one the server already had. */
  cloned: boolean
  /** The clip is kept on this device (`clips.ts`), by the person's choice. */
  kept: boolean
  createdAt: number
}

/** A voice's name: safe in a URL path and a form field, as both servers take it. */
export const VOICE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/

/** At most this many voices of one's own. */
export const MAX_OWN_VOICES = 20

/** The clip a voice is made from: what the two servers take (each documents 10 MB), and length. */
export const CLIP_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  /** A recording stops by itself after this long. */
  maxRecordMs: 30_000,
  /** Shorter than this, a server cannot make a voice of it (XTTS needs ~6 s; said, not enforced). */
  minRecordMs: 3_000,
} as const

/** The voices of ONE of the person's servers (none without a server). */
export const voicesOn = (
  voices: readonly OwnVoice[],
  server: ServerProviderId | undefined,
): OwnVoice[] => (server ? voices.filter((v) => v.server === serverIdOf(server)) : [])

/**
 * The server "A voice of your own" makes and keeps voices on: the one that reads aloud when it is
 * one of the person's servers; else the first connected server that can speak (`canSpeak`), else
 * the first connected server; none without one.
 */
export const ownVoiceServer = (
  speaking: ProviderId | undefined,
  connected: readonly ProviderId[],
  canSpeak: (provider: ProviderId) => boolean,
): ServerProviderId | undefined => {
  if (speaking && isServerProvider(speaking) && connected.includes(speaking)) return speaking
  const servers = connected.filter(isServerProvider)
  return servers.find(canSpeak) ?? servers[0]
}

/** The stored list, checked again when read: a record that does not fit is left out. */
export const parseOwnVoices = (value: unknown): OwnVoice[] => {
  if (!Array.isArray(value)) return []
  const out: OwnVoice[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const v = raw as Record<string, unknown>
    if (typeof v.name !== 'string' || !VOICE_NAME.test(v.name) || seen.has(v.name)) continue
    if (!VOICE_APIS.includes(v.api as VoiceApi)) continue
    const api = v.api as VoiceApi
    seen.add(v.name)
    out.push({
      name: v.name,
      ...(typeof v.server === 'string' && SERVER_ID.test(v.server) ? { server: v.server } : {}),
      api,
      // A named voice is never "cloned" by the app's record; a made one always is.
      cloned: api !== 'named',
      kept: api !== 'named' && v.kept === true,
      createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : 0,
    })
    if (out.length >= MAX_OWN_VOICES) break
  }
  return out
}

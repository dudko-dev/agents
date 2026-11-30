// COPIES of a few small, pure values of the core (`@dudko.dev/agent-web`), so that the reducer, the
// file kinds and the media of a chat import nothing of the core at run time. A bundler that keeps
// one export of the core keeps all of its top-level code with it - the AI SDK and zod included -,
// so a chat whose agent is on a SERVER (`createRemoteAgentController`) would carry the whole
// in-browser agent for these few lines. NO imports here. `tests/core-copies.test.ts` holds each
// copy to the core's own value and answers: change both.

/** The core's `REPLAY_NOTE` (`tiers.ts`): what a write that was not run again is answered with. */
export const REPLAY_NOTE_OF_CORE =
  '[not run again: this exact call already succeeded in an earlier attempt at this step, and its effect is in place. Its result then:]'

/** The core's `isReplayedToolOutput`. */
export const isReplayedOutput = (output: unknown): boolean =>
  typeof output === 'string' && output.startsWith(REPLAY_NOTE_OF_CORE)

/** The core's `MEDIA_IMAGE_TYPES` (`tools/media-shared.ts`): the pictures its media tools take. */
export const MEDIA_IMAGE_TYPES_OF_CORE: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** The core's `MEDIA_AUDIO_TYPES`. */
export const MEDIA_AUDIO_TYPES_OF_CORE: Readonly<Record<string, string>> = {
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/aac': 'aac',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
}

/** The core's `isTextMime` (`files/vfs.ts`). */
export const isTextMimeOfCore = (mime: string): boolean =>
  /^text\/|json|xml|yaml|javascript|typescript|svg/.test(mime)

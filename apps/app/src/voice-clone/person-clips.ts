/**
 * The recordings and audio files THE PERSON attached or recorded in a chat - the only clips
 * `make_voice` may make a voice of (`tool.ts`). Filled ONLY from the person's own message as it is
 * sent (`ChatRoute`'s `run`: the composer's attachments of that message, which the model cannot
 * write), each by its chat, its path and the SHA-256 of its bytes as sent. A file a tool, a web
 * page, an MCP server or the agent wrote is never here; one of the person's that was changed since
 * no longer matches its hash. Page memory only: after a reload the person attaches it again.
 */

/** The SHA-256 of some bytes, as hex (WebCrypto; the same in Node's tests). */
export const sha256Hex = async (bytes: Uint8Array): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** An audio file by its type (a recording is `audio/webm` or `audio/mp4`; a file `audio/*`). */
export const isAudioType = (type: string | undefined): boolean =>
  typeof type === 'string' && /^audio\/[\w.+-]+(;.*)?$/i.test(type)

export class PersonClips {
  private readonly clips = new Map<string, string>()

  private key(chat: string, path: string): string {
    return `${chat}\n${path}`
  }

  /** The person sent this clip in this chat (called with the bytes as they were sent). */
  async note(chat: string, path: string, bytes: Uint8Array): Promise<void> {
    if (!chat || !path) return
    this.clips.set(this.key(chat, path), await sha256Hex(bytes))
  }

  /** Whether `bytes` at `path` is a clip the person sent in this chat, unchanged since. */
  async holds(chat: string | undefined, path: string, bytes: Uint8Array): Promise<boolean> {
    if (!chat) return false
    const hash = this.clips.get(this.key(chat, path))
    return hash !== undefined && hash === (await sha256Hex(bytes))
  }

  /** Whether the person sent a clip of that path in this chat (its bytes not checked). */
  has(chat: string | undefined, path: string): boolean {
    return !!chat && this.clips.has(this.key(chat, path))
  }
}

let shared: PersonClips | undefined
/** The page's one registry. */
export const getPersonClips = (): PersonClips => (shared ??= new PersonClips())

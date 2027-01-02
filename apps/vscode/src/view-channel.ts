// The chat view's page and its channel to the host, without `vscode`: `view.ts` wires them to a
// `WebviewView`; the browser test (`e2e/webview.spec.ts`) to a Playwright page - the same code.
import { createHostBridge, type FetchHandler } from './bridge.ts'
import {
  TRANSCRIPT_MAX_CHARS,
  webviewMessageOf,
  type HostMessage,
  type ViewCommand,
  type ClosedQuestion,
  type VoiceInfo,
} from './protocol.ts'
import type { VoiceAudio, VoiceAudioSession } from './native-audio.ts'
import type { SpeechProvider } from './setup-names.ts'
import type { Transcriber } from './transcribe.ts'
import { pickDefaultModel } from './models.ts'
import type { Setup } from './setup.ts'
import type { Speech } from './speech.ts'

/**
 * The page's policy: our scripts (by nonce) and styles, images inline, audio the host sent (read
 * aloud with a provider's voice, played from a `blob:` URL); nothing to connect to.
 */
export const webviewCsp = (cspSource: string, nonce: string): string =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' ${cspSource}`,
    // The element adopts constructed sheets; without them it falls back to a <style>.
    `style-src ${cspSource} 'unsafe-inline'`,
    `img-src ${cspSource} data:`,
    'media-src blob:',
    `font-src ${cspSource}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')

const attr = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The view's HTML: the policy, the stylesheet, one module script. */
export const webviewHtml = (o: {
  cspSource: string
  nonce: string
  scriptUri: string
  styleUri: string
  lang: string
  /** A script before the module (tests only: the stand-in for VS Code's API). */
  preamble?: string
}): string => `<!doctype html>
<html lang="${attr(o.lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${attr(webviewCsp(o.cspSource, o.nonce))}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${attr(o.styleUri)}">
<title>Agent</title>
</head>
<body>
<div id="root"></div>
${o.preamble ? `<script nonce="${attr(o.nonce)}">${o.preamble}</script>\n` : ''}<script type="module" nonce="${attr(o.nonce)}" src="${attr(o.scriptUri)}"></script>
</body>
</html>`

export interface ViewChannelOptions {
  /** The local gateway. */
  handler: FetchHandler
  post: (message: HostMessage) => void
  lang: () => string
  /** The session the view was on (kept per workspace), and its change. */
  session: () => string | undefined
  setSession: (sessionId: string | undefined) => void
  onCommand: (command: ViewCommand) => void
  /** The editor's context now (sent after `init`, and again by `view.ts` on a change). */
  context?: () => Record<string, string>
  /** The quick start, and the settings panel (`setup.ts`). */
  setup?: Setup
  /** The past chats (`chat-store.ts`, through `extension.ts`). */
  chats?: {
    list: () => Promise<HostMessage & { type: 'chats' }>
    /** Bring one back (the gateway's session): its id, or undefined when it is gone. */
    open: (id: string) => Promise<string | undefined>
    remove: (id: string) => Promise<void>
  }
  /** Read aloud with the provider's voice (`speech.ts`). */
  speech?: Speech
  /**
   * Voice in the chat: the microphone and the loudspeaker (`native-audio.ts`), who writes down
   * what is said (`transcribe.ts`), and what the page is told about it. `providers` is asked at
   * each call - the page never names one.
   */
  voice?: {
    audio: VoiceAudio
    transcriber: Transcriber
    info: () => Promise<VoiceInfo>
    speechProvider: () => Promise<SpeechProvider | undefined>
    /**
     * Why the microphone must not be opened now, whatever the page asks (switched off, a workspace
     * that is not trusted); `undefined`: it may.
     */
    refused: () => string | undefined
    /** A quick model's answer to a closed question: an option's id, or nothing (`decide.ts`). */
    decide: (question: ClosedQuestion, signal: AbortSignal) => Promise<string | undefined>
  }
  /** The MCP servers (the panel's section). */
  mcp?: {
    state: () => Promise<HostMessage & { type: 'mcp' }>
    enable: (name: string, enabled: boolean) => Promise<void>
    signIn: (name: string) => Promise<void>
  }
}

/** Pieces of audio one view may have in the making (a reading makes one ahead of the one played). */
export const SPEAKING_MAX = 3

/** A page that has not said for this long that it is alive loses the microphone (ms). */
export const VOICE_SILENT_PAGE_MS = 5000
/**
 * ... and then this long more (ms): when it was the extension host that stood still, the page's
 * words wait in its queue, and the timer that ran out is run before they are read.
 */
export const VOICE_SILENT_GRACE_MS = 250
/** Closed questions one view may have open at once, and ask in any minute. */
export const DECIDING_MAX = 3
export const DECIDING_PER_MINUTE = 60

/** Utterances one view may have being written down at once. */
export const TRANSCRIBING_MAX = 3

/** What `view.ts` gives of a `vscode.WebviewView` (no `vscode` here). */
export interface ViewLike {
  readonly visible: boolean
  onDidChangeVisibility: (run: () => void) => { dispose: () => void }
  onDidDispose: (run: () => void) => unknown
  webview: { onDidReceiveMessage: (run: (raw: unknown) => void) => { dispose: () => void } }
}

/** The channel on its view: what the page says, and the view hidden or gone. */
export const bindView = (
  view: ViewLike,
  channel: ReturnType<typeof createViewChannel>,
  onGone: () => void,
): void => {
  const subs = [
    view.webview.onDidReceiveMessage((raw) => channel.receive(raw)),
    view.onDidChangeVisibility(() => {
      if (!view.visible) channel.hidden()
    }),
  ]
  view.onDidDispose(() => {
    for (const sub of subs) sub.dispose()
    channel.dispose()
    onGone()
  })
}

/** An error in words for the card (never a stack). */
const said = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).slice(0, 300) || 'it failed'

/** One view's channel: every message checked (`webviewMessageOf`), the fetches bridged. */
export const createViewChannel = (o: ViewChannelOptions) => {
  const bridge = createHostBridge(o.handler, o.post)
  /** The page said it is ready (its chat is mounted after `init`); a review asked before waits. */
  let ready = false
  let reviewPending = false
  const setup = o.setup
  /** The pieces being made into audio, by id. */
  const speaking = new Map<string, AbortController>()
  const speak = (id: string, text: string, inVoice = false): void => {
    const speech = o.speech
    if (!speech || speaking.has(id)) return
    if (speaking.size >= SPEAKING_MAX) {
      o.post({ type: 'speech', id, error: 'Too much is being read at once.' })
      return
    }
    const controller = new AbortController()
    speaking.set(id, controller)
    void (async () => {
      if (!inVoice) return speech.speak(text, controller.signal)
      const as = await o.voice?.speechProvider()
      if (!as) throw new Error('No provider is set up to read in voice mode.')
      return speech.speak(text, controller.signal, as)
    })()
      .then(
        ({ audio, mediaType }) => {
          if (controller.signal.aborted) return
          o.post({ type: 'speech', id, audio: Buffer.from(audio).toString('base64'), mediaType })
        },
        (err: unknown) => {
          if (!controller.signal.aborted) o.post({ type: 'speech', id, error: said(err) })
        },
      )
      .finally(() => {
        if (speaking.get(id) === controller) speaking.delete(id)
      })
  }
  /** This view's microphone and loudspeaker, while its voice mode is on. */
  let audio: { id: string; session?: VoiceAudioSession; over?: true } | undefined
  let silentPage: ReturnType<typeof setTimeout> | undefined
  const closeAudio = (): void => {
    const going = audio
    audio = undefined
    clearTimeout(silentPage)
    going?.session?.close()
  }
  /** The page says it is alive; one that stops (hung, crashed, torn down) loses the microphone. */
  const expectPage = (): void => {
    clearTimeout(silentPage)
    silentPage = setTimeout(() => {
      silentPage = setTimeout(closeAudio, VOICE_SILENT_GRACE_MS)
      silentPage.unref?.()
    }, VOICE_SILENT_PAGE_MS)
    silentPage.unref?.()
  }
  const openAudio = (id: string): void => {
    closeAudio()
    const voice = o.voice
    if (!voice) return
    const refused = voice.refused()
    if (refused !== undefined) {
      o.post({
        type: 'voice-state',
        session: id,
        state: 'failed',
        kind: 'unavailable',
        error: refused,
      })
      return
    }
    // The outcome may be told before `open` returns.
    const going: NonNullable<typeof audio> = { id }
    audio = going
    const session = voice.audio.open({
      frame: (pcm) =>
        o.post({
          type: 'voice-frame',
          session: id,
          pcm: Buffer.from(pcm).toString('base64'),
        }),
      state: (state) => {
        if (state.state === 'stopped' || state.state === 'failed') {
          going.over = true
          if (audio === going) {
            audio = undefined
            clearTimeout(silentPage)
          }
        }
        o.post({ type: 'voice-state', session: id, ...state })
        // The module could not be loaded, as the first use showed: the page is told so.
        if (state.state === 'failed' && state.kind === 'unavailable') postVoice()
      },
      position: (clip, playedMs, queuedMs) =>
        o.post({ type: 'voice-position', session: id, clip, playedMs, queuedMs }),
    })
    if (going.over) return
    going.session = session
    expectPage()
  }
  /** The closed questions being answered, by id, and when those of the last minute were asked. */
  const deciding = new Map<string, AbortController>()
  let decided: number[] = []
  const decide = (id: string, question: ClosedQuestion): void => {
    const voice = o.voice
    if (!voice || deciding.has(id)) return
    const now = Date.now()
    decided = decided.filter((at) => now - at < 60_000)
    // Only for what this view's open microphone heard.
    if (!audio || deciding.size >= DECIDING_MAX || decided.length >= DECIDING_PER_MINUTE) {
      o.post({ type: 'voice-decided', id })
      return
    }
    decided.push(now)
    const controller = new AbortController()
    deciding.set(id, controller)
    void voice
      .decide(question, controller.signal)
      .catch(() => undefined)
      .then((choice) => {
        deciding.delete(id)
        if (controller.signal.aborted) return
        const known = question.options.some((option) => option.id === choice)
        o.post({ type: 'voice-decided', id, ...(known && choice ? { choice } : {}) })
      })
  }
  /** The utterances being written down, by id. */
  const hearing = new Map<string, AbortController>()
  const transcribe = (id: string, audioBase64: string, lang?: string): void => {
    const voice = o.voice
    if (!voice || hearing.has(id)) return
    if (hearing.size >= TRANSCRIBING_MAX) {
      o.post({ type: 'transcript', id, error: 'Too much is being written down at once.' })
      return
    }
    const controller = new AbortController()
    hearing.set(id, controller)
    void voice.transcriber
      .transcribe(Buffer.from(audioBase64, 'base64'), {
        ...(lang ? { lang } : {}),
        signal: controller.signal,
      })
      .then(
        (text) => {
          if (controller.signal.aborted) return
          o.post({
            type: 'transcript',
            id,
            text: text.replace(/\0/g, '').slice(0, TRANSCRIPT_MAX_CHARS),
          })
        },
        (err: unknown) => {
          if (!controller.signal.aborted) o.post({ type: 'transcript', id, error: said(err) })
        },
      )
      .finally(() => {
        if (hearing.get(id) === controller) hearing.delete(id)
      })
  }
  const postVoice = (): void => {
    void o.voice?.info().then(
      (info) => o.post({ type: 'voice', ...info }),
      () => {},
    )
  }
  /** The setup as it is now, to the view. */
  const postSetup = async () => {
    if (!setup) return
    try {
      o.post({ type: 'setup', state: await setup.state() })
    } catch {
      /* the view shows what it had */
    }
  }
  const onSetup = async (
    message: Exclude<ReturnType<typeof webviewMessageOf>, undefined>,
  ): Promise<void> => {
    if (!setup) return
    switch (message.type) {
      case 'setup-key': {
        const r = await setup.saveKey(message.provider, message.key, message.baseUrl)
        o.post({ type: 'setup-result', action: 'key', ...r })
        break
      }
      case 'remove-key':
        await setup.removeKey(message.provider)
        o.post({ type: 'setup-result', action: 'remove-key', ok: true })
        break
      case 'list-models': {
        try {
          const models = await setup.models(message.provider, message.fresh === true)
          const suggested = pickDefaultModel(message.provider, models)?.id
          o.post({
            type: 'models',
            provider: message.provider,
            models: models.map((m) => ({ id: m.id, label: m.label })),
            ...(suggested ? { suggested } : {}),
          })
        } catch (err) {
          o.post({ type: 'models', provider: message.provider, models: [], error: said(err) })
        }
        return
      }
      case 'set-model': {
        const r = await setup.setModel(message.role, message.provider, message.model)
        o.post({ type: 'setup-result', action: 'model', ...r })
        break
      }
      case 'set-pref': {
        const r = await setup.setPref(message.key, message.value)
        o.post({ type: 'setup-result', action: 'pref', ...r })
        break
      }
      default:
        return
    }
    await postSetup()
  }
  const postChats = () => {
    void o.chats?.list().then(o.post, () => {})
  }
  return {
    /** "Agent: Review Changes": the chat sends `/review` - now, or once the page is ready. */
    review: () => {
      if (ready) o.post({ type: 'review' })
      else reviewPending = true
    },
    /** The settings or the keys changed elsewhere: the view shows them. */
    refreshSetup: () => {
      void postSetup()
      if (audio && o.voice?.refused() !== undefined) closeAudio()
      postVoice()
      if (o.mcp) void o.mcp.state().then(o.post, () => {})
    },
    /** A turn ended: the list of chats shows it. */
    refreshChats: () => {
      postChats()
    },
    receive: (raw: unknown): void => {
      const message = webviewMessageOf(raw)
      if (!message) return
      switch (message.type) {
        case 'ready': {
          const sessionId = o.session()
          o.post({ type: 'init', lang: o.lang(), ...(sessionId ? { sessionId } : {}) })
          if (o.context) o.post({ type: 'context', context: o.context() })
          void postSetup()
          postVoice()
          postChats()
          if (o.mcp) void o.mcp.state().then(o.post, () => {})
          // A page that loaded again has no voice mode going.
          closeAudio()
          ready = true
          if (reviewPending) {
            reviewPending = false
            o.post({ type: 'review' })
          }
          return
        }
        case 'list-chats':
          postChats()
          return
        case 'open-chat':
          void o.chats?.open(message.id).then(
            (id) => {
              if (!id) return
              o.setSession(id)
              o.post({ type: 'open-chat', sessionId: id })
            },
            () => {},
          )
          return
        case 'delete-chat':
          void o.chats?.remove(message.id).then(postChats, () => {})
          return
        case 'mcp-enable':
        case 'mcp-sign-in':
          if (o.mcp) {
            const mcp = o.mcp
            void (
              message.type === 'mcp-enable'
                ? mcp.enable(message.name, message.enabled)
                : mcp.signIn(message.name)
            )
              .catch(() => {})
              .then(async () => o.post(await mcp.state()))
          }
          return
        case 'setup-key':
        case 'remove-key':
        case 'list-models':
        case 'set-model':
        case 'set-pref':
          void onSetup(message).catch((err: unknown) =>
            o.post({ type: 'setup-result', action: 'key', ok: false, error: said(err) }),
          )
          return
        case 'speak':
          speak(message.id, message.text, message.voice === true)
          return
        case 'voice-open':
          openAudio(message.session)
          return
        // What is about another session than the one going is not taken.
        case 'voice-alive':
          if (audio?.id === message.session) expectPage()
          return
        case 'voice-close':
          if (audio?.id === message.session) closeAudio()
          return
        case 'voice-play':
          if (audio?.id === message.session)
            audio.session?.play(message.clip, Buffer.from(message.pcm, 'base64'), message.rate)
          return
        case 'voice-silence':
          if (audio?.id === message.session) audio.session?.silence(message.fadeMs)
          return
        case 'voice-decide':
          decide(message.id, message)
          return
        case 'voice-decide-cancel':
          deciding.get(message.id)?.abort()
          return
        case 'transcribe':
          transcribe(message.id, message.audio, message.lang)
          return
        case 'transcribe-cancel':
          hearing.get(message.id)?.abort()
          return
        case 'speak-cancel':
          // The slot is freed when the call settles, not here: a page that cancels at once would
          // otherwise start calls without end.
          speaking.get(message.id)?.abort()
          return
        case 'session':
          o.setSession(message.sessionId ?? undefined)
          return
        case 'command':
          o.onCommand(message.command)
          return
        default:
          bridge.receive(message)
      }
    },
    /** Nobody sees the view: its page is torn down with its timers, and no voice mode goes on. */
    hidden: closeAudio,
    dispose: (): void => {
      for (const controller of speaking.values()) controller.abort()
      speaking.clear()
      for (const controller of hearing.values()) controller.abort()
      hearing.clear()
      for (const controller of deciding.values()) controller.abort()
      // The view is gone: the microphone with it.
      closeAudio()
      bridge.dispose()
    },
  }
}

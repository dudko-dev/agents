import type { OpenAIRealtimeSocket } from '../../dist/voice-session.js'
import { fakeSound } from './sound.ts'
import type { fakeClock } from './voice.ts'

/** One item of the conversation, as the model knows it. */
interface FakeItem {
  id: string
  type: string
  role?: string
  /** What the model knows of it: words, or the sound of them. */
  text?: string
  /** The sound of an answer, in ms. */
  ms?: number
  call_id?: string
  output?: string
}

interface FakeResponse {
  id: string
  /** What the client asked for. */
  request: Record<string, any>
  /** The conversation it is made with. */
  context: FakeItem[]
  item?: FakeItem
  over: boolean
}

const PREFIX_MS = 300

/**
 * A server at the other end of every socket the transport opens, driven by the test. It keeps the
 * conversation and refuses what OpenAI refuses: a second answer at a time, a cancel of nothing, a
 * truncation of sound it never sent, an item it does not have.
 */
export const fakeRealtime = (clock: ReturnType<typeof fakeClock>) => {
  const sockets: FakeSocket[] = []
  /** Refuse the next connections with these. */
  const refusals: ({ close: number; reason?: string } | { type: string; message: string })[] = []
  /** What the server sent as `error`. */
  const errors: Record<string, any>[] = []
  let ids = 0

  class FakeSocket implements OpenAIRealtimeSocket {
    onopen: ((event: never) => void) | null = null
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: ((event: never) => void) | null = null
    onclose: ((event: { code: number; reason: string }) => void) | null = null
    readonly sent: Record<string, any>[] = []
    readonly url: string
    readonly protocols: string[]
    closed: number | undefined
    audioMs = 0
    items: FakeItem[] = []
    responses: FakeResponse[] = []
    /** How long the server takes to begin an answer: 0 is the next microtask. */
    lagMs = 0
    speech: string | undefined

    constructor(url: string, protocols: string[]) {
      this.url = url
      this.protocols = protocols
      sockets.push(this)
      void Promise.resolve().then(() => {
        const refusal = refusals.shift()
        if (refusal && 'close' in refusal) return this.drop(refusal.close, refusal.reason)
        this.onopen?.({} as never)
        if (!refusal) return this.say({ type: 'session.created', session: {} })
        this.say({ type: 'error', error: refusal })
        this.drop(3000)
      })
    }
    say(event: object) {
      this.onmessage?.({ data: JSON.stringify({ event_id: `event-${++ids}`, ...event }) })
    }
    drop(code: number, reason = '') {
      this.onerror?.({} as never)
      this.onclose?.({ code, reason })
    }
    close(code?: number) {
      this.closed = code ?? 1005
    }
    refuse(event: Record<string, any>, code: string) {
      const error = { type: 'invalid_request_error', code, message: code, event_id: event.event_id }
      errors.push(error)
      this.say({ type: 'error', error })
    }

    send(data: string) {
      const event = JSON.parse(data) as Record<string, any>
      this.sent.push(event)
      // Nothing is answered within the call that sent it.
      void Promise.resolve().then(() => this.take(event))
    }
    take(event: Record<string, any>) {
      switch (event.type) {
        case 'session.update':
          return this.say({ type: 'session.updated', session: event.session })
        case 'input_audio_buffer.append':
          this.audioMs += atob(event.audio).length / 48
          return
        case 'conversation.item.create': {
          const { item } = event
          if (item.role === 'assistant' && item.content[0].type !== 'output_text')
            return this.refuse(event, 'invalid_value')
          if (
            item.type === 'function_call_output' &&
            !this.items.some((i) => i.type === 'function_call' && i.call_id === item.call_id)
          )
            return this.refuse(event, 'invalid_call_id')
          this.items.push({
            ...item,
            id: `item-${++ids}`,
            ...(item.content && { text: item.content[0].text }),
          })
          return
        }
        case 'conversation.item.delete':
          if (!this.items.some((i) => i.id === event.item_id))
            return this.refuse(event, 'item_delete_invalid_item_id')
          this.items = this.items.filter((i) => i.id !== event.item_id)
          return
        case 'conversation.item.truncate': {
          const item = this.items.find((i) => i.id === event.item_id)
          if (!item || event.audio_end_ms > item.ms!)
            return this.refuse(event, 'invalid_truncation')
          item.text = `${event.audio_end_ms} ms of: ${item.text}`
          return
        }
        case 'response.cancel': {
          const response = this.responses.find((r) => r.id === event.response_id && !r.over)
          if (!response) return this.refuse(event, 'response_cancel_not_active')
          return this.finish(response, 'cancelled')
        }
        case 'response.create': {
          const aside = event.response.conversation === 'none'
          if (!aside && this.answering)
            return this.refuse(event, 'conversation_already_has_active_response')
          const response: FakeResponse = {
            id: `response-${++ids}`,
            request: event.response,
            context: [],
            over: false,
          }
          this.responses.push(response)
          const begin = () => {
            response.context = structuredClone(aside ? event.response.input : this.items)
            this.say({
              type: 'response.created',
              response: {
                id: response.id,
                status: 'in_progress',
                metadata: event.response.metadata,
              },
            })
          }
          if (this.lagMs) clock.setTimer(begin, this.lagMs)
          else begin()
        }
      }
    }

    get setup() {
      return this.sent[0].session
    }
    /** How much of the sound it was sent was not silence, in ms. */
    get loudMs() {
      return this.of('input_audio_buffer.append')
        .map((m) => Buffer.from(m.audio, 'base64'))
        .filter((bytes) => bytes.some((b) => b !== 0))
        .reduce((ms, bytes) => ms + bytes.length / 2 / 24, 0)
    }
    /** What was sent besides the setup and the microphone's sound. */
    get messages() {
      return this.sent.slice(1).filter((m) => m.type !== 'input_audio_buffer.append')
    }
    of(type: string) {
      return this.sent.filter((m) => m.type === type)
    }
    get answering() {
      return this.responses.find((r) => !r.over && r.request.conversation !== 'none')
    }
    get reading() {
      return this.responses.find((r) => !r.over && r.request.conversation === 'none')
    }

    // The person.
    start(agoMs = 0) {
      this.speech = `speech-${++ids}`
      this.say({
        type: 'input_audio_buffer.speech_started',
        audio_start_ms: Math.max(0, Math.round(this.audioMs - agoMs - PREFIX_MS)),
        item_id: this.speech,
      })
    }
    /** The end of speech; its words come later, with `words`. */
    stop() {
      const item_id = this.speech!
      this.say({ type: 'input_audio_buffer.speech_stopped', audio_end_ms: this.audioMs, item_id })
      this.say({ type: 'input_audio_buffer.committed', item_id })
      this.items.push({ id: item_id, type: 'message', role: 'user', text: '(sound)' })
      return item_id
    }
    words(item_id: string, transcript: string) {
      const item = this.items.find((i) => i.id === item_id)
      if (item) item.text = transcript
      const type = 'conversation.item.input_audio_transcription'
      // OpenAI's own words come in pieces, and as a whole at the end.
      for (const delta of transcript.match(/\S+\s*/g) ?? [])
        this.say({ type: `${type}.delta`, item_id, delta })
      this.say({ type: `${type}.completed`, item_id, transcript })
    }
    end(text: string) {
      this.words(this.stop(), text)
    }

    // The model; `on` is the answer under way, or what is being read.
    speak(text: string, ms: number, on = this.answering, loud = true) {
      if (!on) throw new Error('Nobody asked the model to answer')
      if (!on.item) {
        on.item = { id: `answer-${++ids}`, type: 'message', role: 'assistant', text: '', ms: 0 }
        if (on.request.conversation !== 'none') this.items.push(on.item)
      }
      on.item.text += text
      on.item.ms! += ms
      const about = { response_id: on.id, item_id: on.item.id, output_index: 0, content_index: 0 }
      if (text) this.say({ type: 'response.output_audio_transcript.delta', ...about, delta: text })
      const bytes = Buffer.from(new Int16Array(ms * 24).fill(loud ? 9000 : 0).buffer)
      // In two pieces cut in the middle of a sample.
      const cut = 4801 < bytes.length ? 4801 : bytes.length
      for (const piece of [bytes.subarray(0, cut), bytes.subarray(cut)])
        if (piece.length)
          this.say({
            type: 'response.output_audio.delta',
            ...about,
            delta: piece.toString('base64'),
          })
    }
    /** The end of one message; the answer goes on with something else. */
    endItem(on = this.answering!, status = 'completed') {
      const { item } = on
      on.item = undefined
      if (item)
        this.say({
          type: 'response.output_item.done',
          response_id: on.id,
          item: { ...item, status },
        })
    }
    call(call_id: string, name: string, args: unknown = {}, on = this.answering!) {
      this.endItem(on)
      const item = {
        id: `call-${++ids}`,
        type: 'function_call',
        status: 'completed',
        call_id,
        name,
        arguments: typeof args === 'string' ? args : JSON.stringify(args),
      }
      this.items.push(item)
      this.say({ type: 'response.output_item.done', response_id: on.id, item })
    }
    finish(on: FakeResponse, status: string, status_details: object | null = null) {
      this.endItem(on, status === 'completed' ? status : 'incomplete')
      on.over = true
      this.say({
        type: 'response.done',
        response: { id: on.id, status, status_details, metadata: on.request.metadata },
      })
    }
    done(on = this.answering!) {
      this.finish(on, 'completed')
    }
    /** What the model knows, in words. */
    get memory() {
      return this.items.map((i) => i.text ?? i.output ?? i.call_id)
    }
  }

  return { WebSocket: FakeSocket, sockets, refusals, errors, ...fakeSound(clock, 960) }
}

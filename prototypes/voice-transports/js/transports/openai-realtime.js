import {
  INSTRUCTIONS,
  micChunk64,
  openaiCall,
  openaiSecret,
  openaiSocket,
  parse,
  TASK_TOOL,
} from '../providers.js'
import { fromBase64, PcmJoiner } from '../util.js'
import { Transport } from './base.js'

const PCM = { type: 'audio/pcm', rate: 24000 }

export function openaiSession({ model, transport, vad, transcribe, silenceMs }) {
  const ws = transport === 'ws'
  const turn_detection = {
    type: vad,
    create_response: true,
    interrupt_response: true,
    ...(vad === 'server_vad' && silenceMs && { silence_duration_ms: silenceMs }),
  }
  const hint = transcribe === 'gpt-transcribe' ? { languages: ['ru'] } : { language: 'ru' }
  return {
    type: 'realtime',
    model,
    instructions: INSTRUCTIONS,
    output_modalities: ['audio'],
    audio: {
      input: {
        ...(ws && { format: PCM }),
        transcription: { model: transcribe, ...hint },
        turn_detection,
      },
      output: { voice: 'marin', ...(ws && { format: PCM }) },
    },
    tools: [{ type: 'function', ...TASK_TOOL }],
    tool_choice: 'auto',
  }
}

/** The WebRTC handshake, shared with the access check. `track` may be null (nothing is sent). */
export async function openaiPeer({ secret, key, session, track, onTrack }) {
  const pc = new RTCPeerConnection()
  try {
    if (onTrack) pc.ontrack = ({ streams }) => onTrack(streams[0])
    if (track) pc.addTrack(track)
    else pc.addTransceiver('audio', { direction: 'recvonly' })
    const channel = pc.createDataChannel('oai-events')
    await pc.setLocalDescription(await pc.createOffer())
    const sdp = await openaiCall({ secret, key, session, sdp: pc.localDescription.sdp })
    await pc.setRemoteDescription({ type: 'answer', sdp })
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`WebRTC did not connect in 15 s (ICE: ${pc.iceConnectionState})`)),
        15000,
      )
      channel.onopen = () => (clearTimeout(timer), resolve())
      pc.onconnectionstatechange = () => {
        if (pc.connectionState !== 'failed') return
        clearTimeout(timer)
        reject(new Error('WebRTC: the connection failed after the SDP answer (UDP blocked?)'))
      }
    })
    return { pc, channel }
  } catch (e) {
    pc.close()
    throw e
  }
}

export class OpenAIRealtime extends Transport {
  static pcmRate = 24000

  async connect() {
    const session = openaiSession(this.options)
    const key = this.keys.openai
    let secret
    if (this.options.auth === 'secret') {
      secret = await this.step('Mint a client secret with the standard key', () =>
        openaiSecret(key, session),
      )
      this.host.secrets.add(secret)
    }
    this.active = false // a response is being generated
    this.wanted = false // a response to ask for as soon as it is not
    if (this.options.transport === 'webrtc') await this.#webrtc({ secret, key, session })
    else await this.#socket({ secret, key, session })
  }

  async #webrtc(credentials) {
    const { audio } = this.host
    const { pc, channel } = await this.step('WebRTC: SDP exchange, data channel open', () =>
      openaiPeer({
        ...credentials,
        track: audio.stream.getAudioTracks()[0],
        onTrack: (stream) => audio.attachRemote(stream),
      }),
    )
    Object.assign(this, {
      pc,
      send: (m) => channel.readyState === 'open' && channel.send(JSON.stringify(m)),
    })
    channel.onmessage = ({ data }) => this.#receive(parse(data))
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) {
        this.lost('OpenAI WebRTC', { code: pc.connectionState, reason: '' })
      }
    }
  }

  async #socket({ secret, key, session }) {
    const { ws } = await this.step('WebSocket, session.created', () =>
      openaiSocket({ credential: secret ?? key, model: this.options.model }),
    )
    this.ws = ws
    this.send = (m) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m))
    this.joiner = new PcmJoiner()
    ws.onmessage = ({ data }) => this.#receive(parse(data))
    ws.onclose = (e) => this.lost('OpenAI Realtime', e)
    if (!secret) this.send({ type: 'session.update', session })
  }

  mic(chunk) {
    if (this.ws) this.send?.({ type: 'input_audio_buffer.append', audio: micChunk64(chunk) })
  }

  say(text) {
    const content = [{ type: 'input_text', text }]
    this.send({
      type: 'conversation.item.create',
      item: { type: 'message', role: 'user', content },
    })
    this.#respond()
  }

  #respond() {
    if (this.active) this.wanted = true
    else this.send({ type: 'response.create' })
  }

  #receive(m) {
    const { run, audio, log, now } = this.host
    switch (m.type) {
      case 'response.created':
        this.active = true
        break
      case 'response.done':
        this.active = false
        if (m.response?.status === 'failed') {
          this.fail('OpenAI response', JSON.stringify(m.response.status_details))
        }
        if (this.wanted) {
          this.wanted = false
          this.send({ type: 'response.create' })
        }
        break
      case 'response.output_audio.delta': // WebSocket only
        this.item = m.item_id
        audio.player.enqueue(this.joiner.push(fromBase64(m.delta)), { tag: m.item_id })
        break
      case 'response.output_audio_transcript.delta':
        run.agentText(m.delta)
        break
      case 'conversation.item.input_audio_transcription.completed':
        run.userText(m.transcript)
        break
      case 'conversation.item.input_audio_transcription.failed':
        this.fail('OpenAI input transcription', JSON.stringify(m.error))
        break
      case 'input_audio_buffer.speech_started':
        // Over WebRTC the server clears its own buffer; over a WebSocket the page must stop the
        // sound and say how much of the answer was heard.
        if (run.agentTalking(now()) && this.ws) {
          const heard = audio.player.playedMs(this.item)
          audio.player.stop()
          if (this.item && heard > 0) {
            this.send({
              type: 'conversation.item.truncate',
              item_id: this.item,
              content_index: 0,
              audio_end_ms: heard,
            })
          }
        }
        this.interrupted('server')
        break
      case 'response.output_item.done':
        if (m.item?.type === 'function_call') this.#task(m.item)
        break
      case 'error':
        this.fail('OpenAI Realtime', JSON.stringify(m.error))
        break
      case 'output_audio_buffer.cleared':
        log.info('OpenAI: output_audio_buffer.cleared')
        break
    }
  }

  #task({ call_id, name, arguments: text }) {
    let args = {}
    try {
      args = JSON.parse(text || '{}')
    } catch {
      this.host.log.error('OpenAI: the function arguments are not JSON', text)
    }
    this.runTask({ id: call_id, name, args }, (result) => {
      const output = JSON.stringify(result)
      this.send({
        type: 'conversation.item.create',
        item: { type: 'function_call_output', call_id, output },
      })
      this.#respond()
    })
  }

  close() {
    super.close()
    this.ws?.close(1000)
    this.pc?.close()
  }
}

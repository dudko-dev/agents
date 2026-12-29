import {
  googleLiveUrl,
  googleToken,
  INSTRUCTIONS,
  micChunk64,
  openSocket,
  parse,
  TASK_TOOL,
} from '../providers.js'
import { fromBase64, PcmJoiner } from '../util.js'
import { Transport } from './base.js'

export function geminiSetup({ model, silenceMs }) {
  return {
    model: `models/${model}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { languageCode: 'ru-RU' }, // left out, the voice is conditioned to en-US
    },
    systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
    tools: [{ functionDeclarations: [{ ...TASK_TOOL, behavior: 'NON_BLOCKING' }] }],
    inputAudioTranscription: { languageCodes: ['ru-RU'] },
    outputAudioTranscription: {},
    ...(silenceMs && {
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: silenceMs } },
    }),
  }
}

export const openGemini = (credential, options) =>
  openSocket('Gemini Live WebSocket', googleLiveUrl(credential), {
    first: { setup: geminiSetup(options) },
    ready: (m) => 'setupComplete' in m,
    failed: (m) => 'error' in m,
  })

export class GeminiLive extends Transport {
  static pcmRate = 16000

  async connect() {
    const credential = { key: this.keys.google }
    if (this.options.auth === 'token') {
      const token = await this.step('Mint an ephemeral token with the key', () =>
        googleToken(this.keys.google),
      )
      credential.token = this.host.secrets.add(token)
    }
    const { ws } = await this.step('WebSocket, setup, setupComplete', () =>
      openGemini(credential, this.options),
    )
    this.ws = ws
    this.joiner = new PcmJoiner()
    ws.onmessage = ({ data }) => this.#receive(parse(data))
    ws.onclose = (e) => this.lost('Gemini Live', e)
  }

  #send(message) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message))
  }

  mic(chunk) {
    this.#send({
      realtimeInput: { audio: { data: micChunk64(chunk), mimeType: 'audio/pcm;rate=16000' } },
    })
  }

  say(text) {
    this.#send({ realtimeInput: { text } })
  }

  #receive(m) {
    const { run, audio, log } = this.host
    const content = m.serverContent
    if (content?.interrupted) {
      audio.player.stop()
      this.interrupted('server')
    }
    if (content?.inputTranscription?.text) {
      run.userText(content.inputTranscription.text, { append: true })
    }
    if (content?.outputTranscription?.text) run.agentText(content.outputTranscription.text)
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) {
        audio.player.enqueue(this.joiner.push(fromBase64(part.inlineData.data)))
      }
    }
    for (const call of m.toolCall?.functionCalls ?? []) {
      this.runTask(call, (result) =>
        this.#send({
          toolResponse: {
            functionResponses: [
              { id: call.id, name: call.name, response: { result }, scheduling: 'WHEN_IDLE' },
            ],
          },
        }),
      )
    }
    for (const id of m.toolCallCancellation?.ids ?? []) {
      log.info('Gemini cancelled the running call')
      this.cancelTask(id)
    }
    if (m.goAway) log.info('Gemini: GoAway', m.goAway)
    if (m.error) this.fail('Gemini Live', JSON.stringify(m.error))
  }

  close() {
    super.close()
    this.ws?.close(1000)
  }
}

// Small pure helpers: PCM, base64, SSE, sentences.

export const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, ms)
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })

export function toBase64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

export const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export const pcmBytes = (int16) => new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength)

export function concatInt16(parts) {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** A stream of bytes as whole 16-bit samples: a chunk may end in the middle of one. */
export class PcmJoiner {
  constructor() {
    this.rest = new Uint8Array(0)
  }
  push(bytes) {
    const all = new Uint8Array(this.rest.length + bytes.length)
    all.set(this.rest)
    all.set(bytes, this.rest.length)
    const even = all.length & ~1
    this.rest = all.slice(even)
    return new Int16Array(all.buffer, 0, even / 2)
  }
}

export function wav(int16, rate) {
  const b = new ArrayBuffer(44 + int16.byteLength)
  const v = new DataView(b)
  const text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  v.setUint32(4, 36 + int16.byteLength, true)
  text(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  text(36, 'data')
  v.setUint32(40, int16.byteLength, true)
  new Int16Array(b, 44).set(int16)
  return new Uint8Array(b)
}

/** The JSON of each `data:` event of a fetch Response. */
export async function* sse(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += done ? '\n\n' : value
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop()
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('\n')
        if (data && data !== '[DONE]') yield JSON.parse(data)
      }
      if (done) return
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

/** Text deltas in, whole sentences out: synthesis starts on the first one. */
export class SentenceSplitter {
  constructor() {
    this.buffer = ''
  }
  push(delta) {
    this.buffer += delta
    const out = []
    // The end of a sentence is known only once something follows it ("3.5", "т.е." are not ends).
    const end = /[.!?…]+["»”)]*\s+|\n+/g
    let from = 0
    for (let m; (m = end.exec(this.buffer));) {
      const sentence = this.buffer.slice(from, m.index + m[0].length).trim()
      if (/^\d+\.$/.test(sentence) || /(^|\s)(т|г|ул|им|др|стр)\.$/i.test(sentence)) continue
      if (/[\p{L}\p{N}]/u.test(sentence)) {
        out.push(sentence)
        from = m.index + m[0].length
      }
    }
    this.buffer = this.buffer.slice(from)
    return out
  }
  flush() {
    const rest = this.buffer.trim()
    this.buffer = ''
    return /[\p{L}\p{N}]/u.test(rest) ? [rest] : []
  }
}

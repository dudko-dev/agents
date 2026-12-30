// The run log. Everything written goes through `redact`, so a key can reach neither the page's log
// nor the exported file, even when a provider's error text repeats it.

const MASK = '[redacted]'
// Keys and tokens by shape, for what was never registered (a provider's error often quotes a
// half-masked key: "Incorrect API key provided: sk-ab***yz").
const SHAPES = [
  /\b(sk|ek|rk)[-_][\w*.-]{4,}/g,
  /\bAIza[\w*-]{4,}/g,
  /\bAQ\.[\w*-]{8,}/g,
  /auth_tokens\/[\w-]+/g,
  /\bsutkn_[\w-]+/g,
]

export class Secrets {
  #values = new Set()
  add(value) {
    const v = value?.trim()
    if (v) this.#values.add(v)
    return v
  }
  redact(text) {
    let out = String(text)
    for (const v of [...this.#values].sort((a, b) => b.length - a.length)) {
      for (const form of new Set([v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1)])) {
        out = out.replaceAll(form, MASK)
      }
    }
    for (const shape of SHAPES) out = out.replace(shape, MASK)
    return out
  }
  isIn(text) {
    return [...this.#values].some((v) => text.includes(v) || text.includes(encodeURIComponent(v)))
  }
}

export class Log {
  constructor(secrets, onEntry = () => {}) {
    this.secrets = secrets
    this.onEntry = onEntry
    this.entries = []
  }
  add(level, message, detail) {
    const entry = { at: new Date().toISOString(), level, message: this.secrets.redact(message) }
    if (detail !== undefined) {
      const text = typeof detail === 'string' ? detail : JSON.stringify(detail)
      entry.detail = this.secrets.redact(text)
    }
    this.entries.push(entry)
    this.onEntry(entry)
    return entry
  }
  info(message, detail) {
    return this.add('info', message, detail)
  }
  error(message, detail) {
    return this.add('error', message, detail)
  }
}

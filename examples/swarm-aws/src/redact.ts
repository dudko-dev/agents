// What reaches Cloud Logging. A provider's error text, a tool's failure and the core's own warnings
// can carry what a model said or a tool returned - and, now and then, a credential. So every log
// line written through `safeLogger` keeps its message and its fields, but each string in it is
// redacted (bearer tokens, API keys, `key=...` / `"token": "..."` pairs, long secret-looking runs)
// and clipped to LOG_TEXT_MAX_CHARS: enough to see what went wrong, not a transcript. Ids, codes
// and numbers pass as they are (examples/swarm logs these texts verbatim; this is stricter).
import type { ILogger } from 'swarm-shared'

export const LOG_TEXT_MAX_CHARS = 300

const PATTERNS: [RegExp, string][] = [
  // Authorization: Bearer <token>, Basic <...>
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  // Well-known key shapes: sk-..., sk-ant-..., AIza..., ghp_..., xox?-...
  [/\b(sk|rk|pk)-[A-Za-z0-9_-]{8,}/g, '[redacted-key]'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '[redacted-key]'],
  [/\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{16,}/g, '[redacted-key]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[redacted-key]'],
  // key=value / "key": "value" for secret-sounding keys
  [
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|authorization|x-api-key)(["']?\s*[:=]\s*["']?)[^\s"',;}&]+/gi,
    '$1$2[redacted]',
  ],
  // A long run of key-like characters (a JWT, a random token) on its own.
  [/\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted-jwt]'],
  [/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{40,}\b/g, '[redacted]'],
]

export const redact = (text: string): string =>
  PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text)

export const safeText = (text: string, max = LOG_TEXT_MAX_CHARS): string => clip(redact(text), max)

// The fields that carry text from outside (an error, a reason, a message): redacted and clipped.
// Every other field is an id, a code, a number - kept as it is (a string only clipped).
const TEXT_FIELDS = /^(error|message|reason|detail|cause|text)$/i

const clip = (text: string, max = LOG_TEXT_MAX_CHARS): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

const safeValue = (key: string, v: unknown, depth = 0): unknown => {
  if (typeof v === 'string') return TEXT_FIELDS.test(key) ? safeText(v) : clip(v)
  if (depth > 3 || v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => safeValue(key, x, depth + 1))
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, safeValue(k, x, depth + 1)]))
}

export const safeLogger = (log: ILogger): ILogger => {
  const wrap =
    (level: keyof ILogger) =>
    (message: string, fields?: Record<string, unknown>): void =>
      log[level](
        safeText(message),
        fields ? (safeValue('', fields) as Record<string, unknown>) : undefined,
      )
  return { debug: wrap('debug'), info: wrap('info'), warn: wrap('warn'), error: wrap('error') }
}

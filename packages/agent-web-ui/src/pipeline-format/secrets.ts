// What a definition must never hold: a secret VALUE. A document is stored, versioned, exported and
// shown in an editor - a key pasted into a node's instructions or settings would be everywhere. A
// node names the secrets it may use (`secrets: ["GITHUB_TOKEN"]`, or `{ "$secret": "NAME" }` in
// its settings) and the executor's secrets store resolves the names at run time.
//
// The check is a heuristic, deliberately on the strict side: the known key shapes of the common
// providers, private keys, JWTs, bearer / basic credentials, `key=value` pairs whose key sounds
// secret, and long random-looking runs. A false positive costs a rewording; a false negative a
// leaked key. It is LINEAR in the text (no backtracking construct: every pattern is a run of one
// class after a literal prefix) and reads at most SECRET_SCAN_MAX_CHARS characters of a string.
// No imports.

/** How much of one string is scanned (a definition's strings are bounded far below it anyway). */
export const SECRET_SCAN_MAX_CHARS = 100_000

/** What kind of secret a value looks like - said in the issue, never the value itself. */
export type SecretKind =
  'api-key' | 'private-key' | 'jwt' | 'credential' | 'assignment' | 'random-token'

const PATTERNS: [SecretKind, RegExp][] = [
  // Providers' key shapes: OpenAI / Anthropic / OpenRouter / DeepSeek (sk-...), Google (AIza...),
  // GitHub, Slack, AWS access key ids, Stripe, Hugging Face, GitLab.
  ['api-key', /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}/],
  ['api-key', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['api-key', /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}/],
  ['api-key', /\bgithub_pat_[A-Za-z0-9_]{30,}/],
  ['api-key', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['api-key', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['api-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['api-key', /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/],
  ['api-key', /\bhf_[A-Za-z0-9]{30,}/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ['credential', /\b(?:bearer|basic)[ \t]+[A-Za-z0-9._~+/=-]{16,}/i],
  // `password=...`, `"api_key": "..."`, `token: ...` with a value of 8+ characters.
  [
    'assignment',
    /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|token|secret|password|passwd)["']?[ \t]*[:=][ \t]*["']?[^\s"',;}]{8,}/i,
  ],
]

// A long run of key-like characters with letters AND digits in it: a random token. Words with
// numbers in them (`chapter_12_section_3_...`) switch between letters and digits too, but their
// letter runs are long; a token's are short. So: many switches, and short letter runs on average.
const RUN = /[A-Za-z0-9_+/=-]{32,}/g
const randomLooking = (run: string): boolean => {
  let switches = 0
  let letterRuns = 0
  let letters = 0
  let prev: 'l' | 'd' | 'o' = 'o'
  for (const ch of run) {
    const cls = ch >= '0' && ch <= '9' ? 'd' : /[A-Za-z]/.test(ch) ? 'l' : 'o'
    if (cls === 'l') {
      letters++
      if (prev !== 'l') letterRuns++
    }
    if ((cls === 'l' && prev === 'd') || (cls === 'd' && prev === 'l')) switches++
    prev = cls
  }
  return switches >= 8 && letterRuns > 0 && letters / letterRuns <= 4
}

/** The kind of secret `text` looks like, or `undefined` when it looks like none. */
export const secretKindOf = (text: string): SecretKind | undefined => {
  const t = text.length > SECRET_SCAN_MAX_CHARS ? text.slice(0, SECRET_SCAN_MAX_CHARS) : text
  for (const [kind, re] of PATTERNS) {
    if (re.test(t)) return kind
  }
  for (const m of t.matchAll(RUN)) {
    if (randomLooking(m[0])) return 'random-token'
  }
  return undefined
}

/** True when `text` looks like it holds a secret value. */
export const looksLikeSecret = (text: string): boolean => secretKindOf(text) !== undefined

/** A settings key whose value would be a secret: such a key takes a `{ "$secret": NAME }` only. */
export const SECRET_KEY =
  /(?:^|[_-])(?:api[_-]?key|apikey|token|secret|password|passwd|credentials?|private[_-]?key|auth(?:orization)?)$/i

const SECRET_KEY_CAMEL = /(?:apiKey|Token|Secret|Password|Credentials?|PrivateKey|Authorization)$/

/** Whether a settings key names a secret (`apiKey`, `github_token`, `password`, ...). */
export const isSecretKey = (key: string): boolean =>
  SECRET_KEY.test(key) || SECRET_KEY_CAMEL.test(key)

/** A secret's name, as the executor's store keys it: `GITHUB_TOKEN`. */
export const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/

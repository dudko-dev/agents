// The visitor's reply contact (security boundary): contact_author sends nothing without one, and
// the one in the e-mail is parsed HERE from the visitor's own words - never the model's copy. Three
// kinds, each validated and normalised in code:
//
//   email     local@domain - a real-looking domain (labels, a letter TLD), not a placeholder or
//             reserved one (example.*, *.test, *.invalid, *.localhost, ...), nor the project's own
//   telegram  @username, t.me/username, telegram.me/username, "telegram: name" - 5 to 32
//             characters, Telegram's rules; written https://t.me/<name>
//   github    github.com/<user> (a profile, not a repository or a page of GitHub's),
//             "github: user", "github @user" - GitHub's rules; written https://github.com/<user>
//
// A link to any other host, a link with a path beyond the profile, a bare "@", "t.me/", a word
// such as "my email is in my profile" - not a contact. A keyword form needs a separator (":" "-")
// or "@" after the keyword: "telegram support" names no one. A bare @name inside a fenced code
// block is code (`@Injectable`), not a handle; one that closes a backtick span never matched.
export type ContactKind = 'email' | 'telegram' | 'github'

export interface IReplyContact {
  kind: ContactKind
  value: string
}

export const EMAIL_MAX = 254

// The end of a token: whitespace, the end, closing punctuation, or a full stop that ends a sentence.
const END = String.raw`(?=$|[\s,;!?)\]»"'”’]|[.:](?:\s|$))`
// Not glued to something before it (an e-mail's local part, a host, a path).
const START = String.raw`(?<![\p{L}\p{N}._%+@\/-])`

const EMAIL_RE = new RegExp(
  `${START}([A-Za-z0-9._%+-]{1,64})@([A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+)${END}`,
  'gu',
)
const TELEGRAM_LINK_RE = new RegExp(
  `${START}(?:https?:\\/\\/)?(?:www\\.)?(?:t|telegram)\\.me\\/@?([A-Za-z0-9_]+)\\/?${END}`,
  'giu',
)
const GITHUB_LINK_RE = new RegExp(
  `${START}(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/([A-Za-z0-9-]+)\\/?${END}`,
  'giu',
)
const HANDLE_RE = new RegExp(`${START}@([A-Za-z0-9_-]+)${END}`, 'gu')
const KEYWORD_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(telegram|tg|телеграмм?|телега|тг|github|git hub|гитхаб|гитхабе)(?![\p{L}\p{N}_])` +
    String.raw`(?:\s*(?:username|handle|login|account|ник|логин|аккаунт))?` +
    String.raw`(?:\s*[:—–-]\s*@?|\s+@)([A-Za-z0-9_-]+)${END}`,
  'giu',
)
// "github" said just before a bare @handle makes it a GitHub one.
const GITHUB_WORD = /(?:github|git hub|гитхаб)[^\n]{0,24}$/iu

// A fenced code block; an unclosed one runs to the end.
const FENCE_RE = /```[\s\S]*?(?:```|$)/g

const TELEGRAM_NAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/
const GITHUB_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

// Telegram's own paths (t.me/joinchat/...), never a person.
const TELEGRAM_RESERVED = new Set([
  'joinchat',
  'addstickers',
  'addemoji',
  'addtheme',
  'addlist',
  'share',
  'proxy',
  'socks',
  'setlanguage',
  'confirmphone',
  'login',
  'contact',
  'telegram',
  'username',
])
// GitHub's own pages, and the project's organisation: not the visitor.
const GITHUB_RESERVED = new Set([
  'about',
  'account',
  'apps',
  'blog',
  'codespaces',
  'collections',
  'contact',
  'customer-stories',
  'dashboard',
  'dudko-dev',
  'enterprise',
  'events',
  'explore',
  'features',
  'github',
  'issues',
  'join',
  'login',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'orgs',
  'pricing',
  'pulls',
  'search',
  'security',
  'settings',
  'site',
  'sponsors',
  'team',
  'teams',
  'topics',
  'trending',
  'username',
  'users',
])

// Domains reserved for examples and tests (RFC 2606 / 6761), the common placeholders, the
// project's own.
const RESERVED_TLDS = new Set([
  'example',
  'test',
  'invalid',
  'localhost',
  'local',
  'internal',
  'lan',
  'home',
  'corp',
  'arpa',
  'onion',
])
const PLACEHOLDER_DOMAINS = new Set([
  'example.com',
  'example.net',
  'example.org',
  'domain.com',
  'yourdomain.com',
  'your-domain.com',
  'mydomain.com',
  'yoursite.com',
  'website.com',
  'company.com',
  'test.com',
  'email.example',
])
const OWN_DOMAINS = ['dudko.dev']
const PLACEHOLDER_LOCALS = new Set([
  'you',
  'your',
  'yourname',
  'your.name',
  'your_name',
  'your-name',
  'name',
  'username',
  'user.name',
  'email',
  'someone',
  'example',
  'xxx',
  'noreply',
  'no-reply',
])

export const validEmail = (local: string, rawDomain: string): string | undefined => {
  const domain = rawDomain.toLowerCase()
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return undefined
  if (PLACEHOLDER_LOCALS.has(local.toLowerCase())) return undefined
  const labels = domain.split('.')
  if (labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return undefined
  const tld = labels.at(-1)!
  if (!/^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$/.test(tld)) return undefined
  if (RESERVED_TLDS.has(tld) || labels.includes('example')) return undefined
  if (PLACEHOLDER_DOMAINS.has(domain)) return undefined
  if (OWN_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return undefined
  const value = `${local}@${domain}`
  return value.length <= EMAIL_MAX ? value : undefined
}

const telegramOf = (name: string): IReplyContact | undefined =>
  TELEGRAM_NAME.test(name) && !name.endsWith('_') && !TELEGRAM_RESERVED.has(name.toLowerCase())
    ? { kind: 'telegram', value: `https://t.me/${name}` }
    : undefined

const githubOf = (name: string): IReplyContact | undefined =>
  GITHUB_NAME.test(name) && !GITHUB_RESERVED.has(name.toLowerCase())
    ? { kind: 'github', value: `https://github.com/${name}` }
    : undefined

interface ICandidate {
  at: number
  contact: IReplyContact | undefined
}

const candidatesOf = (text: string): ICandidate[] => {
  const out: ICandidate[] = []
  for (const m of text.matchAll(EMAIL_RE)) {
    const value = validEmail(m[1]!, m[2]!)
    out.push({ at: m.index, contact: value ? { kind: 'email', value } : undefined })
  }
  for (const m of text.matchAll(TELEGRAM_LINK_RE)) {
    out.push({ at: m.index, contact: telegramOf(m[1]!) })
  }
  for (const m of text.matchAll(GITHUB_LINK_RE)) {
    out.push({ at: m.index, contact: githubOf(m[1]!) })
  }
  for (const m of text.matchAll(KEYWORD_RE)) {
    const github = /git|гит/i.test(m[1]!)
    out.push({ at: m.index, contact: github ? githubOf(m[2]!) : telegramOf(m[2]!) })
  }
  const fences = [...text.matchAll(FENCE_RE)]
  for (const m of text.matchAll(HANDLE_RE)) {
    if (fences.some((f) => m.index > f.index && m.index < f.index + f[0].length)) continue
    const github = GITHUB_WORD.test(text.slice(0, m.index))
    out.push({ at: m.index, contact: github ? githubOf(m[1]!) : telegramOf(m[1]!) })
  }
  return out.sort((a, b) => a.at - b.at)
}

// The first valid contact in the visitor's messages, the newest message first.
export const parseReplyContact = (messages: readonly string[]): IReplyContact | undefined => {
  for (const text of [...messages].reverse()) {
    for (const c of candidatesOf(text)) if (c.contact) return c.contact
  }
  return undefined
}

// The visitor's own words without any contact-like token (an address, a link, a handle): its
// letters are what the floor counts.
const CONTACT_LIKE = [
  /[^\s@]*@[^\s@]+/gu,
  /(?:https?:\/\/|www\.)\S+/giu,
  /\S*(?:t|telegram)\.me\/\S*/giu,
  /\S*github\.com\/\S*/giu,
]
export const lettersOf = (text: string): number => {
  let t = text
  for (const re of CONTACT_LIKE) t = t.replace(re, ' ')
  return (t.match(/\p{L}/gu) ?? []).length
}

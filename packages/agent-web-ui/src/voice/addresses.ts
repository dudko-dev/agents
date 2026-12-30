// What a call of a tool addresses - mail addresses, hosts, long numbers - compared with a text it may
// come from however either writes it. Not seen: base64, and addresses spelled out ("user (at) host").

interface Addresses {
  mails: Set<string>
  hosts: Set<string>
  numbers: Set<string>
}

const LETTER = '[\\p{L}\\p{N}]'
const LABEL = `${LETTER}(?:[\\p{L}\\p{N}_-]*${LETTER})?`
const LOCAL = '\\p{L}\\p{N}._+-'
// (The lookbehind keeps a long run of letters from being tried at each of them.)
const MAIL = new RegExp(`(?<![${LOCAL}])[${LOCAL}]*@${LABEL}(?:\\.${LABEL})*`, 'gu')
// A host after `://` needs no dot. What follows a slash alone is a path.
const HOST = new RegExp(
  `(\\/\\/${LABEL}(?:\\.${LABEL})*|(?<![\\p{L}\\p{N}_./\\\\-])(?:${LABEL}\\.)+(?:xn--[a-z0-9-]+|\\p{L}{2,}))(?![\\p{L}\\p{N}_-])(:\\d+)?(\\/[^\\s"'\`<>]*)?`,
  'gu',
)
const DAY = '(?:0?[1-9]|[12]\\d|3[01])'
const MONTH = '(?:0?[1-9]|1[0-2])'
const TIME =
  /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?(?![\d:])/g
const YEAR = '(?:19|20)\\d{2}'
const DATE = new RegExp(
  `(?<![\\d+]|\\d[ ./-])(?:${YEAR}([./-])${MONTH}\\1${DAY}|${DAY}([./-])${MONTH}\\2${YEAR}|${MONTH}([./-])${DAY}\\3${YEAR})(?![ ./-]?\\d)`,
  'g',
)
const NUMBER = /\d(?:[ \t\u00a0().\/-]{0,3}\d)+/g
const NUMBER_DIGITS = 5
/** Endings of files that no host has. */
const FILE =
  /\.(?:js|jsx|ts|tsx|json|csv|tsv|txt|html?|css|xml|ya?ml|pdf|docx?|xlsx?|pptx?|odt|ods|png|jpe?g|gif|svg|webp|mp3|wav|ogg|mp4)$/

const decoded = (text: string): string =>
  text.replace(/(?:%[0-9a-f]{2})+/gi, (part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return part
    }
  })

/** `isFile`: a bare name that is a file, not a host. */
const addressesIn = (raw: string, isFile: (name: string) => boolean = () => false): Addresses => {
  const found: Addresses = { mails: new Set(), hosts: new Set(), numbers: new Set() }
  const rest = decoded(raw)
    .toLowerCase()
    // `https://user:key@host`.
    .replace(/\/\/[^\s/@"']*@/g, '//')
    .replace(MAIL, (mail) => {
      found.mails.add(mail.replace(/^[._+-]+/, ''))
      return '\n'
    })
    // The values of a query are texts of their own.
    .replace(/[?&=#]/g, '\n')
    .replace(HOST, (_, host: string, port?: string, path?: string) => {
      const bare = !host.startsWith('//') && !port && !path
      if (!bare || !isFile(host)) found.hosts.add(host.replace(/^\/\//, '').replace(/^www\./, ''))
      // A number of the path is one still.
      return `\n${path ?? ''}`
    })
    .replace(/(\d)t(?=\d{1,2}:)/g, '$1\n')
    .replace(TIME, '\n')
    .replace(DATE, '\n')
  for (const number of rest.match(NUMBER) ?? []) {
    const digits = number.replace(/\D/g, '')
    if (digits.length >= NUMBER_DIGITS) found.numbers.add(digits)
  }
  return found
}

/** Every key and value of an input, a line each. */
const textsOf = (input: unknown): string => {
  const texts: string[] = []
  JSON.stringify(input, (key, value) => {
    texts.push(key)
    if (typeof value !== 'object') texts.push(String(value))
    return value
  })
  return texts.join('\n')
}

/**
 * Whether the input has an address, a host or a long number of `others` that `said`, the person's
 * own words, do not have. `files`: the names of the workspace's files, in lower case.
 */
export const addressesOthers = (
  input: unknown,
  others: string,
  said: string,
  files: ReadonlySet<string>,
): boolean => {
  const used = addressesIn(textsOf(input), (name) => FILE.test(name) || files.has(name))
  const [from, own] = [others, said].map((text) => {
    const found = addressesIn(text)
    // `{ user, domain }`: a mail address in two parts.
    for (const mail of found.mails) found.hosts.add(mail.slice(mail.indexOf('@') + 1))
    return found
  })
  return (
    [...used.mails].some((mail) => from.mails.has(mail) && !own.mails.has(mail)) ||
    [...used.hosts].some((host) => from.hosts.has(host) && !own.hosts.has(host)) ||
    // Also a part of one, or one with more digits beside it.
    [...used.numbers].some((number) =>
      [...from.numbers].some((other) => {
        const same = other.includes(number) ? number : number.includes(other) ? other : undefined
        return same !== undefined && ![...own.numbers].some((n) => n.includes(same))
      }),
    )
  )
}

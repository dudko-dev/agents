/** What the server itself says aloud, exactly as written; the rest is the model's. */
export interface Words {
  /** `{name}` */
  hello: string
  /** When the whole one was not heard to its end. */
  helloAgain: string
  goodbye: string
  /** At the longest time for a call. */
  timeUp: string
  /** `{action}`: said before what cannot be undone; the pause follows. */
  announce: string
  /** `{start}`: a long value of an action is not read to its end. */
  long: string
  /** For a value that is there and has nothing in it: an empty list may mean "nobody". */
  empty: string
  /** For characters nobody can see or hear. */
  hidden: string
  /** After an action with more details than are read out. */
  others: string
  cancelled: string
  /** `{title}`, `{result}` */
  done: string
  partly: string
  failed: string
  stopped: string
  /** For an answer that was cut. */
  more: string
}

export const WORDS: Record<'en' | 'ru', Words> = {
  en: {
    hello:
      'Hello, I am {name}, an AI assistant. I listen to this call, and its sound goes to an AI provider. Say my name to ask me something.',
    helloAgain: 'I am an AI assistant, and I listen to this call.',
    goodbye: 'It has been quiet for a while, so I am leaving. Goodbye.',
    timeUp: 'My time in this call is over, so I am leaving. Goodbye.',
    announce: 'I am about to do this: {action}. Say stop to cancel.',
    long: '{start} and so on',
    empty: 'empty',
    hidden: 'with hidden characters',
    others: 'and more that I do not read out',
    cancelled: 'Cancelled. I have not done it.',
    done: 'Finished: {title}. {result}',
    partly: 'This has ended, but not everything worked: {title}. {result}',
    failed: 'This did not work: {title}.',
    stopped: 'This was stopped: {title}.',
    more: 'There is more, ask me for it.',
  },
  ru: {
    hello:
      'Здравствуйте, я {name}, ИИ-ассистент. Я слушаю этот звонок, звук уходит провайдеру ИИ. Чтобы спросить меня, назовите моё имя.',
    helloAgain: 'Я ИИ-ассистент, и я слушаю этот звонок.',
    goodbye: 'Уже какое-то время тихо, поэтому я отключаюсь. До свидания.',
    timeUp: 'Моё время в этом звонке вышло, я отключаюсь. До свидания.',
    announce: 'Сейчас я сделаю вот что: {action}. Скажите «стоп», чтобы отменить.',
    long: '{start} и так далее',
    empty: 'пусто',
    hidden: 'со скрытыми символами',
    others: 'и другое, чего я не зачитываю',
    cancelled: 'Отменено. Я этого не сделал.',
    done: 'Готово: {title}. {result}',
    partly: 'Закончено, но получилось не всё: {title}. {result}',
    failed: 'Не получилось: {title}.',
    stopped: 'Остановлено: {title}.',
    more: 'Это не всё, спросите подробнее.',
  },
}

export const wordsFor = (lang: string, own: Partial<Words> = {}): Words => ({
  ...((WORDS as Record<string, Words>)[lang.split('-')[0]!.toLowerCase()] ?? WORDS.en),
  ...own,
})

export const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all).trim()

/** A text to be read out: no Markdown, no addresses, no more than `max` characters. */
export const speakable = (text: string, max: number): { text: string; cut: boolean } => {
  const plain = text
    .replace(/```[^]*?(```|$)/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/[*_`#>|~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain.length <= max) return { text: plain, cut: false }
  const head = plain.slice(0, max)
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
  const at = end > max / 2 ? end + 1 : Math.max(head.lastIndexOf(' '), max / 2)
  return { text: head.slice(0, at).trim(), cut: true }
}

const MAX_VALUE = 80
const MAX_DETAILS = 12
/** But the mark that makes a sign an emoji. */
const HIDDEN = /(?!\uFE0F)[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\t\n\r])\p{Cc}/u

/**
 * An action as it is announced: the tool, then every detail by its name - an address, code and all.
 * This is the only thing between a tricked model and the action, so nothing is left out unsaid: a
 * long value is begun, those beyond the twelfth are mentioned, an empty one is called empty, and the short ones - who, where, how
 * much - come first.
 */
export const actionWords = (tool: string, input: unknown, words: Words): string => {
  const read = (value: string): { text: string; long: boolean } => {
    const hidden = HIDDEN.test(value) ? ` ${words.hidden}` : ''
    const plain = value
      .replace(/https?:\/\//gi, '')
      .replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\s"{}[\]\\`]+/gu, ' ')
      .trim()
    const long = plain.length > MAX_VALUE
    const start = plain.slice(0, MAX_VALUE).toWellFormed().trim()
    return { text: `${long ? fill(words.long, { start }) : plain}${hidden}`.trim(), long }
  }
  const details: { text: string; long: boolean }[] = []
  const collect = (value: unknown, path: string): void => {
    if (typeof value === 'object' && value !== null && Object.keys(value).length > 0) {
      for (const [key, part] of Object.entries(value)) {
        collect(part, Array.isArray(value) ? path : `${path} ${key}`)
      }
      return
    }
    const { text, long } = read(typeof value === 'object' && value !== null ? '' : String(value))
    const name = read(path.replace(/_+/g, ' ')).text
    details.push({ text: `${name ? `${name}: ` : ''}${text || words.empty}`, long })
  }
  if (input !== undefined) collect(input, '')
  const sorted = [...details.filter((d) => !d.long), ...details.filter((d) => d.long)]
  return [
    read(tool.replace(/_+/g, ' ')).text,
    ...sorted.slice(0, MAX_DETAILS).map((d) => d.text),
    ...(sorted.length > MAX_DETAILS ? [words.others] : []),
  ].join(', ')
}

/** Nothing but a go-ahead: anything else said in the pause cancels, whatever the language. */
const ASSENT =
  /^(yes|yeah|yep|ok|okay|sure|go ahead|do it|please do|да|ага|ок|окей|хорошо|давай|делай|ja|okay mach|sí|si|vale|adelante|oui|d'accord|vas-y|sim|tak|так|добре)( (yes|please|да|ja|sí|oui|sim|tak|так))?$/u
export const isAssent = (text: string): boolean =>
  ASSENT.test(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{M}'\- ]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )

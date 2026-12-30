/** What the server itself says aloud, exactly as written; the rest is the model's. */
export interface Words {
  /** `{name}` */
  hello: string
  goodbye: string
  /** `{action}`: said before what cannot be undone; the pause follows. */
  announce: string
  cancelled: string
  /** `{title}`, `{result}` */
  done: string
  partly: string
  failed: string
  stopped: string
  /** For an answer that was cut. */
  more: string
}

const WORDS: Record<string, Words> = {
  en: {
    hello:
      'Hello, I am {name}, an AI assistant. I listen to this call, and its sound goes to an AI provider. Say my name to ask me something.',
    goodbye: 'It has been quiet for a while, so I am leaving. Goodbye.',
    announce: 'I am about to do this: {action}. Say stop to cancel.',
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
    goodbye: 'Уже какое-то время тихо, поэтому я отключаюсь. До свидания.',
    announce: 'Сейчас я сделаю вот что: {action}. Скажите «стоп», чтобы отменить.',
    cancelled: 'Отменено. Я этого не сделал.',
    done: 'Готово: {title}. {result}',
    partly: 'Закончено, но получилось не всё: {title}. {result}',
    failed: 'Не получилось: {title}.',
    stopped: 'Остановлено: {title}.',
    more: 'Это не всё, спросите подробнее.',
  },
}

export const wordsFor = (lang: string, own: Partial<Words> = {}): Words => ({
  ...(WORDS[lang.split('-')[0]!.toLowerCase()] ?? (WORDS.en as Words)),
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

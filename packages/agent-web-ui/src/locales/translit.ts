import type { AgentLabelEntry as Entry, AgentLabelCatalog } from './types.js'

/** Serbian Cyrillic → Serbian Latin (gajica): one letter for one, the official correspondence. */
const MAP: Record<string, string> = {
  А: 'A',
  Б: 'B',
  В: 'V',
  Г: 'G',
  Д: 'D',
  Ђ: 'Đ',
  Е: 'E',
  Ж: 'Ž',
  З: 'Z',
  И: 'I',
  Ј: 'J',
  К: 'K',
  Л: 'L',
  Љ: 'Lj',
  М: 'M',
  Н: 'N',
  Њ: 'Nj',
  О: 'O',
  П: 'P',
  Р: 'R',
  С: 'S',
  Т: 'T',
  Ћ: 'Ć',
  У: 'U',
  Ф: 'F',
  Х: 'H',
  Ц: 'C',
  Ч: 'Č',
  Џ: 'Dž',
  Ш: 'Š',
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  ђ: 'đ',
  е: 'e',
  ж: 'ž',
  з: 'z',
  и: 'i',
  ј: 'j',
  к: 'k',
  л: 'l',
  љ: 'lj',
  м: 'm',
  н: 'n',
  њ: 'nj',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  ћ: 'ć',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'c',
  ч: 'č',
  џ: 'dž',
  ш: 'š',
}

/** A Serbian Cyrillic text in Latin letters. Placeholders and Latin words pass through as they are. */
export const toSerbianLatin = (text: string): string =>
  text.replace(/[Ѐ-ӿ]/g, (ch) => MAP[ch] ?? ch)

const mapEntry = (entry: Entry, f: (s: string) => string): Entry =>
  typeof entry === 'string'
    ? f(entry)
    : (Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, f(v)])) as Entry)

/** A whole catalog through `f` (the Latin Serbian catalog is the Cyrillic one, transliterated). */
export const mapCatalog = (
  catalog: AgentLabelCatalog,
  f: (s: string) => string,
): AgentLabelCatalog =>
  Object.fromEntries(
    Object.entries(catalog).map(([k, v]) => [k, mapEntry(v, f)]),
  ) as AgentLabelCatalog

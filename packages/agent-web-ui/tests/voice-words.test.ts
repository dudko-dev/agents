// What a voice conversation says and listens for in each language (`./locales/voice/<tag>`).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { AGENT_LABEL_LOCALES } from '../dist/locales/index.js'
import {
  loadVoiceWords,
  voiceWordsFromCatalog,
  type VoiceWordsCatalog,
} from '../dist/locales/voice.js'
import { catalog as en, words as english } from '../dist/locales/voice/en.js'
import {
  DEFAULT_VOICE_CHAT_WORDS as defaults,
  hasVoicePhrase,
  isVoicePhrase,
  type VoiceChatWords,
} from '../dist/voice-session.js'

type Entry = { catalog: VoiceWordsCatalog; words: VoiceChatWords }
const entries = new Map<string, Entry>()
for (const tag of AGENT_LABEL_LOCALES)
  entries.set(tag, await import(`../dist/locales/voice/${tag}.js`))
const each = (check: (tag: string, entry: Entry) => void) => {
  for (const [tag, entry] of entries) check(tag, entry)
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
const list = (text: string) => text.split(',').map((p) => p.trim())
const LISTS = ['stopPhrases', 'takeBackPhrases', 'autopilotOffPhrases', 'please'] as const
/** What stands in quotes; an apostrophe inside a word is no mark. */
const quotedIn = (text: string): string[] =>
  [...text.matchAll(/["“„«”]\s?([^"“”„«»]+?)\s?["”“»]/gu)].map((m) => m[1])

/** "Yes", and what else says it; "no", "thanks" and "wait" are no command either. */
const COMMON: Record<string, string> = {
  en: 'yes, yeah, yep, sure, ok, okay, go ahead, do it, no, thanks, wait, so, right, enough',
  ru: 'да, ага, хорошо, ладно, давай, конечно, нет, спасибо, подожди, хватит, неважно',
  uk: 'так, ага, добре, гаразд, давай, звісно, ні, дякую, зачекай, неважливо',
  be: 'так, ага, добра, давай, вядома, не, дзякуй, пачакай, няважна',
  pl: 'tak, no, dobrze, dobra, jasne, okej, nie, dziękuję, dzięki, czekaj',
  cs: 'ano, jo, dobře, jasně, tak jo, ne, děkuji, díky, počkej, to nevadí',
  sk: 'áno, hej, dobre, jasné, nie, ďakujem, počkaj, to nevadí',
  hr: 'da, može, dobro, naravno, ne, hvala, čekaj',
  sr: 'да, може, добро, наравно, не, хвала, чекај',
  'sr-Latn': 'da, može, dobro, naravno, ne, hvala, čekaj',
  bg: 'да, добре, разбира се, не, благодаря, чакай',
  ro: 'da, bine, sigur, desigur, nu, mulțumesc, așteaptă, lasă',
  hu: 'igen, ja, jó, rendben, persze, nem, köszönöm, várj, elég',
  de: 'ja, gut, klar, genau, in Ordnung, nein, danke, warte, egal, schon gut',
  fr: 'oui, ouais, d’accord, bien sûr, vas-y, non, merci, attends, ce n’est pas grave',
  'fr-CA': 'oui, ouais, d’accord, correct, vas-y, non, merci, attends',
  it: 'sì, va bene, certo, d’accordo, no, grazie, aspetta',
  es: 'sí, vale, claro, de acuerdo, no, gracias, espera, para eso',
  'es-419': 'sí, dale, claro, está bien, no, gracias, espera, para eso',
  pt: 'sim, está bem, claro, pois, não, obrigado, espera, para isso',
  'pt-BR': 'sim, tá bom, claro, pode, não, obrigado, espera, para isso',
  nl: 'ja, goed, prima, zeker, nee, dank je, wacht, hou op, maakt niet uit',
  da: 'ja, jo, okay, fint, selvfølgelig, nej, tak, vent, hold op, lige meget',
  sv: 'ja, jo, visst, okej, bra, nej, tack, vänta',
  nb: 'ja, jo, greit, ok, selvfølgelig, nei, takk, vent, slutt',
  fi: 'kyllä, joo, juu, hyvä, selvä, ei, kiitos, odota, Peru',
  el: 'ναι, εντάξει, βέβαια, όχι, ευχαριστώ, περίμενε, δεν πειράζει',
  sq: 'po, mirë, në rregull, sigurisht, jo, faleminderit, prit',
  ca: 'sí, d’acord, és clar, val, no, gràcies, espera',
  tr: 'evet, tamam, olur, peki, hayır, teşekkürler, bekle, önemli değil',
  ht: 'wi, dakò, oke, non, mèsi, tann',
  qu: 'arí, allinmi, manan, sulpayki, suyay, ama',
  gn: 'héẽ, oĩma, nahániri, aguyje, eha’arõ, anive',
}

describe('the words of a voice conversation in 33 languages', () => {
  test('every key, with the same placeholders, none left in what is said', () => {
    each((tag, { catalog }) => {
      assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), tag)
      for (const [key, text] of Object.entries(catalog)) {
        assert.ok(text.trim(), `${tag} ${key}`)
        assert.deepEqual(placeholders(text), placeholders(en[key as keyof typeof en]), key + tag)
        if (tag !== 'en' && /\w{4}.* .*\w{4}/.test(en[key as keyof typeof en]))
          assert.notEqual(text, en[key as keyof typeof en], `${tag} ${key} is English`)
      }
    })
  })

  test('English says of tasks what the defaults say', () => {
    const done = { title: 'A', state: 'done', answer: 'B', trouble: false } as const
    const all = [
      done,
      { ...done, trouble: true, answer: '' },
      { ...done, state: 'failed' },
    ] as const
    for (const tasks of [...all.map((t) => [t]), all])
      assert.equal(english.tasksOver(tasks), defaults.tasksOver(tasks))
    for (const state of ['done', 'failed', 'stopped'] as const)
      for (const trouble of [true, false])
        for (const text of ['', 'x']) {
          const task = { title: 'A', state, trouble, text }
          assert.equal(english.taskMessage(task), defaults.taskMessage(task))
        }
    for (const key of ['onIt', 'startedOnly', 'tasksGoOn', 'tasksOnScreen'] as const)
      assert.equal(english[key](['a', 'b']), defaults[key](['a', 'b']))
    for (const key of ['actionOfTask', 'questionOfTask'] as const)
      assert.equal(english[key]('a', 'b'), defaults[key]('a', 'b'))
    for (const kept of [true, false]) assert.equal(english.gaveUp(kept), defaults.gaveUp(kept))
    for (const key of ['stopPhrases', 'takeBackPhrases', 'autopilotOffPhrases'] as const)
      for (const phrase of defaults[key])
        assert.ok(isVoicePhrase(phrase, english[key]), `${key}: ${phrase}`)
  })

  test('everything a function is given is said, also with braces in it', () => {
    each((tag, { words }) => {
      const said: [string, string[]][] = [
        [words.announce('A{code}'), ['A{code}']],
        [words.mayI('A', '42'), ['A', '42']],
        [words.question('Q?', ['X', 'Y']), ['Q?', 'X, Y']],
        [words.chooseOption(['X', 'Y']), ['X, Y']],
        [words.tasksOnScreen(['X', 'Y']), ['X', 'Y']],
        [words.actionOfTask('A', '{action}'), ['A', '{action}']],
        [words.questionOfTask('Q?', 'X'), ['Q?', 'X']],
        [words.onIt(['X', 'Y']), ['X', 'Y']],
        [words.startedOnly(['X']), ['X']],
        [words.tasksGoOn(['X']), ['X']],
        [words.tasksOver([{ title: 'X', state: 'done', answer: 'Y', trouble: false }]), ['X', 'Y']],
      ]
      for (const [text, parts] of said)
        for (const part of parts) assert.ok(text.includes(part), `${tag}: ${text}`)
      const texts = Object.values(words).filter((w) => typeof w === 'string')
      for (const text of texts) assert.ok(!/[{}]/.test(text), `${tag}: ${text}`)
    })
  })

  test('what is said reads well aloud: whole sentences, no symbols, no ellipsis', () => {
    each((tag, { words }) => {
      for (const text of [
        words.onIt(['x']),
        words.stillThinking,
        words.gaveUp(true),
        words.gaveUp(false),
        words.startedOnly(['x']),
        words.tasksOnScreen(['x']),
        words.silence,
        words.stopped,
      ]) {
        assert.doesNotMatch(
          text,
          /[()[\]/*_#&+…]|\.\.|\b(?:e\.g|etc|z\.B|т\.е)\b/u,
          `${tag}: ${text}`,
        )
        assert.match(text, /[.!]$/, `${tag}: ${text}`)
      }
    })
  })

  test('guard: the app’s sentence about a start names no task as done, failed or stopped', () => {
    each((tag, { catalog, words }) => {
      const ends = [catalog.howDone, catalog.howFailed, catalog.howStopped, catalog.stopped]
      for (const text of [words.onIt(['x']), words.startedOnly(['x']), words.gaveUp(true)])
        for (const end of ends)
          assert.ok(!hasVoicePhrase(text, [end]), `${tag}: "${end}" in "${text}"`)
    })
  })

  test('the take-back words that are said to be there are', () => {
    each((tag, { words }) => {
      const back = quotedIn(words.gaveUp(true)).at(-1)
      assert.ok(back && isVoicePhrase(back, words.takeBackPhrases), `${tag}: ${back}`)
    })
  })
})

describe('the commands', () => {
  test('several of each in every language, "stop" in English too, no command twice', () => {
    each((tag, { catalog, words }) => {
      for (const key of LISTS.slice(0, 2))
        assert.ok(list(catalog[key]).length >= 5, `${tag} ${key}: ${catalog[key]}`)
      assert.ok(isVoicePhrase('Stop!', words.stopPhrases), tag)
      assert.ok(isVoicePhrase('autopilot off', words.autopilotOffPhrases), tag)
      for (const key of LISTS)
        assert.equal(new Set(list(catalog[key])).size, list(catalog[key]).length, `${tag} ${key}`)
    })
  })

  test('guard: a phrase that takes back does not stop, and none is an everyday word', () => {
    each((tag, { catalog, words }) => {
      const { stopPhrases, takeBackPhrases, autopilotOffPhrases } = words
      for (const phrase of takeBackPhrases)
        assert.ok(!isVoicePhrase(phrase, stopPhrases), `${tag}: ${phrase}`)
      const yes = tag === 'en' ? ['yes'] : quotedIn(catalog.mayICode)
      assert.ok(yes.length === 1 && isVoicePhrase(yes[0], list(COMMON[tag])), `${tag}: ${yes}`)
      for (const word of [...yes, ...list(COMMON[tag]), ...list(catalog.please)]) {
        assert.ok(!isVoicePhrase(word, [...stopPhrases, ...takeBackPhrases]), `${tag}: ${word}`)
        assert.ok(!hasVoicePhrase(word, autopilotOffPhrases), `${tag}: ${word}`)
      }
    })
  })

  test('with a "please", without accents, in capitals, with marks', () => {
    each((tag, { catalog, words }) => {
      const [please] = list(catalog.please)
      for (const key of LISTS.slice(0, 3) as ('stopPhrases' | 'takeBackPhrases')[])
        for (const phrase of list(catalog[key]))
          for (const said of [
            phrase,
            `${phrase}, ${please}!`,
            `${please} ${phrase}.`,
            phrase.toLocaleUpperCase(tag),
            phrase.normalize('NFD'),
            phrase.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
          ])
            assert.ok(isVoicePhrase(said, words[key]), `${tag} ${key}: ${said}`)
    })
    for (const [said, phrase] of [
      ['Bos ver', 'boş ver'],
      ['zrus to', 'zruš to'],
      ['opreste', 'oprește'],
      ['LØS', 'los'],
    ])
      assert.ok(isVoicePhrase(said, [phrase]), said)
  })

  test('a host’s own words in a script without spaces', () => {
    const stop = ['やめて', '停止']
    for (const said of ['やめて。', '停 止', 'や めて']) assert.ok(isVoicePhrase(said, stop), said)
    assert.ok(!isVoicePhrase('やめないで', stop))
    assert.ok(hasVoicePhrase('はい、自動運転をオフにしてください', ['自動運転をオフ']))
    // A mark there is no accent.
    assert.ok(!isVoicePhrase('가', ['각']))
    assert.ok(!isVoicePhrase('कि', ['क']))
    // Where there are spaces, a word stays a whole one.
    assert.ok(!hasVoicePhrase('nonstop', ['stop']))
  })
})

describe('the files', () => {
  test('a tag finds its language; an unknown one English', async () => {
    assert.equal((await loadVoiceWords('de-AT')).stopped, entries.get('de')!.words.stopped)
    assert.equal((await loadVoiceWords('no')).stopped, entries.get('nb')!.words.stopped)
    assert.equal((await loadVoiceWords('ja')).stopped, english.stopped)
    assert.equal(voiceWordsFromCatalog(en).stopped, english.stopped)
  })

  test('the loaders and the labels carry none of them', () => {
    const read = (file: string) => readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8')
    for (const file of [
      'locales/voice.js',
      'locales/voice.cjs',
      'locales/index.js',
      'locales/ru.js',
    ])
      assert.doesNotMatch(read(file), /Берусь за это/, file)
    assert.match(read('locales/voice.js'), /import\(["']\.\/voice\/ru\.js["']\)/)
    assert.match(read('locales/voice.cjs'), /voice\/ru\.cjs/)
    assert.doesNotMatch(read('locales/voice/ru.js'), /Fertig|Finished/)
  })
})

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
  isMadeOfVoicePhrases,
  isVoicePhrase,
  type VoiceChatWords,
} from '../dist/voice-session.js'
import { APP_STOP_PHRASES } from './helpers/app-stop-phrases.ts'

type Entry = { catalog: VoiceWordsCatalog; words: VoiceChatWords }
const entries = new Map<string, Entry>()
for (const tag of AGENT_LABEL_LOCALES)
  entries.set(tag, await import(`../dist/locales/voice/${tag}.js`))
const each = (check: (tag: string, entry: Entry) => void) => {
  for (const [tag, entry] of entries) check(tag, entry)
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
/** Written without any accent, as some recognizers do. */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/([\p{sc=Latn}\p{sc=Grek}е])[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .replace(/[łøđıæ]/g, (letter) => ({ ł: 'l', ø: 'o', đ: 'd', ı: 'i' })[letter] ?? 'ae')
const list = (text: string) => text.split(',').map((p) => p.trim())
const LISTS = [
  'stopPhrases',
  'takeBackPhrases',
  'autopilotOffPhrases',
  'allowPhrases',
  'denyPhrases',
  'please',
] as const
/** What stands in quotes; an apostrophe inside a word is no mark. */
const quotedIn = (text: string): string[] =>
  [...text.matchAll(/["“„«”]\s?([^"“”„«»]+?)\s?["”“»]/gu)].map((m) => m[1])

/**
 * What people say alone and mean no command by: "yes" and the like, "no", "thanks", "wait", and
 * what answers a question: "it doesn't matter", "that's enough".
 */
const COMMON: Record<string, string> = {
  en: 'yes, yeah, yep, sure, ok, okay, go ahead, do it, no, thanks, wait, so, right, enough, it doesn’t matter, doesn’t matter, that’s enough',
  ru: 'да, ага, хорошо, ладно, давай, конечно, нет, спасибо, подожди, неважно, всё равно, без разницы',
  uk: 'так, ага, добре, гаразд, давай, звісно, ні, дякую, зачекай, неважливо, байдуже, все одно',
  be: 'так, ага, добра, давай, вядома, не, дзякуй, пачакай, няважна, усё роўна',
  pl: 'tak, no, dobrze, dobra, jasne, okej, nie, dziękuję, dzięki, czekaj, nieważne, obojętnie, wszystko jedno',
  cs: 'ano, jo, dobře, jasně, tak jo, ne, děkuji, díky, počkej, to nevadí, na tom nezáleží, to je jedno',
  sk: 'áno, hej, dobre, jasné, nie, ďakujem, počkaj, to nevadí, na tom nezáleží, to je jedno',
  hr: 'da, može, dobro, naravno, ne, hvala, čekaj, nije važno, svejedno, dosta je',
  sr: 'да, може, добро, наравно, не, хвала, чекај, није важно, свеједно, доста је',
  'sr-Latn': 'da, može, dobro, naravno, ne, hvala, čekaj, nije važno, svejedno, dosta je',
  bg: 'да, добре, разбира се, не, благодаря, чакай, няма значение, все едно',
  ro: 'da, bine, sigur, desigur, nu, mulțumesc, așteaptă, lasă, nu contează, ajunge',
  hu: 'igen, ja, jó, rendben, persze, nem, köszönöm, várj, elég, nem érdekes, nem fontos, mindegy, elég volt',
  de: 'ja, gut, klar, genau, in Ordnung, nein, danke, warte, egal, schon gut, ist egal, das ist egal, es reicht',
  fr: 'oui, ouais, d’accord, bien sûr, vas-y, non, merci, attends, ce n’est pas grave, peu importe, ça m’est égal, ça suffit',
  'fr-CA': 'oui, ouais, d’accord, correct, vas-y, non, merci, attends, peu importe, ça suffit',
  it: 'sì, va bene, certo, d’accordo, no, grazie, aspetta, non importa, è uguale',
  es: 'sí, vale, claro, de acuerdo, no, gracias, espera, para eso, no importa, da igual',
  'es-419': 'sí, dale, claro, está bien, no, gracias, espera, para eso, no importa, da igual',
  pt: 'sim, está bem, claro, pois, não, obrigado, espera, para isso, não importa, tanto faz',
  'pt-BR': 'sim, tá bom, claro, pode, não, obrigado, espera, para isso, não importa, tanto faz',
  nl: 'ja, goed, prima, zeker, nee, dank je, wacht, maakt niet uit, zo is het genoeg',
  da: 'ja, jo, okay, fint, selvfølgelig, nej, tak, vent, lige meget, det er lige meget, det er nok',
  sv: 'ja, jo, visst, okej, bra, nej, tack, vänta, det spelar ingen roll, det räcker',
  nb: 'ja, jo, greit, ok, selvfølgelig, nei, takk, vent, det spiller ingen rolle, det er det samme, det holder',
  fi: 'kyllä, joo, juu, hyvä, selvä, ei, kiitos, odota, Peru, ei sillä väliä, ihan sama, riittää',
  el: 'ναι, εντάξει, βέβαια, όχι, ευχαριστώ, περίμενε, δεν πειράζει, δεν έχει σημασία, φτάνει',
  sq: 'po, mirë, në rregull, sigurisht, jo, faleminderit, prit, s’ka rëndësi, nuk ka rëndësi',
  ca: 'sí, d’acord, és clar, val, no, gràcies, espera, no importa, tant és, ja n’hi ha prou',
  tr: 'evet, tamam, olur, peki, hayır, teşekkürler, bekle, önemli değil, fark etmez',
  ht: 'wi, dakò, oke, non, mèsi, tann, sa pa fè anyen',
  qu: 'arí, allinmi, manan, sulpayki, suyay',
  gn: 'héẽ, oĩma, nahániri, aguyje, eha’arõ',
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
    for (const key of ['budgetUsedUp', 'budgetMore', 'budgetEnough'] as const)
      assert.equal(english[key], defaults[key])
    for (const key of [
      'stopPhrases',
      'takeBackPhrases',
      'autopilotOffPhrases',
      'allowPhrases',
      'denyPhrases',
    ] as const)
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
        [
          words.tasksOver([{ title: 'X{answer}', state: 'done', answer: 'Yz', trouble: false }]),
          ['X'],
        ],
      ]
      for (const [text, parts] of said)
        for (const part of parts) assert.ok(text.includes(part), `${tag}: ${text}`)
      // Of a task that is over the state is said, and not its answer: that is on the screen.
      for (const state of ['done', 'unfinished', 'stopped'] as const) {
        const text = words.tasksOver([{ title: 'X', state, answer: 'Yz', trouble: false }])
        assert.ok(text.includes('X') && !text.includes('Yz'), `${tag} ${state}: ${text}`)
      }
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

  test('guard: a phrase that says yes stops, takes back and switches nothing', () => {
    each((tag, { catalog, words }) => {
      assert.ok(list(catalog.allowPhrases).length >= 5, `${tag}: ${catalog.allowPhrases}`)
      for (const phrase of words.allowPhrases)
        for (const said of [phrase, plain(phrase)]) {
          assert.ok(!isVoicePhrase(said, words.stopPhrases), `${tag}: ${said}`)
          assert.ok(!isVoicePhrase(said, words.takeBackPhrases), `${tag}: ${said}`)
          assert.ok(!hasVoicePhrase(said, words.autopilotOffPhrases), `${tag}: ${said}`)
        }
      // The first of them: said alone and twice over, it is a yes still.
      const [yes] = words.allowPhrases
      assert.ok(isMadeOfVoicePhrases(`${yes}, ${yes}!`, words.allowPhrases), tag)
    })
  })

  test('guard: a phrase that says no says no yes', () => {
    each((tag, { words }) => {
      assert.ok(words.denyPhrases.length >= 3, tag)
      for (const phrase of words.denyPhrases)
        for (const said of [phrase, plain(phrase)])
          assert.ok(!isMadeOfVoicePhrases(said, words.allowPhrases), `${tag}: ${said}`)
      for (const phrase of words.allowPhrases)
        for (const said of [phrase, plain(phrase)])
          assert.ok(!isVoicePhrase(said, words.denyPhrases), `${tag}: ${said}`)
    })
  })

  test('guard: a phrase that takes back does not stop, and none is an everyday word', () => {
    each((tag, { catalog, words }) => {
      const { stopPhrases, takeBackPhrases, autopilotOffPhrases } = words
      for (const phrase of takeBackPhrases)
        for (const said of [phrase, plain(phrase)])
          assert.ok(!isVoicePhrase(said, stopPhrases), `${tag}: ${said}`)
      const yes = tag === 'en' ? ['yes'] : quotedIn(catalog.mayICode)
      assert.ok(yes.length === 1 && isVoicePhrase(yes[0], list(COMMON[tag])), `${tag}: ${yes}`)
      for (const word of [...yes, ...list(COMMON[tag]), ...list(catalog.please)]) {
        for (const said of [word, plain(word)]) {
          assert.ok(!isVoicePhrase(said, [...stopPhrases, ...takeBackPhrases]), `${tag}: ${said}`)
          assert.ok(!hasVoicePhrase(said, autopilotOffPhrases), `${tag}: ${said}`)
        }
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
            plain(phrase),
          ])
            assert.ok(isVoicePhrase(said, words[key]), `${tag} ${key}: ${said}`)
    })
    for (const [said, phrase] of [
      ['Bos ver', 'boş ver'],
      ['zrus to', 'zruš to'],
      ['opreste', 'oprește'],
      ['LOS', 'løs'],
    ])
      assert.ok(isVoicePhrase(said, [phrase]), said)
  })

  test('guard: what stopped it in the app stops it still, in every language', () => {
    assert.deepEqual(Object.keys(APP_STOP_PHRASES).sort(), [...AGENT_LABEL_LOCALES].sort())
    each((tag, { words }) => {
      for (const phrase of [...list(APP_STOP_PHRASES[tag]), 'stop'])
        assert.ok(isVoicePhrase(phrase, words.stopPhrases), `${tag}: ${phrase}`)
    })
  })

  test('what people shout to stop it is heard', () => {
    const shouts: Record<string, string> = {
      en: 'Stop now!, Stop right there!',
      ru: 'Стой!, Хватит!, Перестань!',
      uk: 'Стій!, Досить!, Годі!',
      be: 'Стой!, Хопіць!',
      pl: 'Stój!, Dość!',
      cs: 'Dost!, Nech toho!',
      sk: 'Stoj!, Dosť!',
      hr: 'Stoj!, Dosta!',
      sr: 'Стој!, Доста!',
      'sr-Latn': 'Stoj!, Dosta!',
      bg: 'Стига!',
      ro: 'Încetează!',
      hu: 'Állj meg!, Elég legyen!',
      de: 'Aufhören!, Schluss jetzt!',
      fr: 'Arrête tout!',
      it: 'Basta!, Basta così!',
      es: '¡Basta!, ¡Ya basta!',
      'es-419': '¡Basta!, ¡Ya basta!',
      pt: 'Chega!, Já chega!',
      'pt-BR': 'Chega!, Já chega!',
      nl: 'Stop nu!, Hou op!',
      da: 'Stop nu!, Hold op!',
      sv: 'Sluta nu!, Lägg av!',
      nb: 'Slutt nå!',
      fi: 'Lopeta jo!',
      el: 'Σταμάτα τώρα!, Ακύρωσε το!, Σταμάτησε το!',
      sq: 'Mjaft!',
      ca: 'Prou!',
      tr: 'Yeter!, Yeter artık!',
    }
    for (const [tag, said] of Object.entries(shouts))
      for (const shout of list(said))
        assert.ok(isVoicePhrase(shout, entries.get(tag)!.words.stopPhrases), `${tag}: ${shout}`)
  })

  test('guard: accents that are written count, and are left out only where none is', () => {
    for (const [said, tag] of [
      ['annulé', 'fr'],
      ['arrêté', 'fr'],
      ['cancelé', 'es'],
    ])
      assert.ok(!isVoicePhrase(said, entries.get(tag)!.words.stopPhrases), `${tag}: ${said}`)
    assert.ok(!hasVoicePhrase('das ist schön', ['schon']))
    assert.ok(hasVoicePhrase('das ist schon da', ['schön']))
    assert.ok(!hasVoicePhrase('das ist schon für mich', ['schön']))
    assert.ok(isVoicePhrase('ξέχασε το', entries.get('el')!.words.takeBackPhrases))
    // Another letter is no accent.
    assert.ok(!isVoicePhrase('мои', ['мой']))
  })

  test('“ё” is “е”, written either way on either side', () => {
    for (const [said, phrase] of [
      ['все, стой', 'всё, стой'],
      ['Всё', 'Все'],
      ['ещё', 'Еще'],
      ['ЕЩЁ', 'еще'],
    ])
      assert.ok(isVoicePhrase(said, [phrase]), said)
    assert.ok(hasVoicePhrase('ну всё, хватит', ['все']))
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

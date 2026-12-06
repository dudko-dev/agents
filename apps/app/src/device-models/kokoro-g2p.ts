import { createEnglishG2P } from 'misaki-js'
import bartGbBin from 'misaki-js/data/bart-gb.bin?url&no-inline'
import bartGbJson from 'misaki-js/data/bart-gb.json?url&no-inline'
import bartUsBin from 'misaki-js/data/bart-us.bin?url&no-inline'
import bartUsJson from 'misaki-js/data/bart-us.json?url&no-inline'
import gbGold from 'misaki-js/data/gb_gold.json?url&no-inline'
import gbSilver from 'misaki-js/data/gb_silver.json?url&no-inline'
import spacyTokenizer from 'misaki-js/data/spacy-tokenizer.json?url&no-inline'
import tagger from 'misaki-js/data/tagger.json?url&no-inline'
import usGold from 'misaki-js/data/us_gold.json?url&no-inline'
import usSilver from 'misaki-js/data/us_silver.json?url&no-inline'
import type { G2P } from './tts.ts'

/**
 * Kokoro's phonemes in the worker: misaki-js (Apache-2.0; a port of Kokoro's own G2P, misaki - no
 * eSpeak NG, no GPL code: `tests/device-kokoro.test.ts` holds the lockfile and the build to that) and
 * its data, served by THIS site as hashed assets of this chunk (each under 25 MiB) - loaded only by
 * a Kokoro voice, through the worker's gated `fetch` (its own `/assets/` only). A dynamic import of
 * the worker: nothing of it for a model that does not need it.
 */
export const G2P_FILES: Readonly<Record<string, string>> = {
  'bart-gb.bin': bartGbBin,
  'bart-gb.json': bartGbJson,
  'bart-us.bin': bartUsBin,
  'bart-us.json': bartUsJson,
  'gb_gold.json': gbGold,
  'gb_silver.json': gbSilver,
  'spacy-tokenizer.json': spacyTokenizer,
  'tagger.json': tagger,
  'us_gold.json': usGold,
  'us_silver.json': usSilver,
}

/** misaki-js reading its files through `get` (the worker's gated fetch): a name not listed fails. */
export const kokoroG2p = (get: (url: string) => Promise<Response>, base: string): G2P => {
  const file = async (name: string) => {
    const url = G2P_FILES[name]
    if (!url) throw new Error(`no G2P file ${name}`)
    const res = await get(new URL(url, base).href)
    if (!res.ok) throw new Error(`G2P file ${name}: ${res.status}`)
    return res
  }
  return createEnglishG2P({
    json: async (name: string) => (await file(name)).json(),
    binary: async (name: string) => (await file(name)).arrayBuffer(),
  })
}

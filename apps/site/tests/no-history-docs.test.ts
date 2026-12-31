// The published docs say what the product does NOW. Not in them: what was there before, when or by
// whom something was checked, what nobody has tried yet, and the words of our own planning. The
// history is git's and the CHANGELOG's; what is still to be tried belongs in MAINTAINERS.md.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PAGES } from '../scripts/sync-docs.mjs'

const repo = new URL('../../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, repo), 'utf8')
type Page = { source: string }

const MONTH =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December)'
const CHECKED = '(?:checked|read|measured|seen|verified|tried|tested)'

/** A rule's name, then what it matches in a paragraph joined into one line. */
const RULES: [string, RegExp][] = [
  ['the date of a check', new RegExp(`\\b${CHECKED}(?:\\s+on)?\\s+\\(?20\\d\\d-\\d\\d`, 'i')],
  [
    'the date of a check',
    /\b(?:checked|seen|measured|verified)\b[^.|]{0,60}?\b20\d\d-\d\d-\d\d\b/i,
  ],
  ['the month of a check', new RegExp(`\\b(?:${CHECKED}|as of)\\s+${MONTH}\\s+20\\d\\d`, 'i')],
  ['what was counted on a day', /\bon 20\d\d-\d\d-\d\d:\s+\d/i],
  ['something withdrawn', /\bwas offered until\b/i],
  ['a moment of writing', /\bat the time of writing\b/i],
  [
    'an earlier version of ours',
    /\bearlier versions? (?:of (?:this|the) (?:app|package|extension)\b|did\b|kept\b|used to\b)/i,
  ],
  ['a decision of ours', /\bowner['’]s (?:call|decision)\b/i],
  [
    'a choice we made against something',
    /\b(?:weighed|considered) and (?:not taken|rejected|turned down)\b|\b(?:ways|options) that were considered\b/i,
  ],
  ['what we looked at before building', /\bbefore (?:it|this) was written\b/i],
  ['a stage of our plan', /\b(?:stages? [1-9]\b|later stages\b)/i],
  [
    'a note that something was not checked',
    /(?:^|\*\*|[.!?]\s)\s*not (?:checked|verified|measured)\b/i,
  ],
  [
    'a note that something was not tried for real',
    /\bnot (?:yet )?(?:checked|verified|measured|tried|tested|run) (?:against|on|with) (?:a |an )?(?:real|live|commercial|signed)\b/i,
  ],
  [
    'a note that something was not tried',
    /\b(?:has|have)(?:\s+\*{0,2}not|n['’]t) (?:yet )?been (?:tried|tested|verified|measured|run (?:against|on|yet))\b/i,
  ],
  ['a note about our tests', /\bnot checked by (?:the|our|this) [\w'’ ]{0,20}tests\b/i],
  ['a note that nothing was tried', /\bnothing here (?:was|has|is) /i],
  ['what one engine was tried with', /\b(?:verified|tested) (?:in|on) [\w ]{1,30}\bonly\b/i],
  [
    'a doubt of ours',
    /\b(?:unverified|unproven|as recalled|not measured at all|(?:is|are) untested)\b/i,
  ],
  ['not tried with the real thing', /\bnot yet (?:with|against) the (?:service|real)\b/i],
  ['a chore of ours', /\bmust be checked (?:once )?(?:in|on) a real\b/i],
]

/** `line: rule - "text"` for every rule a Markdown file trips, a sentence wrapped or not. */
const historyIn = (markdown: string): string[] => {
  const found: string[] = []
  let block: string[] = []
  const flush = (end: number) => {
    const text = block.join('\n')
    const joined = text.replace(/\n/g, ' ')
    for (const [rule, re] of RULES) {
      const at = re.exec(joined)
      if (!at) continue
      const line = end - block.length + text.slice(0, at.index).split('\n').length
      const head = `${line}: ${rule} - `
      if (!found.some((f) => f.startsWith(head))) found.push(`${head}"${at[0].trim()}"`)
    }
    block = []
  }
  const lines = markdown.split('\n')
  lines.forEach((line, i) => {
    // A list item, a table row and a heading each start a paragraph of their own.
    if (/^\s*(?:[-*] |\d+\. |\||#)/.test(line)) flush(i)
    if (line.trim()) block.push(line)
    else {
      flush(i)
      block = []
    }
  })
  flush(lines.length)
  return found
}

test('the guard catches what it is for', () => {
  for (const old of [
    '## A provider\n\nCloudflare was offered until 2026-11-28. An install still holds its data.',
    'The list is short (checked 2026-11-28).',
    'docs.ollama.com/context-length, read\n  2026-11-30).',
    'Sizes (measured 2026-12-06, 1.1.0).',
    'Safari records AAC (seen on an iPhone,\n2026-11-29).',
    'The catalogue on 2026-11-30: 42 models.',
    'CORS (checked October 2026) is open.',
    'There is no such field at the time of writing.',
    'Chats of earlier versions of the app stay.',
    'Stage 1 is the core loop, stage 2 the MCP client.',
    'The maintained SDK was weighed and not taken: its transport makes its own client.',
    'The ways that were considered:',
    'Engines checked for the VM before it was written, none of them fit.',
    '- Images work.\n- **Not checked**: a real LocalAI.',
    'It is wired. Not verified against a real cloud.',
    'Masks: not verified against a real provider here.',
    'Cloning has not been tried against a real server.',
    'Nothing here was measured on AWS; these are the things that grow.',
    'Verified in Chromium only: Firefox is not run.',
    'What that leaves unproven is listed below.',
    'The path must be checked once in a real browser.',
    'It has **not yet been tried with OpenAI itself**, nor in Safari.',
    'What that costs a phone’s battery has not been measured.',
    'Safari, iOS and Firefox are untested.',
    'Tried against a stand-in of ElevenLabs, not yet with the service itself.',
  ])
    assert.ok(historyIn(old).length > 0, old)
  assert.deepEqual(historyIn('# Title\n\nFine.\n\nThe list\nwas offered until then.'), [
    '6: something withdrawn - "was offered until"',
  ])
})

test('the guard leaves what the product does alone', () => {
  for (const ok of [
    'A signature that is not verified is refused.',
    'A file path (`LlamaModelSource.file`) is not checked: it is the host’s own file.',
    'Speaks protocol 2026-07-28 to a server that offers it, 2025-11-25 otherwise.',
    'Flash costs $0.75 / $4.50 (until 2027-01-01, then more).',
    'The answer is checked against the form; labels are measured after trimming.',
    'A tab that has not been seen is read from the saved chat.',
    'A message sent mid-run is weighed with its context; a bare model id is not taken.',
    'The prompt is read on a schedule; a task not tried again fails once.',
    'saved as `voice-2026-11-29-105207.webm`',
  ])
    assert.deepEqual(historyIn(ok), [], ok)
})

test('no source of a published page carries history or notes of ours', () => {
  const found = (PAGES as Page[]).flatMap((page) =>
    historyIn(read(page.source)).map((hit) => `${page.source}:${hit}`),
  )
  assert.deepEqual(found, [], `say what the product does now:\n${found.join('\n')}`)
})

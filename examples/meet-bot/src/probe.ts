import { parseArgs } from 'node:util'
import { meetingOf, type Meeting } from './meet-url.ts'
import { openMeetPage, type MeetPageOptions } from './page/meet.ts'
import { loudness, tone } from './page/sound.ts'
import type { PageState } from './page/state.ts'

// The first thing to learn on a real call, before there is a bot: does Meet let an automated browser
// ask to join as a guest, and does sound go both ways? No model, no key, no account.
//
//   pnpm --filter meet-bot probe https://meet.google.com/abc-defg-hij [--headed] [--name "..."]

export interface ProbeOptions {
  name: string
  headless: boolean
  picture: string
  minutes: number
  /** How long it stays once it is in. */
  callMs?: number
  log?: (line: string) => void
  prepare?: MeetPageOptions['prepare']
  sandbox?: boolean
}

const NEXT: Partial<Record<PageState, string>> = {
  waiting: 'Asked. Admit the guest in the call; look into the second list of requests too.',
  refused: 'Turned down, or nobody answered.',
  'needs-account': 'This meeting takes no guests: allow "ask to join" in its host controls.',
  blocked: 'Meet does not let this browser ask. Try once more with --headed.',
  'no-meeting': 'There is no such meeting.',
  ended: 'Out of the call.',
}

export const probe = async (
  meeting: Meeting,
  {
    name,
    headless,
    picture,
    minutes,
    callMs = 40_000,
    log = console.log,
    prepare,
    sandbox,
  }: ProbeOptions,
): Promise<void> => {
  let loudest = -100
  const started = Date.now()
  const say = (text: string): void =>
    log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s  ${text}`)
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  const meet = await openMeetPage(meeting, {
    label: name,
    headless,
    onHeard: (_track, pcm) => {
      loudest = Math.max(loudest, loudness(pcm))
    },
    ...(prepare && { prepare }),
    ...(sandbox !== undefined && { sandbox }),
  })
  let last: PageState | undefined
  let asked = false
  let inCallAt = 0
  try {
    while (Date.now() - started < minutes * 60_000) {
      const state = await meet.state()
      if (state !== last) {
        say(`${state}. ${NEXT[state] ?? ''}`)
        last = state
        await meet.page.screenshot({ path: picture }).catch(() => {})
      }
      if (state === 'lobby' && !asked) {
        asked = await meet.ask(name)
        say(asked ? 'pressed the button that asks to join' : 'found no button to ask with')
      }
      if (state === 'in-call') {
        inCallAt ||= Date.now()
        await meet.speak(tone(440, 500))
        say(`beeped; the loudest sound heard from the call: ${loudest} dB (-100 is silence)`)
        loudest = -100
        if (Date.now() - inCallAt > callMs) break
        await pause(4000)
      }
      if (['refused', 'needs-account', 'blocked', 'no-meeting', 'ended'].includes(state)) break
      await pause(1000)
    }
  } finally {
    await meet.leave()
    await meet.close()
  }
  say(`Done. The last picture of the page: ${picture} (it may show names: look before sharing).`)
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      headed: { type: 'boolean', default: false },
      name: { type: 'string', default: 'Probe (AI assistant)' },
      picture: { type: 'string', default: 'probe.png' },
      minutes: { type: 'string', default: '5' },
    },
  })
  // pnpm hands a "--" on as an argument.
  const meeting = meetingOf(positionals.find((arg) => arg !== '--'))
  if (!meeting) {
    console.error('Give the link of a meeting: https://meet.google.com/abc-defg-hij')
    process.exit(2)
  }
  await probe(meeting, {
    name: values.name,
    headless: !values.headed,
    picture: values.picture,
    minutes: Number(values.minutes),
  })
}

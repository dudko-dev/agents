import { readdirSync, readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { HEARD_RATE, SPOKEN_RATE } from '../src/page/audio.ts'
import { openMeetPage } from '../src/page/meet.ts'
import { tone } from '../src/page/sound.ts'
import { meetingOf } from '../src/meet-url.ts'
import { createCallAudio } from '../src/voice/audio.ts'
import { act, fakeMeet, until } from './fake-meet.ts'

// What a call costs the machine: `pnpm measure`. The browser and the sound's way in and out, on the
// stand-in for Meet: Meet's own page is much heavier, and pictures of people are not in it.

const read = (path: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** This process and all it started: memory (shared pages counted once), CPU seconds so far. */
const usage = (): { mb: number; cpu: number } => {
  const parents = new Map<number, number>()
  const cpu = new Map<number, number>()
  for (const dir of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    const stat = read(`/proc/${dir}/stat`)
      .replace(/^.*\) /, '')
      .split(' ')
    parents.set(Number(dir), Number(stat[1]))
    cpu.set(Number(dir), (Number(stat[11]) + Number(stat[12])) / 100)
  }
  const ours = (pid: number): boolean =>
    pid === process.pid || (pid > 1 && ours(parents.get(pid) ?? 0))
  const pids = [...parents.keys()].filter(ours)
  const kb = (pid: number) =>
    Number(/^Pss:\s+(\d+)/m.exec(read(`/proc/${pid}/smaps_rollup`))?.[1] ?? 0)
  return {
    mb: Math.round(pids.reduce((sum, pid) => sum + kb(pid), 0) / 1024),
    cpu: pids.reduce((sum, pid) => sum + (cpu.get(pid) ?? 0), 0),
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const call = async (code: string) => {
  const meet = await openMeetPage(meetingOf(`https://meet.google.com/${code}`)!, {
    sandbox: process.env.CHROMIUM_NO_SANDBOX !== '1',
    label: 'Measure',
    prepare: async (context) => {
      await fakeMeet().prepare(context)
      context.on('page', (page) => void (opened = page))
    },
    onHeard: (track, pcm) => sound.heard(track, pcm),
  })
  const sound = createCallAudio((pcm) => void meet.speak(pcm).catch(() => {}))
  await meet.ask('Measure (AI assistant)')
  await until(
    () => meet.state(),
    (s) => s === 'waiting',
    'waiting',
  )
  await act(opened!, 'admit')
  await until(
    () => meet.state(),
    (s) => s === 'in-call',
    'in the call',
  )
  await sound.audio.open({ onAudio: () => {}, onLost: () => {} })
  // It speaks a tenth of the time.
  const speaks = setInterval(() => void meet.speak(tone(1500, 1000, SPOKEN_RATE)), 10_000)
  return () => {
    clearInterval(speaks)
    sound.audio.close()
    return meet.close()
  }
}
let opened: Parameters<typeof act>[0] | undefined

console.log(
  `${cpus().length} x ${cpus()[0]?.model}, Node ${process.version}, heard at ${HEARD_RATE} Hz`,
)
console.log(`no call: ${usage().mb} MB`)
const ends: (() => Promise<unknown>)[] = []
for (const code of ['aaa-aaaa-aaa', 'bbb-bbbb-bbb']) {
  ends.push(await call(code))
  await sleep(10_000)
  const before = usage()
  await sleep(60_000)
  const after = usage()
  const cores = (after.cpu - before.cpu) / 60
  console.log(`${ends.length} call(s): ${after.mb} MB, ${cores.toFixed(2)} of a CPU core`)
}
for (const end of ends) await end()

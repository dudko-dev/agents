import { backendLine } from './policy.ts'
import { of, type Backend, type Capability, type CapabilityRegistry } from './registry.ts'

/**
 * "Voice and search now", for the STATE of every request (`describeState`, read from the registry
 * at each run - never frozen at the agent's build): what speech to text, read aloud, search by
 * meaning and chat on this device can use RIGHT NOW, briefly. So the assistant never says a
 * capability is or is not there from what was true earlier in the conversation. Pure.
 */

export interface NowSwitches {
  /** Dictation or voice messages on (Settings → Voice). */
  speechToText: boolean
  readAloud: boolean
  /** Search by meaning on (Settings → Memory); off = word search only. */
  meaning: boolean
}

/** How many others of a capability are named (a cloud provider lists many). */
const OTHERS = 3

const brief = (list: readonly Backend[]): string => {
  const chosen = list.find((b) => b.isDefault)
  const ready = list.filter((b) => !b.isDefault && b.state.s === 'ready').slice(0, OTHERS)
  const toGet = list
    .filter((b) => !b.isDefault && b.state.s !== 'ready' && b.state.s !== 'unavailable')
    .slice(0, OTHERS)
  const parts = [
    chosen ? `in use: ${backendLine(chosen)}` : 'none chosen in Settings',
    ready.length ? `also ready: ${ready.map(backendLine).join('; ')}` : '',
    toGet.length ? `can be downloaded: ${toGet.map(backendLine).join('; ')}` : '',
  ]
  return parts.filter(Boolean).join(' | ')
}

const line = (
  reg: CapabilityRegistry,
  capability: Capability,
  name: string,
  on: boolean,
): string => {
  const list = of(reg, capability)
  if (!on)
    return `- ${name}: switched off in Settings${list.length ? '' : ' (and no model for it)'}`
  return `- ${name}: ${list.length ? brief(list) : 'no model available'}`
}

/** The lines (empty: nothing to say - an empty registry, before the page computed one). */
export const voiceAndSearchNow = (reg: CapabilityRegistry, s: NowSwitches): string => {
  if (reg.version === 'empty') return ''
  const chatHere = of(reg, 'chat').filter((b) => b.kind === 'device')
  return [
    'Voice and search now (the truth NOW - it wins over anything said earlier in this conversation; never say one of these is or is not available from memory):',
    line(
      reg,
      'transcription',
      'Speech to text (dictation, voice messages, transcribe_audio)',
      s.speechToText,
    ),
    line(reg, 'speech', 'Read aloud (the Listen button on an answer)', s.readAloud),
    line(
      reg,
      'embeddings',
      'Search by meaning (search_files / search_chats; off = by words only)',
      s.meaning,
    ),
    chatHere.length ? `- Chat models on this device: ${brief(chatHere)}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

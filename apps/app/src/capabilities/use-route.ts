import { useMemo } from 'react'
import { routeChatVoice, type Pending, type VoiceSwitches } from './route.ts'
import { useCapabilities } from './store.ts'
import type { ChatVoice } from '../state/use-voice.ts'

/**
 * The chat's voice as the registry routes it now (`route.ts`' `routeChatVoice`): read again
 * whenever the registry changes (a download ended, a key connected) - never resolved on the side.
 */
export const useRoutedVoice = (
  switches: VoiceSwitches,
): { voice: ChatVoice; pending: Pending[] } => {
  const registry = useCapabilities()
  return useMemo(() => routeChatVoice(registry, switches), [registry, switches])
}

import type { Catalog } from '../en.ts'
import fr from './fr.ts'

/**
 * Français (Canada): the French catalog with Québec's usage - « Paramètres », and no space before
 * « ; », « ? » and « ! » (a space stays before « : »).
 */
const tight = (text: string): string => text.replace(/ ?\s([;?!])/g, '$1')

const frCA: Catalog = {
  ...fr,
  'onb.more': 'Vous pourrez connecter d’autres fournisseurs plus tard dans les paramètres.',
  'chat.settings': 'Paramètres',
  'set.title': 'Paramètres',
  'chat.emptyTitle': tight(fr['chat.emptyTitle']),
  'chat.try1': tight(fr['chat.try1']),
  'set.removeConfirm': tight(fr['set.removeConfirm']),
  'err.network': tight(fr['err.network']),
  'awr.mode.askWritesHint': tight(fr['awr.mode.askWritesHint']),
  'awr.cmd.readOnly': tight(fr['awr.cmd.readOnly']),
  'voice.sttCostOpenrouter': tight(fr['voice.sttCostOpenrouter']),
  'voice.notTranscript':
    'Le modèle n’a pas répondu par une transcription de ce qui a été dit : choisissez un autre modèle de parole en texte dans Paramètres → Voix.',
}

export default frCA

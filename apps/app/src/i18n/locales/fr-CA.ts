import type { Catalog } from '../en.ts'
import fr from './fr.ts'

/**
 * Français (Canada): the French catalog with Québec's usage - « Paramètres », and no space before
 * « ; », « ? » and « ! » (a space stays before « : »).
 */
const tight = (text: string): string => text.replace(/ ?\s([;?!])/g, '$1')

const frCA: Catalog = {
  ...fr,
  'od.sttNote': tight(fr['od.sttNote']),
  'od.deleteAskSearch': tight(fr['od.deleteAskSearch']),
  'od.deleteAskVoice': tight(fr['od.deleteAskVoice']),
  'od.errMissing':
    'Le message vocal n’a pas pu être transcrit : le modèle n’est pas sur cet appareil (téléchargez-le dans Paramètres → Voix).',
  'od.consentAsk': tight(fr['od.consentAsk']),
  'od.sttMissing': fr['od.sttMissing'].replace('Réglages', 'Paramètres'),
  'onb.more': 'Vous pourrez connecter d’autres fournisseurs plus tard dans les paramètres.',
  'chat.settings': 'Paramètres',
  'set.title': 'Paramètres',
  'chat.emptyTitle': tight(fr['chat.emptyTitle']),
  'chat.try1': tight(fr['chat.try1']),
  'set.removeConfirm': tight(fr['set.removeConfirm']),
  'err.network': tight(fr['err.network']),
  'voice.sttCostOpenrouter': tight(fr['voice.sttCostOpenrouter']),
  'voice.notTranscript':
    'Le modèle n’a pas répondu par une transcription de ce qui a été dit : choisissez un autre modèle de parole en texte dans Paramètres → Voix.',
  'err.runCutAssumed': fr['err.runCutAssumed'].replace('Réglages', 'Paramètres'),
  'err.toolsRefused': fr['err.toolsRefused'].replace('Réglages', 'Paramètres'),
  'voice.pendingSetup':
    '{model}, choisi dans Paramètres → Voix, ne peut pas fonctionner sur cet appareil : choisissez-y un autre modèle.',
  'voice.pendingAction': 'Paramètres de la voix',
}

export default frCA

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
  'set.hostsNote': tight(fr['set.hostsNote']),
  'set.keyDeleteAsk': tight(fr['set.keyDeleteAsk']),
  'chat.siteBlocked': tight(fr['chat.siteBlocked']),
  'chat.siteBlockedAccess': tight(fr['chat.siteBlockedAccess']),
  'err.network': tight(fr['err.network']),
  'voice.sttCostOpenrouter': tight(fr['voice.sttCostOpenrouter']),
  'voice.notTranscript':
    'Le modèle n’a pas répondu par une transcription de ce qui a été dit : choisissez un autre modèle de parole en texte dans Paramètres → Voix.',
  'err.runCutAssumed': fr['err.runCutAssumed'].replace('Réglages', 'Paramètres'),
  'err.toolsRefused': fr['err.toolsRefused'].replace('Réglages', 'Paramètres'),
  'voice.pendingSetup':
    '{model}, choisi dans Paramètres → Voix, ne peut pas fonctionner sur cet appareil : choisissez-y un autre modèle.',
  'voice.pendingAction': 'Paramètres de la voix',
  'talk.strictHint': tight(fr['talk.strictHint']),
  'self.connectMcpNote': 'Ne connectez qu’un serveur de confiance : ses réponses vont au modèle.',
  'self.serverOffText': 'Le serveur reste dans la liste; l’assistant ne reçoit plus ses outils.',
  'self.connectProviderText': 'Vous y saisissez la clé vous-même; l’assistant ne la voit jamais.',
  'self.openSettings': 'Ouvrir une page des paramètres',
  'self.openSettingsText': 'Affiche la page; ne change rien par elle-même.',
  'self.toolsWhere':
    'Vous voyez chaque changement avant qu’il soit fait. Se règle dans l’onglet « Serveurs MCP », sous « Paramètres de l’application ».',
}

export default frCA

import type { AgentLabelCatalog } from '../types.js'
import { catalog as fr } from './fr.js'

const tight = (text: string): string => text.replace(/ ?\s([;?!])/g, '$1')

/**
 * Français (Canada) (`fr-CA`): the French catalog with Québec's usage - no space before « ; », « ? » and
 * « ! » (a space stays before « : »).
 */
export const catalog: AgentLabelCatalog = {
  ...fr,
  'mode.askWritesHint': tight(fr['mode.askWritesHint'] as string),
  'cmd.readOnly': tight(fr['cmd.readOnly'] as string),
  'dm.overLimit': tight(fr['dm.overLimit'] as string),
  appDownloadNote: tight(fr.appDownloadNote as string),
  hostSettingsTitle: 'Paramètres de l’application',
  'voice.lead': tight(fr['voice.lead'] as string),
  'voice.autopilotWarningNote': tight(fr['voice.autopilotWarningNote'] as string),
  'voice.allowTitle': tight(fr['voice.allowTitle'] as string),
  siteAlwaysNote: '« Toujours » ajoute le site à la liste dans les paramètres.',
}

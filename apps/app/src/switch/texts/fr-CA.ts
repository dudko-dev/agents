import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Déplacement de vos données vers le nouveau stockage',
  'moving.keep': 'Gardez cet onglet ouvert.',
  'moving.resumed': 'Reprise du déplacement.',
  'tab.busy':
    'Un autre onglet de l’application travaille sur vos données. Cette page continuera quand il aura terminé.',
  'tabs.close': 'Fermez les autres onglets de l’application pour continuer.',
  'run.title': 'Une réponse est en train de s’écrire dans un autre onglet',
  'run.body': 'Le déplacement de vos données commencera quand elle sera terminée.',
  'run.notNow': 'Pas maintenant',
  'notNow.note':
    '« {notNow} » ouvre l’application avec vos données telles qu’elles sont, et la question reviendra au prochain démarrage.',
  'gone.title': 'Aucune donnée enregistrée n’a été trouvée sur cet appareil',
  'gone.body':
    'Si vous avez déjà utilisé l’application dans ce navigateur, ses données ont été supprimées : vous pouvez restaurer une copie de sauvegarde. Ou repartir à zéro.',
  'gone.empty': 'Repartir à zéro',
  'copy.title': 'Une copie plus ancienne de vos données est encore sur cet appareil',
  'copy.body':
    'Le nouveau stockage de l’application est vide. Vous pouvez récupérer l’ancienne copie ou repartir à zéro.',
  'copy.changed': 'L’ancienne copie a été modifiée pour la dernière fois : {date}.',
  'copy.bring': 'La récupérer',
  'wiped.title': 'Une autre version de l’application a tout supprimé',
  'wiped.body':
    'Une partie de vos données est encore là. Supprimer aussi le reste, ou le conserver?',
  'wiped.delete': 'Supprimer le reste',
  'wiped.keep': 'Le conserver',
  'error.title': 'Impossible d’ouvrir les données de l’application',
  'error.body': 'Réessayez. Si cela ne suffit pas, vous pouvez tout supprimer et recommencer.',
  'error.halfMade':
    'Une partie de vos données n’est pas complète, elles n’ont donc pas été déplacées. Rien n’a été supprimé.',
  'banner.noRoom':
    'Il n’y a pas assez d’espace libre pour déplacer vos données vers le nouveau stockage. Elles sont utilisées comme avant.',
  'banner.noEstimate':
    'Ce navigateur ne peut pas indiquer l’espace libre; vos données n’ont donc pas été déplacées vers le nouveau stockage.',
  'banner.noLocks':
    'Ce navigateur ne peut pas déplacer vos données vers le nouveau stockage. Elles sont utilisées comme avant.',
  'banner.otherTab':
    'Fermez les autres onglets de l’application pour que vos données puissent être déplacées vers le nouveau stockage.',
  'banner.failed':
    'Vos données n’ont pas pu être déplacées vers le nouveau stockage cette fois. Elles sont utilisées comme avant, et le prochain démarrage réessaiera.',
  'banner.wontOpen': 'Le nouveau stockage ne s’ouvre pas. Vos données sont utilisées comme avant.',
}

export default texts

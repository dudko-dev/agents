import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Ihre Daten werden in den neuen Speicher verschoben',
  'moving.keep': 'Lassen Sie diesen Tab geöffnet.',
  'moving.resumed': 'Das Verschieben geht weiter.',
  'tab.busy':
    'Ein anderer Tab der App arbeitet mit Ihren Daten. Diese Seite macht weiter, sobald er fertig ist.',
  'tabs.close': 'Schließen Sie die anderen Tabs der App, um fortzufahren.',
  'run.title': 'In einem anderen Tab wird gerade eine Antwort geschrieben',
  'run.body': 'Das Verschieben Ihrer Daten beginnt, wenn sie fertig ist.',
  'run.notNow': 'Nicht jetzt',
  'notNow.note':
    '„{notNow}“ öffnet die App mit Ihren Daten, wie sie sind, und fragt beim nächsten Start wieder.',
  'gone.title': 'Auf diesem Gerät wurden keine gespeicherten Daten gefunden',
  'gone.body':
    'Falls Sie die App schon in diesem Browser benutzt haben, wurden ihre Daten entfernt: Sie können eine Sicherung wiederherstellen. Oder leer beginnen.',
  'gone.empty': 'Leer beginnen',
  'copy.title': 'Auf diesem Gerät liegt noch eine ältere Kopie Ihrer Daten',
  'copy.body':
    'Der neue Speicher der App ist leer. Sie können die ältere Kopie zurückholen oder leer beginnen.',
  'copy.changed': 'Die ältere Kopie wurde zuletzt geändert: {date}.',
  'copy.bring': 'Zurückholen',
  'wiped.title': 'Eine andere Version der App hat alles gelöscht',
  'wiped.body': 'Ein Teil Ihrer Daten ist noch hier. Auch den Rest löschen oder behalten?',
  'wiped.delete': 'Rest löschen',
  'wiped.keep': 'Behalten',
  'error.title': 'Die Daten der App lassen sich nicht öffnen',
  'error.body':
    'Versuchen Sie es erneut. Wenn das nicht hilft, können Sie alles löschen und neu beginnen.',
  'error.halfMade':
    'Ein Teil Ihrer Daten ist nicht vollständig und wurde deshalb nicht umgezogen. Nichts wurde gelöscht.',
  'banner.noRoom':
    'Für das Verschieben Ihrer Daten in den neuen Speicher ist nicht genug Platz frei. Sie werden wie bisher verwendet.',
  'banner.noEstimate':
    'Dieser Browser kann nicht sagen, wie viel Platz frei ist. Ihre Daten wurden deshalb nicht in den neuen Speicher verschoben.',
  'banner.noLocks':
    'Dieser Browser kann Ihre Daten nicht in den neuen Speicher verschieben. Sie werden wie bisher verwendet.',
  'banner.otherTab':
    'Schließen Sie die anderen Tabs der App, damit Ihre Daten in den neuen Speicher verschoben werden können.',
  'banner.failed':
    'Ihre Daten konnten diesmal nicht in den neuen Speicher verschoben werden. Sie werden wie bisher verwendet, und beim nächsten Start wird es erneut versucht.',
  'banner.wontOpen':
    'Der neue Speicher lässt sich nicht öffnen. Ihre Daten werden wie bisher verwendet.',
}

export default texts

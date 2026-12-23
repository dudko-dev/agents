import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Flytter dataene dine til det nye lageret',
  'moving.keep': 'La denne fanen være åpen.',
  'moving.resumed': 'Fortsetter flyttingen.',
  'tab.busy':
    'En annen fane i appen arbeider med dataene dine. Denne siden fortsetter når den er ferdig.',
  'tabs.close': 'Lukk de andre fanene i appen for å fortsette.',
  'run.title': 'Et svar skrives i en annen fane',
  'run.body': 'Flyttingen av dataene dine starter når det er ferdig.',
  'run.notNow': 'Ikke nå',
  'gone.title': 'Det som var her, finnes ikke lenger på denne enheten',
  'gone.body':
    'Appens data i denne nettleseren er fjernet. Du kan gjenopprette en sikkerhetskopi eller starte tomt.',
  'gone.empty': 'Start tomt',
  'copy.title': 'Det ligger fortsatt en eldre kopi av dataene dine på denne enheten',
  'copy.body': 'Appens nye lager er tomt. Du kan hente tilbake den eldre kopien eller starte tomt.',
  'copy.changed': 'Den eldre kopien ble sist endret: {date}.',
  'copy.bring': 'Hent den tilbake',
  'wiped.title': 'En annen versjon av appen har slettet alt',
  'wiped.body': 'Noen av dataene dine er her fortsatt. Slette resten også, eller beholde den?',
  'wiped.delete': 'Slett resten',
  'wiped.keep': 'Behold',
  'error.title': 'Appens data kan ikke åpnes',
  'error.body': 'Prøv igjen. Hjelper det ikke, kan du slette alt og starte på nytt.',
  'banner.noRoom':
    'Det er ikke nok ledig plass til å flytte dataene dine til det nye lageret. De brukes som før.',
  'banner.noEstimate':
    'Denne nettleseren kan ikke si hvor mye plass som er ledig, så dataene dine er ikke flyttet til det nye lageret.',
  'banner.noLocks':
    'Denne nettleseren kan ikke flytte dataene dine til det nye lageret. De brukes som før.',
  'banner.otherTab':
    'Lukk de andre fanene i appen, slik at dataene dine kan flyttes til det nye lageret.',
  'banner.failed':
    'Dataene dine kunne ikke flyttes til det nye lageret denne gangen. De brukes som før, og neste start prøver igjen.',
  'banner.wontOpen': 'Det nye lageret lar seg ikke åpne. Dataene dine brukes som før.',
}

export default texts

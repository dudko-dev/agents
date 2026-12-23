import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Flytter dine data til det nye lager',
  'moving.keep': 'Hold denne fane åben.',
  'moving.resumed': 'Fortsætter flytningen.',
  'tab.busy':
    'En anden fane i appen arbejder med dine data. Denne side fortsætter, når den er færdig.',
  'tabs.close': 'Luk appens andre faner for at fortsætte.',
  'run.title': 'Et svar bliver skrevet i en anden fane',
  'run.body': 'Flytningen af dine data begynder, når det er færdigt.',
  'run.notNow': 'Ikke nu',
  'notNow.note':
    '“{notNow}” åbner appen med dine data, som de er, og spørger igen ved næste start.',
  'gone.title': 'Der blev ikke fundet gemte data på denne enhed',
  'gone.body':
    'Hvis du har brugt appen i denne browser før, er dens data blevet fjernet: du kan gendanne en sikkerhedskopi. Eller begynde forfra.',
  'gone.empty': 'Begynd forfra',
  'copy.title': 'Der ligger stadig en ældre kopi af dine data på denne enhed',
  'copy.body':
    'Appens nye lager er tomt. Du kan hente den ældre kopi tilbage eller begynde forfra.',
  'copy.changed': 'Den ældre kopi blev sidst ændret: {date}.',
  'copy.bring': 'Hent den tilbage',
  'wiped.title': 'En anden version af appen har slettet alt',
  'wiped.body': 'Nogle af dine data er her stadig. Skal resten også slettes eller beholdes?',
  'wiped.delete': 'Slet resten',
  'wiped.keep': 'Behold',
  'error.title': 'Appens data kan ikke åbnes',
  'error.body': 'Prøv igen. Hjælper det ikke, kan du slette alt og begynde forfra.',
  'error.halfMade': 'En del af dine data er ikke hel, så de blev ikke flyttet. Intet er slettet.',
  'banner.noRoom':
    'Der er ikke nok ledig plads til at flytte dine data til det nye lager. De bruges som før.',
  'banner.noEstimate':
    'Denne browser kan ikke oplyse, hvor meget plads der er ledig, så dine data er ikke flyttet til det nye lager.',
  'banner.noLocks': 'Denne browser kan ikke flytte dine data til det nye lager. De bruges som før.',
  'banner.otherTab': 'Luk appens andre faner, så dine data kan flyttes til det nye lager.',
  'banner.failed':
    'Dine data kunne ikke flyttes til det nye lager denne gang. De bruges som før, og næste start prøver igen.',
  'banner.wontOpen': 'Det nye lager kan ikke åbnes. Dine data bruges som før.',
}

export default texts

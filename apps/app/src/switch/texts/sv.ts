import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Flyttar dina data till den nya lagringen',
  'moving.keep': 'Låt den här fliken vara öppen.',
  'moving.resumed': 'Fortsätter flytten.',
  'tab.busy':
    'En annan flik i appen arbetar med dina data. Den här sidan fortsätter när den är klar.',
  'tabs.close': 'Stäng appens andra flikar för att fortsätta.',
  'run.title': 'Ett svar skrivs i en annan flik',
  'run.body': 'Flytten av dina data börjar när det är klart.',
  'run.notNow': 'Inte nu',
  'notNow.note': '”{notNow}” öppnar appen med dina data som de är och frågar igen vid nästa start.',
  'gone.title': 'Inga sparade data hittades på den här enheten',
  'gone.body':
    'Om du har använt appen i den här webbläsaren förut har dess data tagits bort: du kan återställa en säkerhetskopia. Eller börja tomt.',
  'gone.empty': 'Börja tomt',
  'copy.title': 'Det finns fortfarande en äldre kopia av dina data på enheten',
  'copy.body':
    'Appens nya lagring är tom. Du kan hämta tillbaka den äldre kopian eller börja tomt.',
  'copy.changed': 'Den äldre kopian ändrades senast: {date}.',
  'copy.bring': 'Hämta tillbaka',
  'wiped.title': 'En annan version av appen har raderat allt',
  'wiped.body': 'En del av dina data finns kvar. Radera resten också eller behålla den?',
  'wiped.delete': 'Radera resten',
  'wiped.keep': 'Behåll',
  'error.title': 'Appens data kan inte öppnas',
  'error.body': 'Försök igen. Om det inte hjälper kan du radera allt och börja om.',
  'error.halfMade':
    'En del av dina data är inte hel, så de flyttades inte. Ingenting har raderats.',
  'banner.noRoom':
    'Det finns inte tillräckligt med ledigt utrymme för att flytta dina data till den nya lagringen. De används som förut.',
  'banner.noEstimate':
    'Den här webbläsaren kan inte säga hur mycket utrymme som är ledigt, så dina data har inte flyttats till den nya lagringen.',
  'banner.noLocks':
    'Den här webbläsaren kan inte flytta dina data till den nya lagringen. De används som förut.',
  'banner.otherTab':
    'Stäng appens andra flikar så att dina data kan flyttas till den nya lagringen.',
  'banner.failed':
    'Dina data kunde inte flyttas till den nya lagringen den här gången. De används som förut, och nästa start försöker igen.',
  'banner.wontOpen': 'Den nya lagringen går inte att öppna. Dina data används som förut.',
}

export default texts

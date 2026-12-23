import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Premještanje vaših podataka u novu pohranu',
  'moving.keep': 'Ne zatvarajte ovu karticu.',
  'moving.resumed': 'Nastavljamo premještanje.',
  'tab.busy':
    'S vašim podacima radi druga kartica aplikacije. Ova će stranica nastaviti kad ona završi.',
  'tabs.close': 'Za nastavak zatvorite ostale kartice aplikacije.',
  'run.title': 'U drugoj kartici nastaje odgovor',
  'run.body': 'Premještanje podataka počet će kad bude gotov.',
  'run.notNow': 'Ne sada',
  'notNow.note':
    '„{notNow}” otvara aplikaciju s vašim podacima kakvi jesu i pitat će ponovno pri sljedećem pokretanju.',
  'gone.title': 'Na ovom uređaju nisu pronađeni spremljeni podaci',
  'gone.body':
    'Ako ste već koristili aplikaciju u ovom pregledniku, njezini su podaci uklonjeni: možete vratiti sigurnosnu kopiju. Ili početi ispočetka.',
  'gone.empty': 'Počni ispočetka',
  'copy.title': 'Na ovom je uređaju još starija kopija vaših podataka',
  'copy.body':
    'Nova pohrana aplikacije je prazna. Možete vratiti stariju kopiju ili početi ispočetka.',
  'copy.changed': 'Starija kopija zadnji je put promijenjena: {date}.',
  'copy.bring': 'Vrati je',
  'wiped.title': 'Druga verzija aplikacije sve je izbrisala',
  'wiped.body': 'Dio vaših podataka još je ovdje. Izbrisati i ostatak ili ga zadržati?',
  'wiped.delete': 'Izbriši ostatak',
  'wiped.keep': 'Zadrži',
  'error.title': 'Podatke aplikacije nije moguće otvoriti',
  'error.body': 'Pokušajte ponovno. Ako ne pomogne, možete sve izbrisati i početi ispočetka.',
  'error.halfMade': 'Dio vaših podataka nije potpun pa nisu premješteni. Ništa nije izbrisano.',
  'banner.noRoom':
    'Nema dovoljno slobodnog prostora za premještanje podataka u novu pohranu. Koriste se kao i prije.',
  'banner.noEstimate':
    'Ovaj preglednik ne može reći koliko je prostora slobodno, pa podaci nisu premješteni u novu pohranu.',
  'banner.noLocks':
    'Ovaj preglednik ne može premjestiti podatke u novu pohranu. Koriste se kao i prije.',
  'banner.otherTab':
    'Zatvorite ostale kartice aplikacije kako bi se podaci mogli premjestiti u novu pohranu.',
  'banner.failed':
    'Ovaj put podatke nije bilo moguće premjestiti u novu pohranu. Koriste se kao i prije, a pri sljedećem pokretanju pokušat će se ponovno.',
  'banner.wontOpen': 'Nova se pohrana ne otvara. Vaši se podaci koriste kao i prije.',
}

export default texts

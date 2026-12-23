import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Tietojasi siirretään uuteen tallennustilaan',
  'moving.keep': 'Pidä tämä välilehti auki.',
  'moving.resumed': 'Siirto jatkuu.',
  'tab.busy':
    'Sovelluksen toinen välilehti käsittelee tietojasi. Tämä sivu jatkaa, kun se on valmis.',
  'tabs.close': 'Jatka sulkemalla sovelluksen muut välilehdet.',
  'run.title': 'Toisessa välilehdessä kirjoitetaan vastausta',
  'run.body': 'Tietojen siirto alkaa, kun se on valmis.',
  'run.notNow': 'Ei nyt',
  'notNow.note':
    '”{notNow}” avaa sovelluksen tietojesi nykyisellä tilalla ja kysyy uudelleen seuraavalla käynnistyksellä.',
  'gone.title': 'Tältä laitteelta ei löytynyt tallennettuja tietoja',
  'gone.body':
    'Jos olet käyttänyt sovellusta tässä selaimessa aiemmin, sen tiedot on poistettu: voit palauttaa varmuuskopion. Tai aloittaa tyhjästä.',
  'gone.empty': 'Aloita tyhjästä',
  'copy.title': 'Tällä laitteella on vielä vanhempi kopio tiedoistasi',
  'copy.body':
    'Sovelluksen uusi tallennustila on tyhjä. Voit palauttaa vanhemman kopion tai aloittaa tyhjästä.',
  'copy.changed': 'Vanhempaa kopiota muutettiin viimeksi: {date}.',
  'copy.bring': 'Palauta se',
  'wiped.title': 'Sovelluksen toinen versio poisti kaiken',
  'wiped.body': 'Osa tiedoistasi on vielä täällä. Poistetaanko loputkin vai säilytetäänkö ne?',
  'wiped.delete': 'Poista loput',
  'wiped.keep': 'Säilytä',
  'error.title': 'Sovelluksen tietoja ei voi avata',
  'error.body': 'Yritä uudelleen. Jos se ei auta, voit poistaa kaiken ja aloittaa alusta.',
  'error.halfMade':
    'Osa tiedoistasi ei ole kokonaisia, joten niitä ei siirretty. Mitään ei poistettu.',
  'banner.noRoom':
    'Vapaata tilaa ei ole tarpeeksi tietojen siirtämiseen uuteen tallennustilaan. Niitä käytetään kuten ennenkin.',
  'banner.noEstimate':
    'Tämä selain ei osaa kertoa, paljonko tilaa on vapaana, joten tietojasi ei siirretty uuteen tallennustilaan.',
  'banner.noLocks':
    'Tämä selain ei voi siirtää tietojasi uuteen tallennustilaan. Niitä käytetään kuten ennenkin.',
  'banner.otherTab':
    'Sulje sovelluksen muut välilehdet, jotta tietosi voidaan siirtää uuteen tallennustilaan.',
  'banner.failed':
    'Tietojasi ei tällä kertaa voitu siirtää uuteen tallennustilaan. Niitä käytetään kuten ennenkin, ja seuraavalla käynnistyksellä yritetään uudelleen.',
  'banner.wontOpen': 'Uusi tallennustila ei avaudu. Tietojasi käytetään kuten ennenkin.',
}

export default texts

import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Az adatai áthelyezése az új tárolóba',
  'moving.keep': 'Hagyja nyitva ezt a lapot.',
  'moving.resumed': 'Folytatjuk az áthelyezést.',
  'tab.busy':
    'Az alkalmazás egy másik lapja dolgozik az adataival. Ez az oldal akkor folytatja, amikor az végzett.',
  'tabs.close': 'A folytatáshoz zárja be az alkalmazás többi lapját.',
  'run.title': 'Egy másik lapon válasz készül',
  'run.body': 'Az adatok áthelyezése akkor kezdődik, amikor elkészült.',
  'run.notNow': 'Most nem',
  'notNow.note':
    'A(z) „{notNow}” a jelenlegi adataival nyitja meg az alkalmazást, és a következő indításkor újra megkérdezi.',
  'gone.title': 'Ezen az eszközön nem találhatók mentett adatok',
  'gone.body':
    'Ha korábban már használta az alkalmazást ebben a böngészőben, az adatait eltávolították: visszaállíthat egy biztonsági mentést. Vagy üresen kezdhet.',
  'gone.empty': 'Üres kezdés',
  'copy.title': 'Ezen az eszközön még megvan adatai egy régebbi másolata',
  'copy.body':
    'Az alkalmazás új tárolója üres. Visszahozhatja a régebbi másolatot, vagy üresen kezdhet.',
  'copy.changed': 'A régebbi másolat utolsó módosítása: {date}.',
  'copy.bring': 'Visszahozás',
  'wiped.title': 'Az alkalmazás egy másik verziója mindent törölt',
  'wiped.body': 'Az adatai egy része még itt van. Törli a többit is, vagy megtartja?',
  'wiped.delete': 'A többi törlése',
  'wiped.keep': 'Megtartás',
  'error.title': 'Az alkalmazás adatai nem nyithatók meg',
  'error.body': 'Próbálja újra. Ha nem segít, mindent törölhet, és elölről kezdheti.',
  'error.halfMade': 'Az adatai egy része hiányos, ezért nem került át. Semmi sem törlődött.',
  'banner.noRoom':
    'Nincs elég szabad hely az adatok új tárolóba helyezéséhez. Ugyanúgy használjuk őket, mint eddig.',
  'banner.noEstimate':
    'Ez a böngésző nem tudja megmondani, mennyi a szabad hely, ezért az adatok nem kerültek át az új tárolóba.',
  'banner.noLocks':
    'Ez a böngésző nem tudja az adatokat az új tárolóba helyezni. Ugyanúgy használjuk őket, mint eddig.',
  'banner.otherTab':
    'Zárja be az alkalmazás többi lapját, hogy az adatokat át lehessen helyezni az új tárolóba.',
  'banner.failed':
    'Ezúttal nem sikerült az adatokat az új tárolóba helyezni. Ugyanúgy használjuk őket, mint eddig, és a következő indításkor újra próbáljuk.',
  'banner.wontOpen': 'Az új tároló nem nyílik meg. Az adatait ugyanúgy használjuk, mint eddig.',
}

export default texts

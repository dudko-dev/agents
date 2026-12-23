import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Presúvanie vašich údajov do nového úložiska',
  'moving.keep': 'Nechajte túto kartu otvorenú.',
  'moving.resumed': 'Pokračujeme v presune.',
  'tab.busy':
    'S vašimi údajmi pracuje iná karta aplikácie. Táto stránka bude pokračovať, keď skončí.',
  'tabs.close': 'Ak chcete pokračovať, zatvorte ostatné karty aplikácie.',
  'run.title': 'V inej karte sa píše odpoveď',
  'run.body': 'Presun údajov sa začne, keď bude hotová.',
  'run.notNow': 'Teraz nie',
  'notNow.note':
    '„{notNow}“ otvorí aplikáciu s vašimi údajmi tak, ako sú, a pri ďalšom spustení sa opýta znova.',
  'gone.title': 'V tomto zariadení sa nenašli žiadne uložené údaje',
  'gone.body':
    'Ak ste aplikáciu v tomto prehliadači už používali, jej údaje boli odstránené: môžete obnoviť zálohu. Alebo začať s prázdnou aplikáciou.',
  'gone.empty': 'Začať s prázdnou',
  'copy.title': 'V tomto zariadení je ešte staršia kópia vašich údajov',
  'copy.body':
    'Nové úložisko aplikácie je prázdne. Môžete staršiu kópiu vrátiť alebo začať s prázdnou aplikáciou.',
  'copy.changed': 'Staršia kópia bola naposledy zmenená: {date}.',
  'copy.bring': 'Vrátiť ju',
  'wiped.title': 'Iná verzia aplikácie všetko vymazala',
  'wiped.body': 'Časť vašich údajov tu stále je. Vymazať aj zvyšok, alebo ho ponechať?',
  'wiped.delete': 'Vymazať zvyšok',
  'wiped.keep': 'Ponechať',
  'error.title': 'Údaje aplikácie sa nedajú otvoriť',
  'error.body': 'Skúste to znova. Ak to nepomôže, môžete všetko vymazať a začať odznova.',
  'error.halfMade': 'Časť vašich údajov nie je úplná, preto neboli presunuté. Nič nebolo vymazané.',
  'banner.noRoom':
    'Na presun údajov do nového úložiska nie je dosť voľného miesta. Používajú sa ako predtým.',
  'banner.noEstimate':
    'Tento prehliadač nevie povedať, koľko je voľného miesta, preto sa údaje do nového úložiska nepresunuli.',
  'banner.noLocks':
    'Tento prehliadač nedokáže presunúť údaje do nového úložiska. Používajú sa ako predtým.',
  'banner.otherTab':
    'Zatvorte ostatné karty aplikácie, aby sa údaje dali presunúť do nového úložiska.',
  'banner.failed':
    'Tentoraz sa údaje do nového úložiska nepodarilo presunúť. Používajú sa ako predtým a pri ďalšom spustení to skúsime znova.',
  'banner.wontOpen': 'Nové úložisko sa nedá otvoriť. Vaše údaje sa používajú ako predtým.',
}

export default texts

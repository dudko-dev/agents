import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Przenoszenie Twoich danych do nowego magazynu',
  'moving.keep': 'Nie zamykaj tej karty.',
  'moving.resumed': 'Kontynuujemy przenoszenie.',
  'tab.busy':
    'Na Twoich danych pracuje inna karta aplikacji. Ta strona ruszy dalej, gdy tamta skończy.',
  'tabs.close': 'Aby kontynuować, zamknij inne karty aplikacji.',
  'run.title': 'W innej karcie powstaje odpowiedź',
  'run.body': 'Przenoszenie danych zacznie się, gdy będzie gotowa.',
  'run.notNow': 'Nie teraz',
  'gone.title': 'Tego, co tu było, nie ma już na tym urządzeniu',
  'gone.body':
    'Dane aplikacji w tej przeglądarce zostały usunięte. Możesz przywrócić kopię zapasową albo zacząć od zera.',
  'gone.empty': 'Zacznij od zera',
  'copy.title': 'Na tym urządzeniu jest jeszcze starsza kopia Twoich danych',
  'copy.body':
    'Nowy magazyn aplikacji jest pusty. Możesz przywrócić starszą kopię albo zacząć od zera.',
  'copy.changed': 'Starszą kopię zmieniono ostatnio: {date}.',
  'copy.bring': 'Przywróć ją',
  'wiped.title': 'Inna wersja aplikacji usunęła wszystko',
  'wiped.body': 'Część Twoich danych nadal tu jest. Usunąć też resztę czy ją zachować?',
  'wiped.delete': 'Usuń resztę',
  'wiped.keep': 'Zachowaj',
  'error.title': 'Nie można otworzyć danych aplikacji',
  'error.body': 'Spróbuj ponownie. Jeśli to nie pomoże, możesz usunąć wszystko i zacząć od nowa.',
  'banner.noRoom':
    'Brakuje wolnego miejsca, aby przenieść dane do nowego magazynu. Są używane tak jak wcześniej.',
  'banner.noEstimate':
    'Ta przeglądarka nie potrafi podać, ile jest wolnego miejsca, więc dane nie zostały przeniesione do nowego magazynu.',
  'banner.noLocks':
    'Ta przeglądarka nie może przenieść danych do nowego magazynu. Są używane tak jak wcześniej.',
  'banner.otherTab':
    'Zamknij inne karty aplikacji, aby można było przenieść dane do nowego magazynu.',
  'banner.failed':
    'Tym razem nie udało się przenieść danych do nowego magazynu. Są używane tak jak wcześniej, a przy następnym uruchomieniu spróbujemy znowu.',
  'banner.wontOpen': 'Nowy magazyn się nie otwiera. Twoje dane są używane tak jak wcześniej.',
}

export default texts

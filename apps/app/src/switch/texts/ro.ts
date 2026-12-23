import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Se mută datele în noua stocare',
  'moving.keep': 'Păstrează această filă deschisă.',
  'moving.resumed': 'Continuăm mutarea.',
  'tab.busy':
    'O altă filă a aplicației lucrează cu datele tale. Această pagină continuă când ea termină.',
  'tabs.close': 'Închide celelalte file ale aplicației pentru a continua.',
  'run.title': 'În altă filă se scrie un răspuns',
  'run.body': 'Mutarea datelor începe când răspunsul este gata.',
  'run.notNow': 'Nu acum',
  'gone.title': 'Ce era aici nu mai este pe acest dispozitiv',
  'gone.body':
    'Datele aplicației din acest browser au fost șterse. Poți restaura o copie de rezervă sau poți începe de la zero.',
  'gone.empty': 'Începe de la zero',
  'copy.title': 'Pe acest dispozitiv mai există o copie veche a datelor tale',
  'copy.body':
    'Noua stocare a aplicației este goală. Poți aduce înapoi copia veche sau poți începe de la zero.',
  'copy.changed': 'Copia veche a fost modificată ultima oară: {date}.',
  'copy.bring': 'Adu-o înapoi',
  'wiped.title': 'Altă versiune a aplicației a șters totul',
  'wiped.body': 'O parte din datele tale încă există. Ștergi și restul sau îl păstrezi?',
  'wiped.delete': 'Șterge restul',
  'wiped.keep': 'Păstrează',
  'error.title': 'Datele aplicației nu pot fi deschise',
  'error.body': 'Încearcă din nou. Dacă nu ajută, poți șterge totul și o poți lua de la capăt.',
  'banner.noRoom':
    'Nu există destul spațiu liber pentru mutarea datelor în noua stocare. Sunt folosite ca înainte.',
  'banner.noEstimate':
    'Acest browser nu poate spune cât spațiu este liber, așa că datele nu au fost mutate în noua stocare.',
  'banner.noLocks': 'Acest browser nu poate muta datele în noua stocare. Sunt folosite ca înainte.',
  'banner.otherTab':
    'Închide celelalte file ale aplicației pentru ca datele să poată fi mutate în noua stocare.',
  'banner.failed':
    'De data aceasta datele nu au putut fi mutate în noua stocare. Sunt folosite ca înainte, iar la următoarea pornire se încearcă din nou.',
  'banner.wontOpen': 'Noua stocare nu se deschide. Datele tale sunt folosite ca înainte.',
}

export default texts

import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Spostamento dei tuoi dati nel nuovo archivio',
  'moving.keep': 'Tieni aperta questa scheda.',
  'moving.resumed': 'Lo spostamento riprende.',
  'tab.busy':
    'Un’altra scheda dell’app sta lavorando sui tuoi dati. Questa pagina continuerà quando avrà finito.',
  'tabs.close': 'Chiudi le altre schede dell’app per continuare.',
  'run.title': 'In un’altra scheda si sta scrivendo una risposta',
  'run.body': 'Lo spostamento dei dati inizierà quando sarà pronta.',
  'run.notNow': 'Non ora',
  'notNow.note':
    '“{notNow}” apre l’app con i tuoi dati così come sono e lo richiede al prossimo avvio.',
  'gone.title': 'Su questo dispositivo non sono stati trovati dati salvati',
  'gone.body':
    'Se hai già usato l’app in questo browser, i suoi dati sono stati rimossi: puoi ripristinare un backup. Oppure ricominciare da zero.',
  'gone.empty': 'Ricomincia da zero',
  'copy.title': 'Su questo dispositivo c’è ancora una copia precedente dei tuoi dati',
  'copy.body':
    'Il nuovo archivio dell’app è vuoto. Puoi recuperare la copia precedente o ricominciare da zero.',
  'copy.changed': 'La copia precedente è stata modificata l’ultima volta: {date}.',
  'copy.bring': 'Recuperala',
  'wiped.title': 'Un’altra versione dell’app ha eliminato tutto',
  'wiped.body': 'Una parte dei tuoi dati è ancora qui. Eliminare anche il resto o tenerlo?',
  'wiped.delete': 'Elimina il resto',
  'wiped.keep': 'Tienilo',
  'error.title': 'Impossibile aprire i dati dell’app',
  'error.body': 'Riprova. Se non serve, puoi eliminare tutto e ricominciare.',
  'error.halfMade':
    'Una parte dei tuoi dati non è completa, quindi non sono stati spostati. Non è stato eliminato nulla.',
  'banner.noRoom':
    'Non c’è abbastanza spazio libero per spostare i dati nel nuovo archivio. Vengono usati come prima.',
  'banner.noEstimate':
    'Questo browser non sa dire quanto spazio è libero, quindi i tuoi dati non sono stati spostati nel nuovo archivio.',
  'banner.noLocks':
    'Questo browser non può spostare i tuoi dati nel nuovo archivio. Vengono usati come prima.',
  'banner.otherTab':
    'Chiudi le altre schede dell’app perché i tuoi dati possano essere spostati nel nuovo archivio.',
  'banner.failed':
    'Questa volta non è stato possibile spostare i dati nel nuovo archivio. Vengono usati come prima e al prossimo avvio si riproverà.',
  'banner.wontOpen': 'Il nuovo archivio non si apre. I tuoi dati vengono usati come prima.',
}

export default texts

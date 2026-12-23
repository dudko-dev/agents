import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Moviendo tus datos al nuevo almacenamiento',
  'moving.keep': 'Deja abierta esta pestaña.',
  'moving.resumed': 'Continuamos con el traslado.',
  'tab.busy':
    'Otra pestaña de la app está trabajando con tus datos. Esta página seguirá cuando termine.',
  'tabs.close': 'Cierra las demás pestañas de la app para continuar.',
  'run.title': 'Se está escribiendo una respuesta en otra pestaña',
  'run.body': 'El traslado de tus datos comenzará cuando esté lista.',
  'run.notNow': 'Ahora no',
  'gone.title': 'Lo que había aquí ya no está en este dispositivo',
  'gone.body':
    'Se eliminaron los datos de la app en este navegador. Puedes restaurar una copia de seguridad o empezar de cero.',
  'gone.empty': 'Empezar de cero',
  'copy.title': 'En este dispositivo queda una copia anterior de tus datos',
  'copy.body':
    'El nuevo almacenamiento de la app está vacío. Puedes recuperar la copia anterior o empezar de cero.',
  'copy.changed': 'La copia anterior se modificó por última vez: {date}.',
  'copy.bring': 'Recuperarla',
  'wiped.title': 'Otra versión de la app borró todo',
  'wiped.body': 'Parte de tus datos sigue aquí. ¿Borrar también el resto o conservarlo?',
  'wiped.delete': 'Borrar el resto',
  'wiped.keep': 'Conservarlo',
  'error.title': 'No se pueden abrir los datos de la app',
  'error.body': 'Vuelve a intentarlo. Si no sirve, puedes borrar todo y empezar de nuevo.',
  'banner.noRoom':
    'No hay suficiente espacio libre para mover tus datos al nuevo almacenamiento. Se usan como antes.',
  'banner.noEstimate':
    'Este navegador no puede decir cuánto espacio hay libre, así que tus datos no se movieron al nuevo almacenamiento.',
  'banner.noLocks':
    'Este navegador no puede mover tus datos al nuevo almacenamiento. Se usan como antes.',
  'banner.otherTab':
    'Cierra las demás pestañas de la app para que tus datos puedan moverse al nuevo almacenamiento.',
  'banner.failed':
    'Esta vez no se pudieron mover tus datos al nuevo almacenamiento. Se usan como antes y en el próximo inicio se intentará de nuevo.',
  'banner.wontOpen': 'El nuevo almacenamiento no se abre. Tus datos se usan como antes.',
}

export default texts

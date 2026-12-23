import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'S’estan movent les vostres dades al nou emmagatzematge',
  'moving.keep': 'Manteniu aquesta pestanya oberta.',
  'moving.resumed': 'Continua el trasllat.',
  'tab.busy':
    'Una altra pestanya de l’aplicació treballa amb les vostres dades. Aquesta pàgina continuarà quan acabi.',
  'tabs.close': 'Tanqueu les altres pestanyes de l’aplicació per continuar.',
  'run.title': 'S’està escrivint una resposta en una altra pestanya',
  'run.body': 'El trasllat de les dades començarà quan estigui llesta.',
  'run.notNow': 'Ara no',
  'notNow.note':
    '«{notNow}» obre l’aplicació amb les vostres dades tal com són i tornarà a preguntar a la propera arrencada.',
  'gone.title': 'No s’han trobat dades desades en aquest dispositiu',
  'gone.body':
    'Si ja havíeu fet servir l’aplicació en aquest navegador, les seves dades s’han eliminat: podeu restaurar una còpia de seguretat. O començar de zero.',
  'gone.empty': 'Comença de zero',
  'copy.title': 'En aquest dispositiu encara hi ha una còpia anterior de les vostres dades',
  'copy.body':
    'El nou emmagatzematge de l’aplicació és buit. Podeu recuperar la còpia anterior o començar de zero.',
  'copy.changed': 'La còpia anterior es va modificar per darrera vegada: {date}.',
  'copy.bring': 'Recupera-la',
  'wiped.title': 'Una altra versió de l’aplicació ho ha esborrat tot',
  'wiped.body':
    'Una part de les dades encara és aquí. Voleu esborrar també la resta o conservar-la?',
  'wiped.delete': 'Esborra la resta',
  'wiped.keep': 'Conserva-la',
  'error.title': 'No es poden obrir les dades de l’aplicació',
  'error.body': 'Torneu-ho a provar. Si no serveix, podeu esborrar-ho tot i tornar a començar.',
  'error.halfMade':
    'Una part de les vostres dades no és completa, per això no s’han traslladat. No s’ha esborrat res.',
  'banner.noRoom':
    'No hi ha prou espai lliure per moure les dades al nou emmagatzematge. S’usen com abans.',
  'banner.noEstimate':
    'Aquest navegador no pot dir quant d’espai hi ha lliure, així que les dades no s’han mogut al nou emmagatzematge.',
  'banner.noLocks':
    'Aquest navegador no pot moure les dades al nou emmagatzematge. S’usen com abans.',
  'banner.otherTab':
    'Tanqueu les altres pestanyes de l’aplicació perquè les dades es puguin moure al nou emmagatzematge.',
  'banner.failed':
    'Aquesta vegada les dades no s’han pogut moure al nou emmagatzematge. S’usen com abans i en la pròxima arrencada es tornarà a provar.',
  'banner.wontOpen': 'El nou emmagatzematge no s’obre. Les vostres dades s’usen com abans.',
}

export default texts

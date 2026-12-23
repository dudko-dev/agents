import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'A mover os seus dados para o novo armazenamento',
  'moving.keep': 'Mantenha este separador aberto.',
  'moving.resumed': 'A retomar a mudança.',
  'tab.busy':
    'Outro separador da aplicação está a trabalhar com os seus dados. Esta página continua quando ele terminar.',
  'tabs.close': 'Feche os outros separadores da aplicação para continuar.',
  'run.title': 'Está a ser escrita uma resposta noutro separador',
  'run.body': 'A mudança dos seus dados começa quando ela estiver pronta.',
  'run.notNow': 'Agora não',
  'notNow.note':
    '«{notNow}» abre a aplicação com os seus dados tal como estão e volta a perguntar no próximo arranque.',
  'gone.title': 'Não foram encontrados dados guardados neste dispositivo',
  'gone.body':
    'Se já usou a aplicação neste navegador, os dados dela foram removidos: pode restaurar uma cópia de segurança. Ou começar do zero.',
  'gone.empty': 'Começar do zero',
  'copy.title': 'Ainda há neste dispositivo uma cópia anterior dos seus dados',
  'copy.body':
    'O novo armazenamento da aplicação está vazio. Pode recuperar a cópia anterior ou começar do zero.',
  'copy.changed': 'A cópia anterior foi alterada pela última vez: {date}.',
  'copy.bring': 'Recuperá-la',
  'wiped.title': 'Outra versão da aplicação apagou tudo',
  'wiped.body': 'Parte dos seus dados continua aqui. Apagar também o resto ou mantê-lo?',
  'wiped.delete': 'Apagar o resto',
  'wiped.keep': 'Manter',
  'error.title': 'Não é possível abrir os dados da aplicação',
  'error.body': 'Tente de novo. Se não resultar, pode apagar tudo e começar novamente.',
  'error.halfMade':
    'Parte dos seus dados não está completa, por isso não foram movidos. Nada foi apagado.',
  'banner.noRoom':
    'Não há espaço livre suficiente para mover os seus dados para o novo armazenamento. São usados como antes.',
  'banner.noEstimate':
    'Este navegador não consegue dizer quanto espaço está livre, por isso os seus dados não foram movidos para o novo armazenamento.',
  'banner.noLocks':
    'Este navegador não consegue mover os seus dados para o novo armazenamento. São usados como antes.',
  'banner.otherTab':
    'Feche os outros separadores da aplicação para que os seus dados possam ser movidos para o novo armazenamento.',
  'banner.failed':
    'Desta vez não foi possível mover os seus dados para o novo armazenamento. São usados como antes e no próximo arranque tenta-se de novo.',
  'banner.wontOpen': 'O novo armazenamento não abre. Os seus dados são usados como antes.',
}

export default texts

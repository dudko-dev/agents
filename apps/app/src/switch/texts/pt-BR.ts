import type { SwitchTexts } from './en.ts'

const texts: SwitchTexts = {
  'moving.title': 'Movendo seus dados para o novo armazenamento',
  'moving.keep': 'Mantenha esta aba aberta.',
  'moving.resumed': 'Retomando a mudança.',
  'tab.busy':
    'Outra aba do app está trabalhando com seus dados. Esta página continua quando ela terminar.',
  'tabs.close': 'Feche as outras abas do app para continuar.',
  'run.title': 'Uma resposta está sendo escrita em outra aba',
  'run.body': 'A mudança dos seus dados começa quando ela ficar pronta.',
  'run.notNow': 'Agora não',
  'notNow.note':
    '“{notNow}” abre o app com os seus dados como estão e pergunta de novo na próxima abertura.',
  'gone.title': 'Nenhum dado salvo foi encontrado neste dispositivo',
  'gone.body':
    'Se você já usou o app neste navegador, os dados dele foram removidos: você pode restaurar um backup. Ou começar do zero.',
  'gone.empty': 'Começar do zero',
  'copy.title': 'Ainda há neste dispositivo uma cópia anterior dos seus dados',
  'copy.body':
    'O novo armazenamento do app está vazio. Você pode recuperar a cópia anterior ou começar do zero.',
  'copy.changed': 'A cópia anterior foi alterada pela última vez: {date}.',
  'copy.bring': 'Recuperar',
  'wiped.title': 'Outra versão do app apagou tudo',
  'wiped.body': 'Parte dos seus dados continua aqui. Apagar também o restante ou manter?',
  'wiped.delete': 'Apagar o restante',
  'wiped.keep': 'Manter',
  'error.title': 'Não é possível abrir os dados do app',
  'error.body': 'Tente de novo. Se não funcionar, você pode apagar tudo e recomeçar.',
  'error.halfMade':
    'Parte dos seus dados não está completa, por isso eles não foram movidos. Nada foi apagado.',
  'banner.noRoom':
    'Não há espaço livre suficiente para mover seus dados para o novo armazenamento. Eles são usados como antes.',
  'banner.noEstimate':
    'Este navegador não consegue informar quanto espaço está livre, por isso seus dados não foram movidos para o novo armazenamento.',
  'banner.noLocks':
    'Este navegador não consegue mover seus dados para o novo armazenamento. Eles são usados como antes.',
  'banner.otherTab':
    'Feche as outras abas do app para que seus dados possam ser movidos para o novo armazenamento.',
  'banner.failed':
    'Desta vez não foi possível mover seus dados para o novo armazenamento. Eles são usados como antes e na próxima inicialização haverá outra tentativa.',
  'banner.wontOpen': 'O novo armazenamento não abre. Seus dados são usados como antes.',
}

export default texts

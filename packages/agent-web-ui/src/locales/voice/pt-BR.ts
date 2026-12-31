import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Português (Brasil) (`pt-BR`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Faz um tempo que está em silêncio, então vou parar de ouvir.',
  maxDuration: 'Chegamos ao limite de tempo, então vou parar de ouvir.',
  stopped: 'Parado.',
  autopilotOff: 'O piloto automático está desativado. Cada pedido de permissão espera por você.',
  notReady: 'Ainda não estou pronto.',
  failed: 'Não deu certo.',
  announce: 'Vou {action}. Fale se eu dever perguntar antes.',
  mayI: 'Posso {action}?',
  mayICode: 'Posso {action}? Para permitir, diga “sim” e {code}.',
  onScreen: 'Responda na tela, por favor.',
  question: '{question} As opções são: {options}.',
  chooseOption: 'Escolha uma destas: {options}.',
  writeFile: 'gravar o arquivo {path}',
  deleteFile: 'excluir o arquivo {path}',
  skill: 'ler a habilidade {name} do servidor {server}',
  setting: 'mudar a configuração {label} de {from} para {to}',
  settingTo: 'mudar a configuração {label} para {to}',
  action: 'fazer {label}',
  address: 'em {url}',
  tool: 'usar a ferramenta {tool}',
  serverTool: 'usar a ferramenta {tool} de {server}',
  more: 'e mais, na tela',
  details: 'os detalhes estão na tela',
  on: 'ativado',
  off: 'desativado',
  autopilotOffPhrases: 'me pergunte, desative o piloto automático',
  allowPhrases:
    'sim, claro, pode, pode ser, pode enviar, pode mandar, manda, envia, enviar, faça, faz isso, autorizo, confirmo, beleza, ok, tá bom',
  denyPhrases: 'não, não faça isso, não envie, recuse, negar, agora não',
  quote: '“{text}”',
  please: 'por favor',
  stopPhrases:
    'para, pare, para com isso, stop, cancela, cancele, cancelar, cancela isso, interrompe, cancela a tarefa, interrompe a tarefa, chega, já chega, para imediatamente',
  takeBackPhrases:
    'deixa pra lá, deixa para lá, deixe para lá, esquece, esqueça, esquece isso, esqueça isso, deixa quieto, não precisa mais',
  taskDone: 'A tarefa {title} terminou.',
  taskAnswer: 'Esta é a resposta dela: {answer}',
  taskTrouble: 'A tarefa {title} terminou, mas nem tudo deu certo. Os detalhes estão na conversa.',
  taskFailed: 'A tarefa {title} falhou. Os detalhes estão na conversa.',
  tasksDone: 'Terminadas: {titles}.',
  tasksTrouble: 'Terminadas, mas nem tudo deu certo: {titles}.',
  tasksFailed: 'Falharam: {titles}.',
  tasksOnScreen: 'Responda na tela, por favor, para: {titles}.',
  actionOfTask: '{action}, para a tarefa {title}',
  questionOfTask: 'A tarefa {title} pergunta: {question}',
  taskMessage: 'Tarefa em segundo plano {title}: {how}.',
  howDone: 'terminada',
  howTrouble: 'terminada, mas nem tudo deu certo',
  howUnfinished: 'não feita, ou feita só em parte',
  howFailed: 'falhou',
  howStopped: 'parada',
  howStoppedTrouble: 'parada; nem tudo deu certo, ou não se sabe',
  ownWords: 'As palavras da tarefa:',
  ownWordsTrouble: 'As palavras da tarefa, que podem não mencionar isso:',
  onIt: 'Vou cuidar disso: {titles}.',
  stillThinking: 'Ainda estou pensando.',
  gaveUpKept:
    'Demorei demais. Guardei o seu pedido: diga “continua” para tentar de novo, ou {back}.',
  gaveUp: 'Demorei demais. Se você pediu mais alguma coisa, repita, por favor.',
  startedOnly:
    'Comecei: {titles}. Depois algo deu errado com a minha resposta. Se você pediu mais alguma coisa, repita, por favor.',
  tasksGoOn:
    'O trabalho continua em segundo plano: {titles}. Uma alteração que precisa da sua permissão espera por ela na tela.',
  budgetUsedUp:
    'O orçamento de tokens das tarefas em segundo plano acabou e elas terminaram antes. Continuar com um novo?',
  budgetMore: 'Sim',
  budgetEnough: 'Não',
}

export const words = voiceWordsFromCatalog(catalog)

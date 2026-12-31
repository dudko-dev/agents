import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Português (`pt`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Há algum tempo que está em silêncio, por isso vou deixar de ouvir.',
  maxDuration: 'Chegámos ao limite de tempo, por isso vou deixar de ouvir.',
  stopped: 'Parado.',
  autopilotOff: 'O piloto automático está desativado. Cada pedido de autorização espera por si.',
  notReady: 'Ainda não estou pronto.',
  failed: 'Não resultou.',
  announce: 'Vou {action}. Fale se eu dever perguntar primeiro.',
  mayI: 'Posso {action}?',
  mayICode: 'Posso {action}? Para permitir, diga «sim» e {code}.',
  onScreen: 'Responda no ecrã, por favor.',
  question: '{question} As opções são: {options}.',
  chooseOption: 'Escolha uma destas: {options}.',
  writeFile: 'escrever o ficheiro {path}',
  deleteFile: 'eliminar o ficheiro {path}',
  skill: 'ler a competência {name} do servidor {server}',
  setting: 'mudar a definição {label} de {from} para {to}',
  settingTo: 'mudar a definição {label} para {to}',
  action: 'fazer {label}',
  address: 'em {url}',
  tool: 'usar a ferramenta {tool}',
  serverTool: 'usar a ferramenta {tool} de {server}',
  more: 'e mais, no ecrã',
  details: 'os detalhes estão no ecrã',
  on: 'ativado',
  off: 'desativado',
  autopilotOffPhrases: 'pergunta-me, desativa o piloto automático',
  allowPhrases:
    'sim, claro, pode, podes, pode enviar, envia, envie, faz isso, faça, autorizo, confirmo, está bem, ok',
  denyPhrases: 'não, não faças isso, não envies, recusa, negar, agora não',
  quote: '«{text}»',
  please: 'por favor, se faz favor',
  stopPhrases:
    'para, pare, para com isso, stop, cancela, cancele, cancelar, cancela isso, interrompe, cancela a tarefa, interrompe a tarefa, chega, já chega, para imediatamente',
  takeBackPhrases:
    'esquece, esqueça, esquece isso, esqueça isso, deixa estar, deixe estar, deixa lá, já não é preciso',
  taskDone: 'A tarefa {title} terminou.',
  taskAnswer: 'Esta é a resposta dela: {answer}',
  taskTrouble: 'A tarefa {title} terminou, mas nem tudo correu bem. Os detalhes estão na conversa.',
  taskFailed: 'A tarefa {title} falhou. Os detalhes estão na conversa.',
  tasksDone: 'Terminadas: {titles}.',
  tasksTrouble: 'Terminadas, mas nem tudo correu bem: {titles}.',
  tasksFailed: 'Falharam: {titles}.',
  tasksOnScreen: 'Responda no ecrã, por favor, para: {titles}.',
  actionOfTask: '{action}, para a tarefa {title}',
  questionOfTask: 'A tarefa {title} pergunta: {question}',
  taskMessage: 'Tarefa em segundo plano {title}: {how}.',
  howDone: 'terminada',
  howTrouble: 'terminada, mas nem tudo correu bem',
  howUnfinished: 'por fazer, ou feita só em parte',
  howFailed: 'falhada',
  howStopped: 'parada',
  howStoppedTrouble: 'parada; nem tudo correu bem, ou não se sabe',
  ownWords: 'As palavras da tarefa:',
  ownWordsTrouble: 'As palavras da tarefa, que podem não o referir:',
  onIt: 'Vou tratar disso: {titles}.',
  stillThinking: 'Ainda estou a pensar.',
  gaveUpKept:
    'Demorei demasiado. Guardei o seu pedido: diga «continua» para tentar de novo, ou {back}.',
  gaveUp: 'Demorei demasiado. Se pediu mais alguma coisa, repita, por favor.',
  startedOnly:
    'Comecei: {titles}. Depois algo correu mal com a minha resposta. Se pediu mais alguma coisa, repita, por favor.',
  tasksGoOn:
    'O trabalho continua em segundo plano: {titles}. Uma alteração que precisa da sua autorização espera por ela no ecrã.',
  budgetUsedUp:
    'O orçamento de tokens das tarefas em segundo plano esgotou-se e elas terminaram mais cedo. Continuar com um novo?',
  budgetMore: 'Sim',
  budgetEnough: 'Não',
}

export const words = voiceWordsFromCatalog(catalog)

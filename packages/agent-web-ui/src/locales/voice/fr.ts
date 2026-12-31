import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Français (`fr`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'C’est silencieux depuis un moment, alors j’arrête d’écouter.',
  maxDuration: 'La limite de temps est atteinte, alors j’arrête d’écouter.',
  stopped: 'Arrêté.',
  autopilotOff: 'Le pilote automatique est désactivé. Chaque demande d’autorisation vous attend.',
  notReady: 'Je ne suis pas encore prêt.',
  failed: 'Cela n’a pas marché.',
  announce: 'Je vais {action}. Parlez si je dois d’abord demander.',
  mayI: 'Puis-je {action} ?',
  mayICode: 'Puis-je {action} ? Pour autoriser, dites « oui » et {code}.',
  onScreen: 'Répondez à l’écran, s’il vous plaît.',
  question: '{question} Les choix sont : {options}.',
  chooseOption: 'Choisissez l’une de ces réponses : {options}.',
  writeFile: 'écrire le fichier {path}',
  deleteFile: 'supprimer le fichier {path}',
  skill: 'lire la compétence {name} du serveur {server}',
  setting: 'changer le réglage {label} de {from} à {to}',
  settingTo: 'changer le réglage {label} pour {to}',
  action: 'faire {label}',
  address: 'à l’adresse {url}',
  tool: 'utiliser l’outil {tool}',
  serverTool: 'utiliser l’outil {tool} de {server}',
  more: 'et la suite, à l’écran',
  details: 'les détails sont à l’écran',
  on: 'activé',
  off: 'désactivé',
  autopilotOffPhrases: 'demande-moi, désactive le pilote automatique',
  allowPhrases:
    'oui, d’accord, bien sûr, vas-y, allez-y, fais-le, faites-le, envoie, envoie-le, envoyez, envoyez-le, autorisé, j’autorise, je confirme, ok',
  denyPhrases: 'non, ne le fais pas, n’envoie pas, refuse, refuser, pas maintenant',
  quote: '« {text} »',
  please: 's’il te plaît, s’il vous plaît',
  stopPhrases:
    'stop, arrête, arrêtez, arrête-toi, arrêtez-vous, arrête ça, arrêtez ça, annule, annulez, annuler, annule ça, arrête la tâche, annule la tâche, arrête tout, arrête maintenant',
  takeBackPhrases:
    'laisse tomber, laissez tomber, oublie, oubliez, oublie ça, oubliez ça, ce n’est plus la peine',
  taskDone: 'La tâche {title} est terminée.',
  taskAnswer: 'Voici sa réponse : {answer}',
  taskTrouble:
    'La tâche {title} est terminée, mais tout n’a pas fonctionné. Les détails sont dans la discussion.',
  taskFailed: 'La tâche {title} a échoué. Les détails sont dans la discussion.',
  tasksDone: 'Terminé : {titles}.',
  tasksTrouble: 'Terminé, mais tout n’a pas fonctionné : {titles}.',
  tasksFailed: 'Échec : {titles}.',
  tasksOnScreen: 'Veuillez répondre à l’écran, pour : {titles}.',
  actionOfTask: '{action}, pour la tâche {title}',
  questionOfTask: 'La tâche {title} demande : {question}',
  taskMessage: 'Tâche en arrière-plan {title} : {how}.',
  howDone: 'terminée',
  howTrouble: 'terminée, mais tout n’a pas fonctionné',
  howUnfinished: 'pas faite, ou pas entièrement',
  howFailed: 'échouée',
  howStopped: 'arrêtée',
  howStoppedTrouble: 'arrêtée ; tout n’a pas fonctionné, ou on ne le sait pas',
  ownWords: 'Les mots de la tâche :',
  ownWordsTrouble: 'Les mots de la tâche, qui peuvent ne pas en parler :',
  onIt: 'Je m’en occupe : {titles}.',
  stillThinking: 'Je réfléchis encore.',
  gaveUpKept:
    'Cela m’a pris trop de temps. J’ai gardé votre demande : dites « continue » pour réessayer, ou {back}.',
  gaveUp: 'Cela m’a pris trop de temps. Si vous vouliez autre chose, redites-le.',
  startedOnly:
    'J’ai commencé : {titles}. Ensuite, ma réponse a eu un problème. Si vous vouliez autre chose, redites-le.',
  tasksGoOn:
    'Le travail continue en arrière-plan : {titles}. Une modification qui a besoin de votre accord l’attend à l’écran.',
  budgetUsedUp:
    'Le budget de jetons des tâches en arrière-plan est épuisé : elles se sont arrêtées plus tôt. Continuer avec un nouveau ?',
  budgetMore: 'Oui',
  budgetEnough: 'Non',
}

export const words = voiceWordsFromCatalog(catalog)

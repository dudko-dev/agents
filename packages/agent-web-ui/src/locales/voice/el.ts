import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Ελληνικά (`el`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Έχει ησυχία εδώ και λίγο, οπότε σταματώ να ακούω.',
  maxDuration: 'Φτάσαμε στο όριο χρόνου, οπότε σταματώ να ακούω.',
  stopped: 'Διακόπηκε.',
  autopilotOff: 'Ο αυτόματος πιλότος είναι κλειστός. Κάθε αίτημα άδειας σας περιμένει.',
  notReady: 'Δεν είμαι ακόμη έτοιμος.',
  failed: 'Δεν τα κατάφερα.',
  announce: 'Πρόκειται {action}. Πείτε κάτι αν πρέπει πρώτα να ρωτήσω.',
  mayI: 'Μπορώ {action};',
  mayICode: 'Μπορώ {action}; Για να το επιτρέψετε, πείτε «ναι» και {code}.',
  onScreen: 'Απαντήστε στην οθόνη, παρακαλώ.',
  question: '{question} Οι επιλογές είναι: {options}.',
  chooseOption: 'Διαλέξτε ένα από τα εξής: {options}.',
  writeFile: 'να γράψω το αρχείο {path}',
  deleteFile: 'να διαγράψω το αρχείο {path}',
  skill: 'να διαβάσω τη δεξιότητα {name} του διακομιστή {server}',
  setting: 'να αλλάξω τη ρύθμιση {label} από {from} σε {to}',
  settingTo: 'να αλλάξω τη ρύθμιση {label} σε {to}',
  action: 'να εκτελέσω {label}',
  address: 'στη διεύθυνση {url}',
  tool: 'να χρησιμοποιήσω το εργαλείο {tool}',
  serverTool: 'να χρησιμοποιήσω το εργαλείο {tool} του {server}',
  more: 'και άλλα, στην οθόνη',
  details: 'λεπτομέρειες στην οθόνη',
  on: 'ενεργό',
  off: 'ανενεργό',
  autopilotOffPhrases: 'ρώτα με, κλείσε τον αυτόματο πιλότο',
  allowPhrases:
    'ναι, εντάξει, βεβαίως, φυσικά, προχώρα, κάν’ το, κάνε το, στείλε, στείλε το, επιτρέπω, επιβεβαιώνω',
  quote: '«{text}»',
  please: 'παρακαλώ, σε παρακαλώ, σας παρακαλώ',
  stopPhrases:
    'στοπ, σταμάτα, σταμάτησε, σταματήστε, σταμάτα το, σταμάτησέ το, ακύρωση, ακύρωσε, ακυρώστε, ακύρωσέ το, διέκοψε, σταμάτα την εργασία, ακύρωσε την εργασία, σταμάτα τώρα, ακύρωσε το, σταμάτησε το',
  takeBackPhrases:
    'ξέχνα το, ξέχασέ το, ξεχάστε το, άσ’ το, άσε το, άφησέ το, αφήστε το, δεν χρειάζεται πια, ξέχασε το, άφησε το',
  taskDone: 'Η εργασία {title} ολοκληρώθηκε.',
  taskAnswer: 'Η απάντησή της: {answer}',
  taskTrouble:
    'Η εργασία {title} ολοκληρώθηκε, αλλά δεν πέτυχαν όλα. Οι λεπτομέρειες είναι στη συνομιλία.',
  taskFailed: 'Η εργασία {title} απέτυχε. Οι λεπτομέρειες είναι στη συνομιλία.',
  tasksDone: 'Ολοκληρώθηκαν: {titles}.',
  tasksTrouble: 'Ολοκληρώθηκαν, αλλά δεν πέτυχαν όλα: {titles}.',
  tasksFailed: 'Απέτυχαν: {titles}.',
  tasksOnScreen: 'Απαντήστε, παρακαλώ, στην οθόνη, για: {titles}.',
  actionOfTask: '{action}, για την εργασία {title}',
  questionOfTask: 'Η εργασία {title} ρωτά: {question}',
  taskMessage: 'Εργασία στο παρασκήνιο {title}: {how}.',
  howDone: 'ολοκληρώθηκε',
  howTrouble: 'ολοκληρώθηκε, αλλά δεν πέτυχαν όλα',
  howUnfinished: 'δεν έγινε ή έγινε μόνο εν μέρει',
  howFailed: 'απέτυχε',
  howStopped: 'διακόπηκε',
  howStoppedTrouble: 'διακόπηκε· δεν πέτυχαν όλα ή δεν είναι γνωστό',
  ownWords: 'Τα λόγια της εργασίας:',
  ownWordsTrouble: 'Τα λόγια της εργασίας, που μπορεί να μην το αναφέρουν:',
  onIt: 'Το αναλαμβάνω: {titles}.',
  stillThinking: 'Σκέφτομαι ακόμη.',
  gaveUpKept:
    'Μου πήρε πάρα πολλή ώρα. Κράτησα αυτό που ζητήσατε: πείτε «συνέχισε» για να ξαναπροσπαθήσω ή {back}.',
  gaveUp: 'Μου πήρε πάρα πολλή ώρα. Αν ζητήσατε κάτι ακόμη, πείτε το ξανά.',
  startedOnly:
    'Ξεκίνησα: {titles}. Μετά κάτι πήγε στραβά με την απάντησή μου. Αν ζητήσατε κάτι ακόμη, πείτε το ξανά.',
  tasksGoOn:
    'Η δουλειά συνεχίζεται στο παρασκήνιο: {titles}. Μια αλλαγή που χρειάζεται την άδειά σας την περιμένει στην οθόνη.',
  budgetUsedUp:
    'Το όριο tokens των εργασιών παρασκηνίου εξαντλήθηκε και τελείωσαν νωρίτερα. Να συνεχίσω με νέο όριο;',
  budgetMore: 'Ναι',
  budgetEnough: 'Όχι',
}

export const words = voiceWordsFromCatalog(catalog)

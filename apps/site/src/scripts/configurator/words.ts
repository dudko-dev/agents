// The scripted run's own words - the request, the plan, the question, the file, the answer - in the
// chat's language: English, Russian, German, Spanish and French; any other language plays in
// English (the chat's own labels still follow it). Pure data.

export interface ScenarioWords {
  goal: string
  title: string
  thought: string
  /** The executor's thought at the start of each step (shown with `showThoughts`). */
  stepThought: string
  steps: { research: string; tone: string; write: string; send: string }
  done: { research: string; tone: string; write: string; send: string }
  question: string
  options: [string, string][]
  notes: string
  coverPrompt: string
  coverTitle: string
  subject: string
  body: string
  declined: string
  final: string
  changelog: { highlights: string[]; fixes: string[] }
  results: { title: string; snippet: string }[]
  sent: (to: string) => string
}

export type ScenarioLang = 'en' | 'ru' | 'de' | 'es' | 'fr'

const en: ScenarioWords = {
  goal: 'Prepare the release notes for v2.0 and email them to the team.',
  title: 'Release notes v2.0',
  thought: 'Gather the changes, settle the tone, write the notes, then send them.',
  stepThought: 'Start from what the step asks; use the tools it needs, then sum up.',
  steps: {
    research: 'Collect what changed in v2.0: the changelog and what people wrote about it',
    tone: 'Ask which tone the notes should have',
    write: 'Write release-notes.md and make a cover picture for it',
    send: 'Email the notes to the team',
  },
  done: {
    research: 'Found 3 highlights and 2 fixes in the changelog, and two posts about the release.',
    tone: 'The user picked the tone; the notes follow it.',
    write: 'Wrote release-notes.md (12 lines) and a 16:9 cover picture.',
    send: 'The email went to team@example.com.',
  },
  question: 'Which tone should the release notes have?',
  options: [
    ['Short and plain', 'A list of changes, nothing more'],
    ['Friendly', 'A short intro, then the list'],
    ['Detailed', 'Every change with an example'],
  ],
  notes: `# Release notes - v2.0

## Highlights
- **Plans you can steer** - send a message while the agent works; it reads it at the next step.
- **Glass skin** - a translucent look for the chat, switched at run time.
- **33 languages** for every label of the chat.

## Fixes
- Tool calls that time out now say so in the step instead of failing the run.
- The files panel keeps its scroll position across answers.

## Upgrading
No breaking changes: update the packages and rebuild.
`,
  coverPrompt: 'A calm cover for the v2.0 release notes',
  coverTitle: 'Release notes',
  subject: 'Release notes - v2.0',
  body: 'Hi all - the notes for v2.0 are attached (release-notes.md).',
  declined: 'The user declined the call; nothing was sent.',
  final: `The release notes for **v2.0** are ready.

| | |
| --- | --- |
| File | \`release-notes.md\` |
| Cover | 16:9, in the workspace |
| Sent to | team@example.com |

Highlights: plans you can steer, the **glass** skin and labels in 33 languages. Two fixes and no breaking changes.`,
  changelog: {
    highlights: ['Plans you can steer', 'Glass skin', '33 languages'],
    fixes: ['Tool timeouts reported in the step', 'Files panel keeps its scroll'],
  },
  results: [
    {
      title: 'Agent v2.0 is out: plans you can steer',
      snippet: 'What is new in v2.0: steering, the glass skin, 33 languages.',
    },
    {
      title: 'Trying the glass skin',
      snippet: 'A translucent chat that still passes contrast checks.',
    },
  ],
  sent: (to) => `Sent to ${to} (a pretend mailbox: nothing left this page).`,
}

const ru: ScenarioWords = {
  goal: 'Подготовь заметки о выпуске v2.0 и отправь их команде по почте.',
  title: 'Заметки о выпуске v2.0',
  thought: 'Собрать изменения, выбрать тон, написать заметки и отправить их.',
  stepThought: 'Начну с того, что просит шаг; вызову нужные инструменты и подведу итог.',
  steps: {
    research: 'Собрать, что изменилось в v2.0: журнал изменений и что о выпуске писали',
    tone: 'Спросить, каким тоном писать заметки',
    write: 'Написать release-notes.md и сделать для него обложку',
    send: 'Отправить заметки команде',
  },
  done: {
    research: 'В журнале 3 главных изменения и 2 исправления, о выпуске есть две публикации.',
    tone: 'Тон выбран; заметки написаны в нём.',
    write: 'Готовы release-notes.md (12 строк) и обложка 16:9.',
    send: 'Письмо ушло на team@example.com.',
  },
  question: 'Каким тоном писать заметки о выпуске?',
  options: [
    ['Коротко и просто', 'Только список изменений'],
    ['Дружелюбно', 'Короткое вступление, потом список'],
    ['Подробно', 'Каждое изменение с примером'],
  ],
  notes: `# Заметки о выпуске - v2.0

## Главное
- **Планом можно управлять** - напишите сообщение, пока агент работает; он прочтёт его на следующем шаге.
- **Стеклянная тема** - полупрозрачный вид чата, включается на ходу.
- **33 языка** для всех подписей чата.

## Исправления
- Вызов инструмента, превысивший время, теперь отмечается в шаге, а не обрывает запуск.
- Панель файлов сохраняет прокрутку между ответами.

## Обновление
Без несовместимых изменений: обновите пакеты и пересоберите.
`,
  coverPrompt: 'Спокойная обложка для заметок о выпуске v2.0',
  coverTitle: 'Заметки о выпуске',
  subject: 'Заметки о выпуске - v2.0',
  body: 'Всем привет! Заметки о v2.0 во вложении (release-notes.md).',
  declined: 'Пользователь отклонил вызов; ничего не отправлено.',
  final: `Заметки о выпуске **v2.0** готовы.

| | |
| --- | --- |
| Файл | \`release-notes.md\` |
| Обложка | 16:9, в рабочей папке |
| Отправлено | team@example.com |

Главное: управляемый план, **стеклянная** тема и подписи на 33 языках. Два исправления, без несовместимых изменений.`,
  changelog: {
    highlights: ['Управляемый план', 'Стеклянная тема', '33 языка'],
    fixes: ['Таймауты инструментов видны в шаге', 'Панель файлов помнит прокрутку'],
  },
  results: [
    {
      title: 'Вышел агент v2.0: планом можно управлять',
      snippet: 'Что нового в v2.0: управление, стеклянная тема, 33 языка.',
    },
    {
      title: 'Пробуем стеклянную тему',
      snippet: 'Полупрозрачный чат, который по-прежнему проходит проверку контраста.',
    },
  ],
  sent: (to) => `Отправлено на ${to} (ненастоящий ящик: со страницы ничего не ушло).`,
}

const de: ScenarioWords = {
  goal: 'Bereite die Versionshinweise für v2.0 vor und schicke sie per E-Mail an das Team.',
  title: 'Versionshinweise v2.0',
  thought: 'Änderungen sammeln, den Ton klären, die Hinweise schreiben und dann verschicken.',
  stepThought:
    'Erst klären, was der Schritt verlangt; die nötigen Werkzeuge nutzen, dann zusammenfassen.',
  steps: {
    research:
      'Sammeln, was sich in v2.0 geändert hat: das Changelog und was darüber geschrieben wurde',
    tone: 'Fragen, in welchem Ton die Hinweise geschrieben werden',
    write: 'release-notes.md schreiben und ein Titelbild dazu erstellen',
    send: 'Die Hinweise per E-Mail an das Team schicken',
  },
  done: {
    research: 'Im Changelog stehen 3 Neuerungen und 2 Korrekturen; zwei Beiträge zum Release.',
    tone: 'Der Ton ist gewählt; die Hinweise folgen ihm.',
    write: 'release-notes.md (12 Zeilen) und ein Titelbild im Format 16:9 sind fertig.',
    send: 'Die E-Mail ging an team@example.com.',
  },
  question: 'In welchem Ton sollen die Versionshinweise geschrieben sein?',
  options: [
    ['Kurz und schlicht', 'Nur die Liste der Änderungen'],
    ['Freundlich', 'Eine kurze Einleitung, dann die Liste'],
    ['Ausführlich', 'Jede Änderung mit einem Beispiel'],
  ],
  notes: `# Versionshinweise - v2.0

## Neu
- **Steuerbare Pläne** - schreiben Sie, während der Agent arbeitet; er liest es beim nächsten Schritt.
- **Glas-Skin** - ein durchscheinender Look für den Chat, zur Laufzeit umschaltbar.
- **33 Sprachen** für alle Beschriftungen des Chats.

## Korrekturen
- Werkzeugaufrufe mit Zeitüberschreitung werden im Schritt gemeldet, statt den Lauf abzubrechen.
- Das Dateien-Panel behält seine Scrollposition zwischen Antworten.

## Aktualisieren
Keine inkompatiblen Änderungen: Pakete aktualisieren und neu bauen.
`,
  coverPrompt: 'Ein ruhiges Titelbild für die Versionshinweise v2.0',
  coverTitle: 'Versionshinweise',
  subject: 'Versionshinweise - v2.0',
  body: 'Hallo zusammen - die Hinweise zu v2.0 hängen an (release-notes.md).',
  declined: 'Der Aufruf wurde abgelehnt; nichts wurde gesendet.',
  final: `Die Versionshinweise für **v2.0** sind fertig.

| | |
| --- | --- |
| Datei | \`release-notes.md\` |
| Titelbild | 16:9, im Arbeitsbereich |
| Gesendet an | team@example.com |

Neu: steuerbare Pläne, der **Glas**-Skin und Beschriftungen in 33 Sprachen. Zwei Korrekturen, keine inkompatiblen Änderungen.`,
  changelog: {
    highlights: ['Steuerbare Pläne', 'Glas-Skin', '33 Sprachen'],
    fixes: ['Zeitüberschreitungen im Schritt gemeldet', 'Dateien-Panel behält die Position'],
  },
  results: [
    {
      title: 'Agent v2.0 ist da: steuerbare Pläne',
      snippet: 'Neu in v2.0: Steuerung, der Glas-Skin, 33 Sprachen.',
    },
    {
      title: 'Der Glas-Skin im Test',
      snippet: 'Ein durchscheinender Chat, der die Kontrastprüfung trotzdem besteht.',
    },
  ],
  sent: (to) => `An ${to} gesendet (ein Schein-Postfach: nichts hat diese Seite verlassen).`,
}

const es: ScenarioWords = {
  goal: 'Prepara las notas de la versión 2.0 y envíalas por correo al equipo.',
  title: 'Notas de la versión 2.0',
  thought: 'Reunir los cambios, decidir el tono, escribir las notas y enviarlas.',
  stepThought: 'Empiezo por lo que pide el paso; uso las herramientas necesarias y resumo.',
  steps: {
    research:
      'Reunir lo que cambió en la 2.0: el registro de cambios y lo que se escribió sobre ella',
    tone: 'Preguntar qué tono deben tener las notas',
    write: 'Escribir release-notes.md y crear una portada',
    send: 'Enviar las notas al equipo por correo',
  },
  done: {
    research: 'El registro tiene 3 novedades y 2 correcciones; hay dos artículos sobre la versión.',
    tone: 'El tono está elegido; las notas lo siguen.',
    write: 'Listos release-notes.md (12 líneas) y una portada 16:9.',
    send: 'El correo se envió a team@example.com.',
  },
  question: '¿Qué tono deben tener las notas de la versión?',
  options: [
    ['Breve y sencillo', 'Solo la lista de cambios'],
    ['Cercano', 'Una breve introducción y la lista'],
    ['Detallado', 'Cada cambio con un ejemplo'],
  ],
  notes: `# Notas de la versión - 2.0

## Novedades
- **Planes que puedes guiar** - escribe mientras el agente trabaja; lo leerá en el siguiente paso.
- **Tema de cristal** - un aspecto translúcido para el chat, que se cambia en marcha.
- **33 idiomas** para todos los textos del chat.

## Correcciones
- Las llamadas a herramientas que agotan el tiempo lo indican en el paso en vez de detener la ejecución.
- El panel de archivos conserva su desplazamiento entre respuestas.

## Actualizar
Sin cambios incompatibles: actualiza los paquetes y vuelve a compilar.
`,
  coverPrompt: 'Una portada tranquila para las notas de la versión 2.0',
  coverTitle: 'Notas de la versión',
  subject: 'Notas de la versión - 2.0',
  body: 'Hola a todos: adjunto las notas de la 2.0 (release-notes.md).',
  declined: 'La llamada fue rechazada; no se envió nada.',
  final: `Las notas de la versión **2.0** están listas.

| | |
| --- | --- |
| Archivo | \`release-notes.md\` |
| Portada | 16:9, en el espacio de trabajo |
| Enviado a | team@example.com |

Novedades: planes que puedes guiar, el tema de **cristal** y textos en 33 idiomas. Dos correcciones y ningún cambio incompatible.`,
  changelog: {
    highlights: ['Planes que puedes guiar', 'Tema de cristal', '33 idiomas'],
    fixes: ['Tiempos agotados indicados en el paso', 'El panel de archivos conserva la posición'],
  },
  results: [
    {
      title: 'Llega el agente 2.0: planes que puedes guiar',
      snippet: 'Novedades de la 2.0: guiar el plan, el tema de cristal, 33 idiomas.',
    },
    {
      title: 'Probamos el tema de cristal',
      snippet: 'Un chat translúcido que sigue pasando las pruebas de contraste.',
    },
  ],
  sent: (to) => `Enviado a ${to} (un buzón ficticio: nada salió de esta página).`,
}

const fr: ScenarioWords = {
  goal: 'Prépare les notes de version de la v2.0 et envoie-les à l’équipe par e-mail.',
  title: 'Notes de version v2.0',
  thought: 'Rassembler les changements, choisir le ton, rédiger les notes, puis les envoyer.',
  stepThought: 'Partir de ce que demande l’étape ; utiliser les outils utiles, puis résumer.',
  steps: {
    research:
      'Rassembler ce qui change dans la v2.0 : le journal des modifications et ce qui en a été écrit',
    tone: 'Demander quel ton donner aux notes',
    write: 'Rédiger release-notes.md et créer une image de couverture',
    send: 'Envoyer les notes à l’équipe par e-mail',
  },
  done: {
    research:
      'Le journal compte 3 nouveautés et 2 corrections ; deux articles parlent de la version.',
    tone: 'Le ton est choisi ; les notes le suivent.',
    write: 'release-notes.md (12 lignes) et une couverture 16:9 sont prêts.',
    send: 'L’e-mail est parti à team@example.com.',
  },
  question: 'Quel ton donner aux notes de version ?',
  options: [
    ['Court et simple', 'La liste des changements, rien de plus'],
    ['Chaleureux', 'Une courte introduction, puis la liste'],
    ['Détaillé', 'Chaque changement avec un exemple'],
  ],
  notes: `# Notes de version - v2.0

## Nouveautés
- **Des plans que vous pilotez** - écrivez pendant que l’agent travaille ; il le lit à l’étape suivante.
- **Thème verre** - un aspect translucide pour le chat, changé à la volée.
- **33 langues** pour tous les libellés du chat.

## Corrections
- Un appel d’outil qui dépasse le délai le signale dans l’étape au lieu d’arrêter l’exécution.
- Le panneau des fichiers garde sa position de défilement d’une réponse à l’autre.

## Mise à jour
Aucun changement incompatible : mettez à jour les paquets et recompilez.
`,
  coverPrompt: 'Une couverture sobre pour les notes de version v2.0',
  coverTitle: 'Notes de version',
  subject: 'Notes de version - v2.0',
  body: 'Bonjour à tous, les notes de la v2.0 sont en pièce jointe (release-notes.md).',
  declined: 'L’appel a été refusé ; rien n’a été envoyé.',
  final: `Les notes de version de la **v2.0** sont prêtes.

| | |
| --- | --- |
| Fichier | \`release-notes.md\` |
| Couverture | 16:9, dans l’espace de travail |
| Envoyé à | team@example.com |

Nouveautés : des plans que vous pilotez, le thème **verre** et des libellés en 33 langues. Deux corrections, aucun changement incompatible.`,
  changelog: {
    highlights: ['Des plans que vous pilotez', 'Thème verre', '33 langues'],
    fixes: ['Délais dépassés signalés dans l’étape', 'Le panneau des fichiers garde sa position'],
  },
  results: [
    {
      title: 'L’agent v2.0 est sorti : des plans que vous pilotez',
      snippet: 'Les nouveautés de la v2.0 : le pilotage, le thème verre, 33 langues.',
    },
    {
      title: 'Essai du thème verre',
      snippet: 'Un chat translucide qui passe toujours les tests de contraste.',
    },
  ],
  sent: (to) => `Envoyé à ${to} (une boîte fictive : rien n’a quitté cette page).`,
}

export const SCENARIO_WORDS: Record<ScenarioLang, ScenarioWords> = { en, ru, de, es, fr }

/** The run's language for a label language: its own, or English. */
export const scenarioLang = (tag: string): ScenarioLang => {
  const base = tag.toLowerCase().split('-')[0]
  return base in SCENARIO_WORDS ? (base as ScenarioLang) : 'en'
}

export const scenarioWords = (tag: string): ScenarioWords => SCENARIO_WORDS[scenarioLang(tag)]

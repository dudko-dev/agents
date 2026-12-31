// The words of a voice conversation from a catalog of strings: a port of agent-web-ui's
// `locales/voice/build.ts`. The catalogs themselves (33 languages) are that package's: a host reads
// them from there into its own assets; only English is here, for the keys a catalog lacks.

import 'chat_words.dart';
import 'task_words.dart';

/// What a voice conversation says and listens for in English: agent-web-ui's `locales/voice/en.ts`,
/// held to it by a test. Strings with `{placeholders}`; the keys that end in `Phrases`, and `please`, are lists with
/// commas. `{title}` and `{titles}` come in the language's quotes (`quote`).
const Map<String, String> englishVoiceCatalog = {
  'silence': 'It has been quiet for a while, so I will stop listening.',
  'maxDuration': 'We have reached the time limit, so I will stop listening.',
  'stopped': 'Stopped.',
  'autopilotOff': 'Autopilot is off. Every request for approval waits for you.',
  'notReady': 'I am not ready yet.',
  'failed': 'That did not work.',
  'announce': 'I am about to {action}. Speak now if I should ask first.',
  'mayI': 'May I {action}?',
  'mayICode': 'May I {action}? To allow it, say yes and {code}.',
  'onScreen': 'Please answer on the screen.',
  'question': '{question} The options are: {options}.',
  'chooseOption': 'Please choose one of: {options}.',
  'writeFile': 'write the file {path}',
  'deleteFile': 'delete the file {path}',
  'skill': 'read the skill {name} of the server {server}',
  'setting': 'change the setting {label} from {from} to {to}',
  'settingTo': 'change the setting {label} to {to}',
  'action': 'do {label}',
  'address': 'at {url}',
  'tool': 'use the tool {tool}',
  'serverTool': 'use the tool {tool} of {server}',
  'more': 'and more, on the screen',
  'details': 'details on the screen',
  'on': 'on',
  'off': 'off',
  'autopilotOffPhrases':
      'ask me, ask me first, autopilot off, turn off autopilot, turn autopilot off, '
      'switch off autopilot, switch autopilot off, disable autopilot, stop autopilot',
  'allowPhrases':
      'yes, yeah, yep, sure, ok, okay, of course, go ahead, go on, do it, send it, send, send that, '
      'allow, allow it, confirm, approved, fine',
  'denyPhrases': 'no, nope, no thanks, don’t, do not, don’t do it, decline, deny, reject, not now',
  'quote': '"{text}"',
  'please': 'please',
  'stopPhrases':
      'stop, stop it, stop that, stop the task, stop now, cancel, cancel it, cancel that, '
      'cancel the task, stop right there',
  'takeBackPhrases':
      'never mind, nevermind, forget it, forget that, forget about it, drop it, leave it, '
      'scratch that',
  'taskDone': 'The task {title} is finished.',
  'taskAnswer': 'It answers: {answer}',
  'taskTrouble':
      'The task {title} has finished, but not everything in it worked. The details are in the chat.',
  'taskFailed': 'The task {title} failed. The details are in the chat.',
  'tasksDone': 'Finished: {titles}.',
  'tasksTrouble': 'Finished, but not everything worked: {titles}.',
  'tasksFailed': 'Failed: {titles}.',
  'tasksOnScreen': 'Please answer on the screen, for: {titles}.',
  'actionOfTask': '{action}, for the task {title}',
  'questionOfTask': 'The task {title} asks: {question}',
  'taskMessage': 'Background task {title}: {how}.',
  'howDone': 'finished',
  'howTrouble': 'finished, but not everything in it worked',
  'howUnfinished': 'not done, or not all of it',
  'howFailed': 'failed',
  'howStopped': 'stopped',
  'howStoppedTrouble': 'stopped, and not everything in it worked or is known',
  'ownWords': "The task's own words:",
  'ownWordsTrouble': "The task's own words, which may leave that out:",
  'onIt': "I'm on it: {titles}.",
  'stillThinking': 'I am still thinking.',
  'gaveUpKept':
      'That took me too long. I have kept what you asked for: say "go on" to try again, or {back}.',
  'gaveUp': 'That took me too long. If you asked for more, say it again.',
  'startedOnly':
      'I have started: {titles}. Then something went wrong with my answer; if you asked for more, '
      'say it again.',
  'tasksGoOn':
      'Still working in the background: {titles}. A change that needs your approval waits for it on '
      'the screen.',
  'budgetUsedUp':
      'The token budget for the background tasks of this conversation is used up, so they ended '
      'early. Do you want to go on with a new one?',
  'budgetMore': 'Yes',
  'budgetEnough': 'No',
};

final _placeholder = RegExp(r'\{(\w+)\}');

List<String> _listOf(String text) => [
  for (final part in text.split(','))
    if (part.trim() case final phrase when phrase.isNotEmpty) phrase,
];

/// The words for `VoiceChat`'s `words` from [catalog]: the keys of [englishVoiceCatalog], which
/// stands in for those it lacks. "Stop" and "autopilot off" in English are heard in every language.
VoiceChatWords voiceWordsFromCatalog(Map<String, String> catalog) {
  String of(String key) => catalog[key] ?? englishVoiceCatalog[key]!;
  // Filled in one pass: a value with braces in it is no placeholder.
  String say(String key, [Map<String, String> values = const {}]) =>
      of(key).replaceAllMapped(_placeholder, (m) => values[m[1]] ?? m[0]!);
  String quoted(String text) => say('quote', {'text': text});
  Map<String, String> all(Iterable<String> titles) => {'titles': titles.map(quoted).join(', ')};
  final please = _listOf(of('please'));

  /// The phrases, in the order of the catalog, then [always], then each with a "please".
  List<String> phrases(String key, [String? always]) {
    final plain = {..._listOf(of(key)), ?always};
    return [
      ...plain,
      for (final phrase in plain)
        for (final word in please) ...['$phrase $word', '$word $phrase'],
    ];
  }

  final takeBack = phrases('takeBackPhrases');
  String? Function(Map<String, String> args) ofPath(String key) => (args) {
    final path = args['path'] ?? '';
    return path.isEmpty ? null : say(key, {'path': path});
  };

  // The app's own words, for when no model can tell it: the state, and not the answer (that is on
  // the screen).
  String tasksOver(List<VoiceTaskNews> tasks) {
    String sentence(VoiceTaskNews task) => say('taskMessage', {
      'title': quoted(task.title),
      'how': say(
        task.state == VoiceTaskEnd.unfinished
            ? 'howUnfinished'
            : task.trouble
            ? 'howStoppedTrouble'
            : 'howStopped',
      ),
    });
    if (tasks case [final VoiceTaskNews task]) {
      final title = quoted(task.title);
      if (task.failed) return say('taskFailed', {'title': title});
      if (task.state != VoiceTaskEnd.done) return sentence(task);
      return say(task.trouble ? 'taskTrouble' : 'taskDone', {'title': title});
    }
    List<String> some(String key, bool Function(VoiceTaskNews t) which) {
      final titles = [for (final t in tasks.where(which)) t.title];
      return titles.isEmpty ? const [] : [say(key, all(titles))];
    }

    return [
      ...some('tasksDone', (t) => t.state == VoiceTaskEnd.done && !t.trouble),
      ...some('tasksTrouble', (t) => t.state == VoiceTaskEnd.done && t.trouble),
      ...tasks.where((t) => t.state == VoiceTaskEnd.unfinished).map(sentence),
      ...some('tasksFailed', (t) => t.failed),
      ...tasks.where((t) => t.state == VoiceTaskEnd.stopped).map(sentence),
    ].join(' ');
  }

  String taskMessage({
    required String title,
    required VoiceTaskEnd end,
    required String text,
    required bool trouble,
  }) {
    final how = say(switch (end) {
      VoiceTaskEnd.done => trouble ? 'howTrouble' : 'howDone',
      VoiceTaskEnd.failed => 'howFailed',
      VoiceTaskEnd.stopped => trouble ? 'howStoppedTrouble' : 'howStopped',
      VoiceTaskEnd.unfinished => 'howUnfinished',
    });
    final own = end == VoiceTaskEnd.failed
        ? ''
        : '${say(trouble ? 'ownWordsTrouble' : 'ownWords')}\n\n';
    return '${say('taskMessage', {'title': quoted(title), 'how': how})}'
        '${text.isEmpty ? '' : '\n\n$own$text'}';
  }

  return VoiceChatWords(
    silence: say('silence'),
    maxDuration: say('maxDuration'),
    stopped: say('stopped'),
    autopilotOff: say('autopilotOff'),
    notReady: say('notReady'),
    failed: say('failed'),
    announce: (action) => say('announce', {'action': action}),
    mayI: (action, code) => code == null || code.isEmpty
        ? say('mayI', {'action': action})
        : say('mayICode', {'action': action, 'code': code}),
    onScreen: say('onScreen'),
    question: (question, options) => options.isEmpty
        ? question
        : say('question', {'question': question, 'options': options.join(', ')}),
    chooseOption: (options) => say('chooseOption', {'options': options.join(', ')}),
    describe: describeVoiceCall(
      VoiceCallPhrases(
        skill: (name, server) => say('skill', {'name': name, 'server': server}),
        setting: (label, from, to) => from == null || to == null
            ? say('settingTo', {'label': label, 'to': to ?? from ?? ''})
            : say('setting', {'label': label, 'from': from, 'to': to}),
        action: (label) => say('action', {'label': label}),
        address: (url) => say('address', {'url': url}),
        tool: (tool, server) => server == null
            ? say('tool', {'tool': tool})
            : say('serverTool', {'tool': tool, 'server': server}),
        more: say('more'),
        details: say('details'),
        on: say('on'),
        off: say('off'),
        tools: {'fs_write': ofPath('writeFile'), 'fs_delete': ofPath('deleteFile')},
      ),
    ),
    tasksOver: tasksOver,
    tasksOnScreen: (titles) => say('tasksOnScreen', all(titles)),
    actionOfTask: (action, title) =>
        say('actionOfTask', {'action': action, 'title': quoted(title)}),
    questionOfTask: (question, title) =>
        say('questionOfTask', {'question': question, 'title': quoted(title)}),
    taskMessage: taskMessage,
    onIt: (asked) => say('onIt', all(asked)),
    stillThinking: say('stillThinking'),
    gaveUp: ({required kept}) =>
        kept ? say('gaveUpKept', {'back': quoted(takeBack.firstOrNull ?? '')}) : say('gaveUp'),
    startedOnly: (asked) => say('startedOnly', all(asked)),
    tasksGoOn: (titles) => say('tasksGoOn', all(titles)),
    budgetUsedUp: say('budgetUsedUp'),
    budgetMore: say('budgetMore'),
    budgetEnough: say('budgetEnough'),
    // English too: the words most people say to a machine in any language.
    stopPhrases: phrases('stopPhrases', 'stop'),
    takeBackPhrases: takeBack,
    autopilotOffPhrases: phrases('autopilotOffPhrases', 'autopilot off'),
    allowPhrases: phrases('allowPhrases'),
    denyPhrases: phrases('denyPhrases'),
  );
}

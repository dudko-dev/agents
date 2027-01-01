// What a voice conversation says aloud and listens for, with English defaults: a port of
// agent-web-ui's `voice/chat-words.ts`. A host gives its own (`VoiceChat`'s `words`), in the
// person's language.

import '../../state/json.dart' show jsStringify;
import '../../state/types.dart' show ApprovalView;
import 'task_words.dart';

export 'phrases.dart' show hasVoicePhrase, isMadeOfVoicePhrases, isVoicePhrase;

/// What a call would do, in words ([VoiceChatWords.describe], [describeVoiceCall]): short, to be
/// heard; with `full` every argument, for a screen. `title`: the tool's own, where it has one, said
/// instead of its name.
typedef DescribeVoiceCall = String Function(ApprovalView call, {String? title, bool full});

class VoiceChatWords {
  const VoiceChatWords({
    this.silence = 'It has been quiet for a while, so I will stop listening.',
    this.maxDuration = 'We have reached the time limit, so I will stop listening.',
    this.stopped = 'Stopped.',
    this.autopilotOff = 'Autopilot is off. Every request for approval waits for you.',
    this.notReady = 'I am not ready yet.',
    this.failed = 'That did not work.',
    this.announce = _announce,
    this.mayI = _mayI,
    this.onScreen = 'Please answer on the screen.',
    this.question = _question,
    this.chooseOption = _chooseOption,
    this.describe = _describe,
    this.stopPhrases = const [
      'stop',
      'stop it',
      'stop that',
      'stop the task',
      'cancel',
      'cancel it',
      'cancel that',
      'cancel the task',
    ],
    this.takeBackPhrases = const [
      'never mind',
      'nevermind',
      'forget it',
      'forget that',
      'forget about it',
      'drop it',
      'leave it',
    ],
    this.autopilotOffPhrases = const [
      'autopilot off',
      'turn off autopilot',
      'turn autopilot off',
      'switch off autopilot',
      'switch autopilot off',
      'disable autopilot',
      'stop autopilot',
      'ask me first',
    ],
    this.allowPhrases = const [
      'yes',
      'yeah',
      'yep',
      'sure',
      'ok',
      'okay',
      'of course',
      'go ahead',
      'go on',
      'do it',
      'send it',
      'send',
      'send that',
      'allow',
      'allow it',
      'confirm',
      'approved',
      'fine',
    ],
    this.denyPhrases = const [
      'no',
      'nope',
      'no thanks',
      'don’t',
      "don't",
      'do not',
      'don’t do it',
      "don't do it",
      'decline',
      'deny',
      'reject',
      'not now',
    ],
    this.tasksOver = defaultTasksOver,
    this.tasksOnScreen = defaultTasksOnScreen,
    this.actionOfTask = defaultActionOfTask,
    this.questionOfTask = defaultQuestionOfTask,
    this.taskMessage = defaultTaskMessage,
    this.onIt = defaultOnIt,
    this.stillThinking = 'I am still thinking.',
    this.gaveUp = defaultGaveUp,
    this.startedOnly = defaultStartedOnly,
    this.tasksGoOn = defaultTasksGoOn,
    this.budgetUsedUp =
        'The token budget for the background tasks of this conversation is used up, so they ended '
        'early. Do you want to go on with a new one?',
    this.budgetMore = 'Yes',
    this.budgetEnough = 'No',
  });

  /// Said before the conversation closes for silence; '' says nothing.
  final String silence;

  /// Said before it closes at its longest.
  final String maxDuration;

  /// The person said to stop the task, and it was stopped.
  final String stopped;

  /// The person switched autopilot off by a phrase.
  final String autopilotOff;

  /// The agent cannot take a request yet.
  final String notReady;

  /// A run ended with an error (the screen has it).
  final String failed;

  /// Before a call that cannot be undone runs on autopilot; `action` is [describe]'s.
  final String Function(String action) announce;

  /// A question for approval. When `code` is given it must say it.
  final String Function(String action, String? code) mayI;

  /// The question got no clear answer, or nothing spoken can answer it: the card is the way.
  final String onScreen;

  /// The model's own question (`ask_user`).
  final String Function(String question, List<String> options) question;

  /// The spoken answer is none of the options.
  final String Function(List<String> options) chooseOption;

  /// What a call would do, to follow "I am about to" and "May I": short, to be heard. With `full`,
  /// everything about it, for a card.
  final DescribeVoiceCall describe;

  /// An utterance that is exactly one of these stops the run.
  final List<String> stopPhrases;

  /// With background tasks, an utterance that is exactly one of these takes back what the person
  /// asked just before and nobody has done yet, or the one task just started from it; no other task
  /// is stopped by it. With nothing to take back it is for the model, like any words.
  final List<String> takeBackPhrases;

  /// An utterance with one of these in it switches autopilot off.
  final List<String> autopilotOffPhrases;

  /// What says yes and nothing else. While a request for approval is pending, words made of these
  /// that are no answer to the question are never given to the run: it is asked again.
  final List<String> allowPhrases;

  /// What says no and nothing else: a "no" to a request for approval where there is no model to
  /// read the reply (voice turn by turn).
  final List<String> denyPhrases;

  // ── background tasks ──

  /// One or several tasks are over; never empty.
  final String Function(List<VoiceTaskNews> tasks) tasksOver;

  /// These tasks wait for something only the screen can answer.
  final String Function(List<String> titles) tasksOnScreen;

  /// The action of a request for approval ([describe]), said with the task that asks.
  final String Function(String action, String title) actionOfTask;

  /// A task's own question.
  final String Function(String question, String title) questionOfTask;

  /// The message that a task which is over leaves in the chat; `text`: its answer or its error.
  final String Function({
    required String title,
    required VoiceTaskEnd end,
    required String text,
    required bool trouble,
  })
  taskMessage;

  /// The answer to a request that only started tasks: said by the app, as a model may say that all
  /// is done already. `asked`: what was asked of each, in the person's own words.
  final String Function(List<String> asked) onIt;

  /// The model takes long to answer: said once, while it goes on.
  final String stillThinking;

  /// The model has taken too long and was stopped. `kept`: what they asked for is tried again when
  /// they next speak to the assistant.
  final String Function({required bool kept}) gaveUp;

  /// These tasks were started, and then the voice's own model failed: nothing else is known. In the
  /// person's own words, as in [onIt].
  final String Function(List<String> asked) startedOnly;

  /// The message left in the chat when the conversation ends while these tasks go on.
  final String Function(List<String> titles) tasksGoOn;

  /// The token budget of the tasks is used up: asked, with the two answers after it.
  final String budgetUsedUp;

  /// Its two answers: a new budget of the same size, or none.
  final String budgetMore;
  final String budgetEnough;
}

String _announce(String action) => 'I am about to $action. Speak now if I should ask first.';

String _mayI(String action, String? code) => code == null || code.isEmpty
    ? 'May I $action?'
    : 'May I $action? To allow it, say yes and $code.';

String _question(String question, List<String> options) =>
    options.isEmpty ? question : '$question The options are: ${options.join(', ')}.';

String _chooseOption(List<String> options) => 'Please choose one of: ${options.join(', ')}.';

/// The longest value and title said aloud; of a value and of all of a call on a card.
const _valueChars = 100;
const _titleChars = 60;
const _cardValueChars = 4000;
const _cardChars = 12000;

/// The names of the arguments that tell one call from another, the most telling first: who gets it,
/// which file, which address, what it is called. Compared without case, `_` and `-`.
const _telling = [
  ...['to', 'recipient', 'recipients', 'email', 'emails'],
  ...['path', 'filepath', 'file', 'filename', 'files', 'paths'],
  ...['url', 'uri', 'address', 'host', 'domain'],
  ...['title', 'subject', 'name'],
];

/// A text, a number, or a list of them: what can be said as it is.
bool _isSaid(Object? value) => value is List
    ? value.every((one) => one is String || one is num)
    : value is String || value is num;

final _hidden = RegExp(
  r'[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+',
);
final _blanks = RegExp(r'\s+');
final _lineEnds = RegExp('\r\n?|[\u2028\u2029]');
final _hiddenButBreaks = RegExp(
  r'[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+',
);
final _blankLines = RegExp(r'^(?:[^\S\n]*\n)+');

String _textOf(Object? value) => value is String ? value : jsStringify(value);

/// One line, without the characters that hide or reorder text: what is said.
String _plain(Object? value) =>
    _textOf(value).replaceAll(_hidden, ' ').replaceAll(_blanks, ' ').trim();

/// What a card shows: the same characters gone, the lines and their indentation kept. Code read as
/// one line can say something else - a comment then seems to cover what follows it. Every kind of
/// line break a script ends a line with is one here.
String _kept(Object? value) {
  final text = _textOf(value)
      .replaceAll(_lineEnds, '\n')
      .replaceAll(_hiddenButBreaks, ' ')
      .replaceFirst(_blankLines, '')
      .trimRight();
  return text.contains('\n') ? text : text.trimLeft();
}

bool _isBlock(String text) => text.contains('\n');

/// A value of several lines stands under its name, set in: none of its lines passes for another.
String _underName(String name, String value) =>
    _isBlock(value) ? '$name\n  ${value.replaceAll('\n', '\n  ')}' : '$name $value';

/// In one line while each is one; else each on its own.
String _listed(Iterable<String> items, String apart) =>
    items.join(items.any(_isBlock) ? '\n' : apart);

/// The sentences a call is described with ([describeVoiceCall]); English unless a host gives its
/// own. A `null` side of a setting means it is not known.
class VoiceCallPhrases {
  const VoiceCallPhrases({
    this.skill = _skill,
    this.setting = _setting,
    this.action = _action,
    this.address = _address,
    this.tool = _tool,
    this.more = 'and more, on the screen',
    this.details = 'details on the screen',
    this.on = 'on',
    this.off = 'off',
    this.tools = const {},
  });
  final String Function(String name, String server) skill;
  final String Function(String label, String? from, String? to) setting;
  final String Function(String label) action;
  final String Function(String url) address;

  /// [server] is the MCP server the tool belongs to.
  final String Function(String tool, String? server) tool;

  /// Said where a long value is cut: what is left out is on the screen.
  final String more;

  /// Said when not all of a call was said: the rest is on the screen.
  final String details;
  final String on;
  final String off;

  /// A sentence of a tool's own, by its name, from the call's string arguments, cleaned and cut as
  /// they are said; one that gives `null` falls back to [tool].
  final Map<String, String? Function(Map<String, String> args)> tools;

  static String _skill(String name, String server) =>
      'read the skill "$name" of the server $server';
  static String _setting(String label, String? from, String? to) =>
      'change the setting "$label"'
      '${from == null || from.isEmpty ? '' : ' from $from'}'
      '${to == null || to.isEmpty ? '' : ' to $to'}';
  static String _action(String label) => 'do "$label"';
  static String _address(String url) => 'at $url';
  static String _tool(String tool, String? server) =>
      'use $tool${server == null ? '' : ' of $server'}';
}

/// What a call would do, in words: what [VoiceChatWords.describe] is made with, without the
/// characters that hide or reorder text. Said aloud it is one short line - what is done, and the one
/// argument that tells which - and says when something was left out, as a yes covers all of the
/// call. With `full`, for a card: every argument, its lines kept.
DescribeVoiceCall describeVoiceCall([VoiceCallPhrases phrases = const VoiceCallPhrases()]) {
  String cut(String text, int max) =>
      text.length <= max ? text : String.fromCharCodes(text.runes.take(max));

  /// What is left out is said to be: an ellipsis is not heard.
  String clip(String text, int max) =>
      text.length <= max ? text : '${cut(text, max)} ${phrases.more}';

  String argumentsOf(Object? input) {
    if (input == null) return '';
    if (input is! Map) return clip(_kept(input), _cardValueChars);
    return _listed([
      for (final MapEntry(:key, :value) in input.entries)
        _underName(_plain('$key'), clip(_kept(value), _cardValueChars)),
    ], ', ');
  }

  /// The one argument that tells which, and whether it is all the call is given.
  ({String value, bool whole}) telling(Object? input) {
    if (input == null) return (value: '', whole: true);
    if (input is! Map) {
      final value = _plain(input);
      return (value: cut(value, _valueChars).trim(), whole: value.length <= _valueChars);
    }
    for (final name in _telling) {
      final found = input.entries
          .where(
            (e) =>
                '${e.key}'.replaceAll(RegExp('[_-]'), '').toLowerCase() == name && _isSaid(e.value),
          )
          .firstOrNull
          ?.value;
      if (found == null) continue;
      final value = _plain(
        found is List
            ? [for (final one in found) one is String ? one : jsStringify(one)].join(', ')
            : found,
      );
      if (value.isEmpty) continue;
      return (
        value: cut(value, _valueChars).trim(),
        whole: input.length == 1 && value.length <= _valueChars,
      );
    }
    return (value: '', whole: input.isEmpty);
  }

  String? settingOf(Map<String, Object?>? side) {
    if (side == null) return null;
    if (side['text'] case final String text) return _plain(text);
    return _plain(switch (side['value']) {
      final bool on => on ? phrases.on : phrases.off,
      final value => value,
    });
  }

  String whole(String said, bool all) => all ? said : '$said, ${phrases.details}';

  return (call, {title, full = false}) {
    if (call.skill case final skill?) {
      return phrases.skill(_plain(skill.name), _plain(skill.server));
    }
    if (call.change case final change?) {
      final label = _plain(change.label);
      final note = (change.note ?? '').isEmpty ? '' : '. ${_plain(change.note)}';
      if (change.kind == 'setting') {
        return '${phrases.setting(label, settingOf(change.from), settingOf(change.to))}$note';
      }
      final shown = [
        if (full)
          for (final line in change.lines) _underName(_plain(line.label), _kept(line.value)),
      ];
      // After a value of several lines, what follows starts a line of its own.
      final block = shown.any(_isBlock);
      final apart = block ? '\n' : ', ';
      final lines = [for (final line in shown) '$apart$line'].join();
      final url = (change.url ?? '').isEmpty ? '' : '$apart${phrases.address(_plain(change.url))}';
      final said = whole('${phrases.action(label)}$lines$url', full || change.lines.isEmpty);
      return '$said${block && note.isNotEmpty ? '\n${_plain(change.note)}' : note}';
    }
    final input = call.input;
    // (An input that is no object has one thing in it, or none.)
    final one = input is! Map || input.length <= 1;
    // On a card, only when it cannot leave anything out, nor make one line of several.
    final fits =
        one &&
        !(input is Map && input.values.any((value) => value is String && _isBlock(_kept(value))));
    if (phrases.tools[call.name] case final own? when input is Map && (!full || fits)) {
      final said = own({
        for (final MapEntry(:key, :value) in input.entries)
          if (value is String) '$key': clip(_plain(value), _valueChars),
      });
      if (said != null && said.isNotEmpty) return whole(said, full || one);
    }
    // "server__tool" is the tool "tool" of the server "server".
    final name = call.name;
    final at = name.indexOf('__');
    final named = (at > 0 ? name.substring(at + 2) : name).replaceAll(RegExp('_+'), ' ');
    final server = at > 0 ? _plain(name.substring(0, at)) : null;
    final own = full ? '' : _plain(title ?? '');
    final tool = phrases.tool(own.isEmpty ? _plain(named) : cut(own, _titleChars).trim(), server);
    if (full) {
      final what = _listed(
        [_kept(call.summary ?? ''), argumentsOf(input)].where((part) => part.isNotEmpty),
        '. ',
      );
      return '$tool${what.isEmpty ? '' : ':${_isBlock(what) ? '\n' : ' '}${clip(what, _cardChars)}'}';
    }
    final summary = _plain(call.summary ?? '');
    if (call.siteWrite case final write?) {
      final url = cut(_plain(write.url), _valueChars).trim();
      return whole('$tool: ${_plain(write.method)} $url', false);
    }
    if (summary.isNotEmpty) {
      return whole(
        '$tool: ${cut(summary, _valueChars).trim()}',
        summary.length <= _valueChars && one,
      );
    }
    final said = telling(input);
    return whole(said.value.isEmpty ? tool : '$tool: ${said.value}', said.whole);
  };
}

final _describeInEnglish = describeVoiceCall();
String _describe(ApprovalView call, {String? title, bool full = false}) =>
    _describeInEnglish(call, title: title, full: full);

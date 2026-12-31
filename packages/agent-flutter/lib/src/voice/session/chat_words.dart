// What a voice conversation says aloud and listens for, with English defaults: a port of
// agent-web-ui's `voice/chat-words.ts`. A host gives its own (`VoiceChat`'s `words`), in the
// person's language.

import 'package:unorm_dart/unorm_dart.dart' show nfkc;

import '../../state/json.dart' show jsStringify;
import '../../state/types.dart' show ApprovalView;
import 'task_words.dart';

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

  /// What a call would do, to follow "I am about to" and "May I".
  final String Function(ApprovalView call) describe;

  /// An utterance that is exactly one of these stops the run.
  final List<String> stopPhrases;

  /// With background tasks, an utterance that is exactly one of these takes back what the person
  /// asked just before and nobody has done yet, or the one task just started from it; no other task
  /// is stopped by it. With nothing to take back it is for the model, like any words.
  final List<String> takeBackPhrases;

  /// An utterance with one of these in it switches autopilot off.
  final List<String> autopilotOffPhrases;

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
}

String _announce(String action) => 'I am about to $action. Speak now if I should ask first.';

String _mayI(String action, String? code) => code == null || code.isEmpty
    ? 'May I $action?'
    : 'May I $action? To allow it, say yes and $code.';

String _question(String question, List<String> options) =>
    options.isEmpty ? question : '$question The options are: ${options.join(', ')}.';

String _chooseOption(List<String> options) => 'Please choose one of: ${options.join(', ')}.';

/// The longest value of an argument, and all of a call, as they are read aloud.
const _valueChars = 100;
const _callChars = 300;

final _hidden = RegExp(
  r'[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+',
);
final _blanks = RegExp(r'\s+');

/// One line, without the characters that hide or reorder text.
String _plain(Object? value) => (value is String ? value : jsStringify(value))
    .replaceAll(_hidden, ' ')
    .replaceAll(_blanks, ' ')
    .trim();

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

  /// Said where a long value is cut.
  final String more;
  final String on;
  final String off;

  /// A sentence of a tool's own, by its name, from the call's string arguments; one that gives
  /// `null` falls back to [tool].
  final Map<String, String? Function(Map<String, String> args)> tools;

  static String _skill(String name, String server) =>
      'read the skill "$name" of the server $server';
  static String _setting(String label, String? from, String? to) =>
      'change the setting "$label"'
      '${from == null ? '' : ' from $from'}${to == null ? '' : ' to $to'}';
  static String _action(String label) => 'do "$label"';
  static String _address(String url) => 'at $url';
  static String _tool(String tool, String? server) =>
      'use $tool${server == null ? '' : ' of $server'}';
}

/// Says a call aloud: what [VoiceChatWords.describe] is made with.
String Function(ApprovalView call) describeVoiceCall([
  VoiceCallPhrases phrases = const VoiceCallPhrases(),
]) {
  /// What is left out is said to be: an ellipsis is not heard, and a yes would cover it.
  String clip(String text, int max) =>
      text.length <= max ? text : '${String.fromCharCodes(text.runes.take(max))} ${phrases.more}';

  String argumentsOf(Object? input) {
    if (input == null) return '';
    if (input is! Map) return _plain(input);
    return [
      for (final MapEntry(:key, :value) in input.entries)
        '${_plain('$key')} ${clip(_plain(value), _valueChars)}',
    ].join(', ');
  }

  String? settingOf(Map<String, Object?>? side) {
    if (side == null) return null;
    if (side['text'] case final String text) return _plain(text);
    return _plain(switch (side['value']) {
      final bool on => on ? phrases.on : phrases.off,
      final String text => text,
      final value => jsStringify(value),
    });
  }

  return (call) {
    if (call.skill case final skill?) {
      return phrases.skill(_plain(skill.name), _plain(skill.server));
    }
    if (call.change case final change?) {
      final label = _plain(change.label);
      final note = (change.note ?? '').isEmpty ? '' : '. ${_plain(change.note)}';
      if (change.kind == 'setting') {
        return '${phrases.setting(label, settingOf(change.from), settingOf(change.to))}$note';
      }
      final lines = [
        for (final line in change.lines) ', ${_plain(line.label)} ${_plain(line.value)}',
      ].join();
      final url = (change.url ?? '').isEmpty ? '' : ', ${phrases.address(_plain(change.url))}';
      return '${phrases.action(label)}$lines$url$note';
    }
    final input = call.input;
    if (phrases.tools[call.name] case final own? when input is Map) {
      final said = own({
        for (final MapEntry(:key, :value) in input.entries)
          if (value is String) '$key': clip(_plain(value), _callChars),
      });
      if (said != null && said.isNotEmpty) return said;
    }
    // "server__tool" is the tool "tool" of the server "server".
    final name = call.name;
    final at = name.indexOf('__');
    final tool = (at > 0 ? name.substring(at + 2) : name).replaceAll(RegExp('_+'), ' ');
    final server = at > 0 ? _plain(name.substring(0, at)) : null;
    final summary = _plain(call.summary ?? '');
    final what = summary.isEmpty ? argumentsOf(input) : summary;
    return '${phrases.tool(_plain(tool), server)}'
        '${what.isEmpty ? '' : ': ${clip(what, _callChars)}'}';
  };
}

final _describeInEnglish = describeVoiceCall();
String _describe(ApprovalView call) => _describeInEnglish(call);

final _notWord = RegExp(r'[^\p{L}\p{M}\p{N}]+', unicode: true);
final _filler = RegExp(r' (?:please|the)(?= )');

/// Words alone, small, without "please" and "the". The Greek sigma at a word's end is written as
/// the other one: it has no small form of its own in Dart.
String _bare(String text) => ' ${nfkc(text).toLowerCase()} '
    .replaceAll('ς', 'σ')
    .replaceAll(_notWord, ' ')
    .replaceAll(_filler, '')
    .trim();

/// Whether all of an utterance is one of the phrases.
bool isVoicePhrase(String utterance, List<String> phrases) {
  final said = _bare(utterance);
  return said.isNotEmpty && phrases.any((phrase) => _bare(phrase) == said);
}

/// Whether one of the phrases is in an utterance, as whole words.
bool hasVoicePhrase(String utterance, List<String> phrases) {
  final said = ' ${_bare(utterance)} ';
  return phrases.map(_bare).any((phrase) => phrase.isNotEmpty && said.contains(' $phrase '));
}

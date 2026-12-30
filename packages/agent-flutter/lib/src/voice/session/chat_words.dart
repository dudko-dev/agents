// What a voice conversation says aloud and listens for, with English defaults: a port of
// agent-web-ui's `voice/chat-words.ts`. A host gives its own (`VoiceChat`'s `words`), in the
// person's language.

import 'package:unorm_dart/unorm_dart.dart' show nfkc;

import '../../state/json.dart' show jsStringify;
import '../../state/types.dart' show ApprovalView;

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

  /// An utterance with one of these in it switches autopilot off.
  final List<String> autopilotOffPhrases;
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

/// What is left out is said to be: an ellipsis is not heard, and a yes would cover it.
String _clip(String text, int max) => text.length <= max
    ? text
    : '${String.fromCharCodes(text.runes.take(max))} and more, on the screen';

String _argumentsOf(Object? input) {
  if (input == null) return '';
  if (input is! Map) return _plain(input);
  return [
    for (final MapEntry(:key, :value) in input.entries)
      '${_plain('$key')} ${_clip(_plain(value), _valueChars)}',
  ].join(', ');
}

String _settingOf(Map<String, Object?> side) {
  if (side['text'] case final String text) return text;
  return switch (side['value']) {
    final bool on => on ? 'on' : 'off',
    final String text => text,
    final value => jsStringify(value),
  };
}

String _describe(ApprovalView call) {
  if (call.skill case final skill?) {
    return 'read the skill "${_plain(skill.name)}" of the server ${_plain(skill.server)}';
  }
  if (call.change case final change?) {
    final label = _plain(change.label);
    final note = (change.note ?? '').isEmpty ? '' : '. ${_plain(change.note)}';
    if (change.kind == 'setting') {
      final from = change.from == null ? '' : ' from ${_plain(_settingOf(change.from!))}';
      final to = change.to == null ? '' : ' to ${_plain(_settingOf(change.to!))}';
      return 'change the setting "$label"$from$to$note';
    }
    final lines = [
      for (final line in change.lines) ', ${_plain(line.label)} ${_plain(line.value)}',
    ].join();
    final url = (change.url ?? '').isEmpty ? '' : ', at ${_plain(change.url)}';
    return 'do "$label"$lines$url$note';
  }
  // "server__tool" is the tool "tool" of the server "server".
  final name = call.name;
  final at = name.indexOf('__');
  final tool = (at > 0 ? name.substring(at + 2) : name).replaceAll(RegExp('_+'), ' ');
  final server = at > 0 ? ' of ${name.substring(0, at)}' : '';
  final summary = _plain(call.summary ?? '');
  final what = summary.isEmpty ? _argumentsOf(call.input) : summary;
  return 'use ${_plain(tool + server)}${what.isEmpty ? '' : ': ${_clip(what, _callChars)}'}';
}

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

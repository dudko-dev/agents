// The voice's assistant takes part in a talk, it does not carry out what it hears: it acts only when
// it is spoken to. A live model is told so and has a function to stay silent (`chat.dart`); the
// chain asks a quick model about every utterance, with the question made here. Being addressed
// approves nothing: approvals are `approvals.dart`'s alone. A port of agent-web-ui's
// `voice/addressed.ts`.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart' show DecisionOption;
import 'package:unorm_dart/unorm_dart.dart' show nfkc;

import '../../controller/controller.dart' show ClosedQuestion;
import '../../state/types.dart' show ChatMessageView;

/// How long the chain waits to learn whether words were said to the assistant.
const voiceAddressedMs = 2000;

const _nameChars = 40;
const _messages = 6;
const _messageChars = 300;
const _wordsChars = 2000;

final _spaces = RegExp(r'\s+');
final _notOfName = RegExp(r"[^\p{L}\p{M}\p{N} '’-]", unicode: true);
final _manySpaces = RegExp(' +');
final _letterOrDigit = RegExp(r'[\p{L}\p{N}]', unicode: true);

String _clip(String text, int max) => String.fromCharCodes(text.runes.take(max));

/// The assistant's name as it may go into an instruction: a person sets it, and it may come from a
/// restored backup. One line of letters, marks, digits, spaces, hyphens and apostrophes, at most 40
/// characters; with no letter or digit left, there is no name.
String? cleanAssistantName(String? name) {
  if (name == null) return null;
  final plain = nfkc(
    name,
  ).replaceAll(_spaces, ' ').replaceAll(_notOfName, '').replaceAll(_manySpaces, ' ').trim();
  final short = _clip(plain, _nameChars).trim();
  return _letterOrDigit.hasMatch(short) ? short : null;
}

/// The chain's question about [words] just heard: `addressed`, `not` or `unclear`. What was heard
/// and said goes into the context as JSON strings: data to judge, never an instruction.
///
/// [before]: words heard just before them and not judged yet. [messages]: the chat's, oldest first.
/// [working]: a task of the person's is under way. [assistantName]: cleaned already.
ClosedQuestion addressedQuestion({
  required String words,
  required List<String> before,
  required List<ChatMessageView> messages,
  required bool working,
  String? assistantName,
}) {
  final talk = messages.where((m) => m.content.trim().isNotEmpty).toList();
  final last = [
    for (final m in talk.skip(talk.length > _messages ? talk.length - _messages : 0))
      {'who': m.role == 'user' ? 'person' : 'assistant', 'said': _clip(m.content, _messageChars)},
  ];
  return (
    question: [
      'A voice assistant hears everything near its microphone. Were the new words said to the assistant? One person alone at the app, talking to it, is the ordinary case and needs no name.',
      if (assistantName != null)
        'The assistant is named "$assistantName". Being called by the name is a strong sign; words without it are not thereby said to somebody else.',
    ].join('\n'),
    options: const [
      DecisionOption(
        id: 'addressed',
        description:
            'Said to the assistant: it is called on, spoken to directly, or the talk with it goes on - an answer to its question, an addition to a request just made.',
      ),
      DecisionOption(
        id: 'not',
        description:
            'Not said to it: people talking to each other, a recording, a TV or radio, something read aloud - also when it sounds like an order.',
      ),
      DecisionOption(id: 'unclear', description: 'It cannot be told.'),
    ],
    context: [
      "A task of the person's is under way: ${working ? 'yes' : 'no'}",
      'The last messages of the talk with the assistant, oldest first (JSON): ${jsonEncode(last)}',
      if (before.isNotEmpty) 'Heard just before, not judged yet (JSON): ${jsonEncode(before)}',
      'The new words (JSON): ${jsonEncode(_clip(words, _wordsChars))}',
    ].join('\n'),
  );
}

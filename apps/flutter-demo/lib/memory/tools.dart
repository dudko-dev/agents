// The assistant's two note tools (apps/app's `memory/tools.ts`): `remember_fact` (a new note, or
// a changed one with `replaces`) and `forget_fact`, on the demo's store. Both are writes, and both
// run without a consent card (`memoryApprovalRules`): the note stays on this device, and the card
// in the answer shows it with Undo. Every save is checked by `checkFact`; what the tools answer is
// what the chat's card reads back (`cards.dart`): the note's id and text.

import 'package:dudko_agent/dudko_agent.dart';

import 'facts.dart';
import 'store.dart';

/// Why a save was refused, in English for the model: what to do instead.
String refusalOf(FactResult result) => switch (result.problem!) {
  FactProblem.empty => 'the note is empty - write it as one short sentence',
  FactProblem.long =>
    'the note is longer than ${memoryLimits.maxChars} characters - keep one thing per note and write it shorter',
  FactProblem.secret =>
    'refused: it looks like ${result.secret ?? 'a secret'}. Never keep a password, a key or a token in memory - tell the user it was not saved',
  FactProblem.card =>
    'refused: it looks like a payment card number. Never keep one in memory - tell the user it was not saved',
  FactProblem.duplicate => 'that note is kept already',
  FactProblem.full =>
    'memory is full (${memoryLimits.maxFacts} notes). Nothing was saved: ask the user which note to forget, or change one with replaces',
  FactProblem.tokens =>
    'memory is full (about ${memoryLimits.maxTokens} tokens of notes). Nothing was saved: ask the user which note to forget, or change one with replaces',
  FactProblem.missing => 'that note is not kept any more',
};

/// The notes as the error that names none of them lists them (at most ~2,000 characters).
String _notesList(List<Fact> facts) {
  final lines = <String>[];
  var size = 0;
  for (final fact in inPromptOrder(facts)) {
    final line = '"${factLine(fact.text)}"';
    if (size + line.length > 2000) {
      lines.add('…');
      break;
    }
    lines.add(line);
    size += line.length + 2;
  }
  return lines.isEmpty ? 'none' : lines.join('; ');
}

String _cut(String text) {
  final line = factLine(text);
  return line.length > 120 ? line.substring(0, 120) : line;
}

String _stringOf(Object? input, String key) {
  final v = input is Map ? input[key] : null;
  if (v is! String) throw ArgumentError('$key must be a string');
  return v;
}

/// The two tools, with memory on. Never for a helper.
Map<String, AgentTool> createMemoryTools(FactsStore store) => {
  rememberTool: defineTool(
    description:
        "Keep a short note of your own for later conversations with this user - something worth knowing next time: about them (name, city, language, units, diet, how they like answers), their work and projects, a decision taken, a preference, the standing context of what they do. Use it when they ask you to remember something, or when you learn something durable that will clearly help later; never for details of the task at hand. One note per call, in the user's language. Never a password, a key, a code, a card or account number; no health, financial, religious, political or other sensitive details unless the user asks in so many words. How to do a kind of task is a lesson (save_skill), not a note. To change a note that is no longer true, pass its exact text as replaces.",
    inputSchema: {
      'type': 'object',
      'properties': {
        'fact': {
          'type': 'string',
          'description':
              'The note, one short sentence (at most ${memoryLimits.maxChars} characters)',
        },
        'replaces': {
          'type': 'string',
          'description': 'The exact text of the note this one replaces, when something changed',
        },
      },
      'required': ['fact'],
      'additionalProperties': false,
    },
    promptHint: '{ fact: string, replaces?: string }',
    execute: (input, _) async {
      final fact = _stringOf(input, 'fact');
      final replaces = input is Map && input['replaces'] is String
          ? input['replaces'] as String
          : null;
      await store.load();
      if (replaces != null && replaces.trim().isNotEmpty) {
        final old = findFact(store.list(), replaces);
        if (old == null) {
          throw StateError(
            'no note matches replaces "${_cut(replaces)}" - the notes are: ${_notesList(store.list())}',
          );
        }
        final result = await store.update(old.id, fact);
        if (!result.ok) throw StateError(refusalOf(result));
        return {
          'updated': true,
          'id': result.fact!.id,
          'fact': result.fact!.text,
          'before': old.text,
        };
      }
      final result = await store.add(fact, FactBy.assistant);
      if (result.ok) return {'remembered': true, 'id': result.fact!.id, 'fact': result.fact!.text};
      if (result.problem == FactProblem.duplicate && result.same != null) {
        return {
          'remembered': false,
          'already': true,
          'id': result.same!.id,
          'fact': result.same!.text,
        };
      }
      throw StateError(refusalOf(result));
    },
  ),
  forgetTool: defineTool(
    description:
        'Forget one of your notes: when the user asks you to forget something ("forget where I live"), or a note of yours turned out wrong. Pass the note\'s exact text as it is listed in your notes; call it once per note.',
    inputSchema: {
      'type': 'object',
      'properties': {
        'fact': {'type': 'string', 'description': 'The exact text of the note to forget'},
      },
      'required': ['fact'],
      'additionalProperties': false,
    },
    promptHint: '{ fact: string }',
    execute: (input, _) async {
      final fact = _stringOf(input, 'fact');
      await store.load();
      final found = findFact(store.list(), fact);
      if (found == null) {
        throw StateError(
          'no note matches "${_cut(fact)}" - the notes are: ${_notesList(store.list())}',
        );
      }
      final gone = await store.remove(found.id);
      if (gone == null) throw StateError('that note is not kept any more');
      return {'forgotten': true, 'id': gone.id, 'fact': gone.text, 'at': gone.at};
    },
  ),
};

/// The consent rules of the two tools: they run without a card (the note stays on this device;
/// the chat's card shows it with Undo).
const memoryApprovalRules = {rememberTool: ToolPermission.allow, forgetTool: ToolPermission.allow};

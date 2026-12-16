// A note the assistant kept, changed or forgot, as the chat's card reads it back from the tool's
// own answer (apps/app's `memory/cards.ts`): what Undo does and whether it still can.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

import 'facts.dart';
import 'store.dart';

class MemoryEvent {
  const MemoryEvent(this.kind, {required this.id, required this.text, this.before, this.at = 0});
  final MemoryKind kind;
  final String id;
  final String text;

  /// The note before an update.
  final String? before;

  /// When a forgotten note had been saved (its place back on Undo).
  final int at;
}

String? _textOf(Object? value) {
  if (value is! String) return null;
  final text = cleanFact(value);
  return text.isNotEmpty && text.length <= 2000 ? text : null;
}

/// The event of a finished, successful call of one of the two tools; null for anything else -
/// a call still running, a refusal, another tool, an answer of another shape.
MemoryEvent? memoryEventOf(ToolCallView call) {
  if (call.calling || call.ok == false) return null;
  if (call.name != rememberTool && call.name != forgetTool) return null;
  final o = call.output;
  if (o is! Map) return null;
  final id = o['id'] is String && factIdPattern.hasMatch(o['id'] as String)
      ? o['id'] as String
      : null;
  final text = _textOf(o['fact']);
  if (id == null || text == null) return null;
  if (call.name == rememberTool && o['remembered'] == true) {
    return MemoryEvent(MemoryKind.saved, id: id, text: text);
  }
  if (call.name == rememberTool && o['updated'] == true) {
    final before = _textOf(o['before']);
    return before == null
        ? null
        : MemoryEvent(MemoryKind.updated, id: id, text: text, before: before);
  }
  if (call.name == forgetTool && o['forgotten'] == true) {
    final at = o['at'] is int && (o['at'] as int) >= 0 ? o['at'] as int : 0;
    return MemoryEvent(MemoryKind.forgotten, id: id, text: text, at: at);
  }
  return null;
}

enum UndoState { can, undone, gone }

/// Whether Undo can still take the event back, given the notes as they are now.
UndoState undoStateOf(MemoryEvent event, List<Fact> facts) {
  final fact = facts.where((f) => f.id == event.id).firstOrNull;
  switch (event.kind) {
    case MemoryKind.saved:
      if (fact == null) return UndoState.undone;
      return factKey(fact.text) == factKey(event.text) ? UndoState.can : UndoState.gone;
    case MemoryKind.updated:
      if (fact == null) return UndoState.gone;
      if (factKey(fact.text) == factKey(event.text)) return UndoState.can;
      return factKey(fact.text) == factKey(event.before ?? '') ? UndoState.undone : UndoState.gone;
    case MemoryKind.forgotten:
      return fact != null || facts.any((f) => factKey(f.text) == factKey(event.text))
          ? UndoState.undone
          : UndoState.can;
  }
}

/// Take the event back. Null when it went through, else the refusal (a full memory, a note
/// kept since).
Future<FactResult?> undoMemory(MemoryEvent event, FactsStore store) async {
  switch (event.kind) {
    case MemoryKind.saved:
      await store.remove(event.id);
      return null;
    case MemoryKind.updated:
      final r = await store.update(event.id, event.before!);
      return r.ok ? null : r;
    case MemoryKind.forgotten:
      final r = await store.putBack(id: event.id, text: event.text, at: event.at);
      return r.ok ? null : r;
  }
}

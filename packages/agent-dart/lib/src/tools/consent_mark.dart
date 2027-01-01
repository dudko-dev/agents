// The marks of the app's own tools (`createHostSettings`; `tools/consent-mark.ts`). One that
// changes the app is asked every time, whatever the mode, a rule or an "always allow" says
// (`decideToolPermission`); none of them goes to a helper or a subagent.

import 'dart:async';

import '../agent/task_undo_shared.dart' show UndoOutcome;
import '../json.dart';
import 'tool.dart';

/// One value of a setting on a consent card: as stored, and in the person's words.
class ToolChangeValue {
  const ToolChangeValue(this.value, [this.text]);

  /// A `String`, a `bool` or a `num`.
  final Object value;

  /// The host's words for it. Absent for a plain on / off: the UI says that itself.
  final String? text;

  Map<String, Object?> toJson() => compact({'value': value, 'text': text});

  /// The value of a stored or received map, or null when it is not one.
  static ToolChangeValue? fromJson(Object? v) {
    if (v is! Map) return null;
    final value = v['value'];
    if (value is! String && value is! num && value is! bool) return null;
    final text = v['text'];
    return ToolChangeValue(value as Object, text is String ? text : null);
  }
}

/// One line of an action's card.
typedef ToolChangeLine = ({String label, String value});

/// What a call would change (see `ToolApprovalRequest.change`). Every string is plain text.
class ToolChangeView {
  const ToolChangeView({
    required this.kind,
    required this.id,
    required this.label,
    this.from,
    this.to,
    this.lines,
    this.url,
    this.note,
  });

  /// `'setting'` or `'action'`.
  final String kind;

  /// The setting's or the action's id.
  final String id;

  /// The host's own name of it.
  final String label;

  /// A setting: what it is now.
  final ToolChangeValue? from;

  /// A setting: what it would be.
  final ToolChangeValue? to;

  /// An action: what it would use, line by line.
  final List<ToolChangeLine>? lines;

  /// An address the action would reach, in full, as a browser writes it (a host in other scripts
  /// than Latin as punycode).
  final String? url;

  /// The host's warning, e.g. that the change costs money.
  final String? note;

  Map<String, Object?> toJson() => compact({
    'kind': kind,
    'id': id,
    'label': label,
    'from': from?.toJson(),
    'to': to?.toJson(),
    'lines': lines == null
        ? null
        : [
            for (final l in lines!) {'label': l.label, 'value': l.value},
          ],
    'url': url,
    'note': note,
  });
}

/// What a tool asked every time would do for one call.
sealed class ConsentPrepared {
  const ConsentPrepared();
}

/// Nothing to ask (no such setting, already so, not allowed): the call's result as it is.
class ConsentAnswer extends ConsentPrepared {
  const ConsentAnswer(this.answer);
  final Object? answer;
}

/// What changes, known before it is made: what a task's undo journal is told. Without [undo] it
/// cannot be undone.
class ConsentBack {
  const ConsentBack({required this.kind, required this.name, required this.size, this.undo});

  /// `'setting'` or `'action'`.
  final String kind;
  final String name;

  /// Characters held to undo it.
  final int size;
  final Future<UndoOutcome> Function()? undo;
}

/// A change to put to the person.
class ConsentAsk extends ConsentPrepared {
  const ConsentAsk({
    required this.change,
    required this.key,
    required this.apply,
    required this.back,
  });
  final ToolChangeView change;

  /// The identity of this change: a refusal of it is remembered for the run.
  final String key;

  /// Once a person allowed it. Calls `doing` right before it asks the app to change anything.
  /// Answers with the call's result: `changed: true` when the change was made.
  final FutureOr<Object?> Function(void Function() doing) apply;

  final ConsentBack back;
}

/// How a tool that is asked every time runs (`createHostSettings` builds them). The agent's gate
/// is the only way to run one: its own `execute` does nothing.
class ConsentEveryTime {
  const ConsentEveryTime(this.prepare);

  /// Before anyone is asked: check the call against the host's data. [records]: the run is a task
  /// that keeps what it takes to undo the change.
  final FutureOr<ConsentPrepared> Function(Object? input, bool records) prepare;
}

/// Mark a tool as the main run's alone: see [withoutMainRunTools]. Returns it.
T markMainRunOnly<T extends AgentTool>(T tool) => tool..mainRunOnly = true;

/// Mark a tool as asked every time (see [ConsentEveryTime]). Returns it.
T withConsentEveryTime<T extends AgentTool>(T tool, ConsentEveryTime consent) =>
    tool..consentEveryTime = consent;

ConsentEveryTime? consentEveryTimeOf(AgentTool? tool) => tool?.consentEveryTime;

/// The tools a helper, a subagent or a graph's node may get: all but the app's own
/// ([markMainRunOnly]) and those asked every time. Only the run the person talks to reads and
/// changes the app.
ToolSet withoutMainRunTools(ToolSet tools) => {
  for (final e in tools.entries)
    if (e.value.consentEveryTime == null && !e.value.mainRunOnly) e.key: e.value,
};

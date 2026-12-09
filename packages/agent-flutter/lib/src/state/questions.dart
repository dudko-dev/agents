// The model's questions (`ask_user`): what of a question's tool result a view may keep, and the
// answers a prompt builds. A port of @dudko.dev/agent-web-ui's `questions.ts` (its pure half).
//
// Nothing here keeps what the person typed: `withoutOwnWords` takes an answer in the person's own
// words out of the events before the state keeps them.

import 'json.dart';

/// The core's tool name (`ASK_USER_TOOL`).
const askUserToolName = 'ask_user';

/// The core's default for `askUser.timeoutMs`.
const questionTimeoutMs = 300000;

/// The beginnings of the `ask_user` results that hold no word of the person's: a choice (the
/// labels, the model's own text), a decline, no answer in time, not asked, the cap.
const _labelsOnly = [
  'The user chose: ',
  'The user chose not to answer.',
  'The user did not answer in time.',
  'The question could not be put to the user',
  'You have already asked the user ',
];

/// Whether an `ask_user` result may be kept by a view: it holds no word the person typed.
bool askUserOutputKept(Object? output, bool ok) =>
    !ok || (output is String && _labelsOnly.any(output.startsWith));

Json _withoutOutput(Json call) {
  if (call['name'] != askUserToolName ||
      askUserOutputKept(val(call, 'output'), call['ok'] == true)) {
    return call;
  }
  return without(call, const ['output']);
}

/// The event with the person's own words taken out (an `ask_user` result that is not known to
/// hold labels only loses its `output`, in `step.tool-result`, in `step.complete`'s calls, and in
/// a subagent's events at any depth). Anything else comes back as it was (the same object).
Json withoutOwnWords(Json event) {
  switch (event['type']) {
    case 'step.tool-result':
      final cleaned = _withoutOutput(event);
      return identical(cleaned, event) ? event : cleaned;
    case 'step.complete':
      final result = obj(event, 'result');
      if (result == null) return event;
      final calls = objs(result, 'toolCalls');
      final cleaned = [for (final c in calls) _withoutOutput(c)];
      var same = true;
      for (var i = 0; i < calls.length; i++) {
        if (!identical(cleaned[i], calls[i])) same = false;
      }
      return same
          ? event
          : spread(event, {
              'result': spread(result, {'toolCalls': cleaned}),
            });
    case 'subagent.event':
      final innerEvent = obj(event, 'event');
      if (innerEvent == null) return event;
      final inner = withoutOwnWords(innerEvent);
      return identical(inner, innerEvent) ? event : spread(event, {'event': inner});
    default:
      return event;
  }
}

/// The person's picks as the core's answer: the labels offered, in their order, each once - one
/// only unless the question allows several. Null when nothing offered is picked.
List<String>? questionChoiceOf(List<String> optionLabels, bool multiple, List<String> picked) {
  final chosen = [
    for (final l in optionLabels)
      if (picked.contains(l)) l,
  ];
  if (chosen.isEmpty) return null;
  return multiple ? chosen : chosen.sublist(0, 1);
}

/// The person's own words, when the question allows them and there is anything but spaces.
String? questionOtherOf(bool allowOther, String text) =>
    allowOther && text.trim().isNotEmpty ? text.trim() : null;

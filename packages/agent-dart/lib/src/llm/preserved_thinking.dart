// Anthropic's preserved thinking, kept valid inside one tool loop (`llm/preserved-thinking.ts`).
//
// A thinking block's `signature` binds it to the conversation that produced it: the system
// prompt, the tools and every message before it. Sent back after any of those changed, the block
// is refused - the whole request is a 400 ("Invalid `signature` in `thinking` block"). A tool
// loop edits its own history between rounds: stale tool results become stubs (context editing),
// the active tools grow (find_tools). Each such edit made every later round of the step fail.
//
// The API has two modes. In the MANUAL one (`thinking: { type: 'enabled', budget_tokens }`, the
// models before Claude 4.6 - this port's Anthropic provider sends it there for a level) the API
// also requires the turn a request continues to START with its thinking block, so a block can
// never be dropped - and the history before it must never change. The TypeScript cores' rule for
// that mode is the one ported: a loop that holds signed thinking makes no edits at all - no
// stubs, the tools as they were when the first signed block was made - until the step ends.
// Their second rule, dropping the signed blocks an edit invalidated
// (`createSignedThinkingGuard`), is for ADAPTIVE thinking: what the provider sends for a level on
// Claude 4.6 and later, what Claude 5 does when nothing is sent, or what a host asks for
// (`anthropic.thinking.type: 'adaptive'`). A model says which mode a call is in
// ([ThinkingModeModel]); for one that does not, the provider options decide, and signed thinking
// in the history keeps the loop append-only. Reasoning of other providers is not signed against
// the prefix and is never held back: Gemini's thought signatures ride on the tool calls.

import 'dart:convert';
import 'dart:typed_data';

import 'model.dart';

/// A model that says which thinking mode a call of it is in (this port's Anthropic provider):
/// `'adaptive'` (a signed block may be dropped: the guard), `'enabled'` (manual: append-only) or
/// null (no thinking, or not known).
abstract interface class ThinkingModeModel {
  String? thinkingModeFor({String? reasoning, Map<String, Map<String, Object?>>? providerOptions});
}

/// A reasoning part that carries a signature the provider checks against the conversation.
bool isSignedReasoningPart(ContentPart part) => part is ReasoningPart && part.signature != null;

/// Does this history hold signed thinking? From then on a tool loop is append-only.
bool hasSignedReasoning(List<ModelMessage> messages) =>
    messages.any((m) => m.role == 'assistant' && m.content.any(isSignedReasoningPart));

/// Whether a stage call asks for Anthropic's MANUAL thinking (`isManualThinking`): the host's
/// provider options `anthropic.thinking.type == 'enabled'` (or Bedrock's `reasoningConfig`).
/// This port's own Anthropic provider asks for nothing else.
bool isManualThinking(Map<String, Map<String, Object?>>? providerOptions) {
  final thinking = providerOptions?['anthropic']?['thinking'];
  final bedrock = providerOptions?['bedrock']?['reasoningConfig'];
  return (thinking is Map && thinking['type'] == 'enabled') ||
      (bedrock is Map && bedrock['type'] == 'enabled');
}

/// Whether a stage call asks for ADAPTIVE thinking (`anthropic.thinking.type == 'adaptive'`), in
/// which a signed block may be dropped - and must be, after an edit before it.
bool isAdaptiveThinking(Map<String, Map<String, Object?>>? providerOptions) {
  final thinking = providerOptions?['anthropic']?['thinking'];
  return thinking is Map && thinking['type'] == 'adaptive';
}

/// What a guard dropped (`DroppedThinking`): how many messages lost their signed blocks, and the
/// index of the first message that changed (-1: the tools changed).
class DroppedThinking {
  const DroppedThinking({required this.messages, required this.at});
  final int messages;
  final int at;
}

const _unreadable = '\u0000unreadable';

// A message as it is compared: everything but the signatures (the AI SDK keeps them in
// `providerOptions`, which its guard leaves out); bytes by their length.
String _shapeOf(ModelMessage m) {
  String part(ContentPart p) => switch (p) {
    TextPart(:final text) => 'text:${jsonEncode(text)}',
    FilePart(:final data, :final url, :final mediaType, :final name) =>
      'file:$mediaType:${jsonEncode(name)}:${data != null ? 'bytes:${data.length}' : '$url'}',
    ReasoningPart(:final text) => 'reasoning:${jsonEncode(text)}',
    ToolCallPart(:final toolCallId, :final toolName, :final input) =>
      'call:$toolCallId:$toolName:${jsonEncode(input)}',
    ToolResultPart(:final toolCallId, :final toolName, :final output) =>
      'result:$toolCallId:$toolName:${output.type}:${jsonEncode(_bytesAsLength(output.value))}',
  };
  try {
    return '${m.role}|${m.content.map(part).join('|')}';
  } catch (_) {
    return _unreadable;
  }
}

Object? _bytesAsLength(Object? value) {
  if (value is Uint8List) return 'bytes:${value.length}';
  if (value is List) return [for (final v in value) _bytesAsLength(v)];
  if (value is Map) return {for (final e in value.entries) '${e.key}': _bytesAsLength(e.value)};
  return value;
}

bool _hasSigned(ModelMessage m) => m.role == 'assistant' && m.content.any(isSignedReasoningPart);

ModelMessage _withoutSigned(ModelMessage m) => _hasSigned(m)
    ? ModelMessage(m.role, [
        for (final p in m.content)
          if (!isSignedReasoningPart(p)) p,
      ], providerOptions: m.providerOptions)
    : m;

/// The guard of a loop that edits its own history (`createSignedThinkingGuard`), for adaptive
/// thinking: called before every request with the messages and the tools offered, it compares
/// them with what was sent last; from the first message that changed (or every message, when the
/// tools changed), the signed thinking blocks of the later assistant messages are dropped - and
/// stay dropped - so the provider never sees a signature that no longer matches its prefix.
List<ModelMessage> Function(List<ModelMessage> messages, [List<String>? tools])
createSignedThinkingGuard([void Function(DroppedThinking info)? onDropped]) {
  final dropped = <int>{};
  var sent = <String>[];
  String? toolsSent;
  return (messages, [tools]) {
    List<ModelMessage> apply(List<ModelMessage> list) => dropped.isEmpty
        ? list
        : [
            for (var i = 0; i < list.length; i++)
              dropped.contains(i) ? _withoutSigned(list[i]) : list[i],
          ];
    var out = apply(messages);
    final shapes = out.map(_shapeOf).toList();
    final toolsNow = tools == null ? null : ([...tools]..sort()).join('\n');
    int? at;
    if (toolsSent != null && toolsNow != null && toolsNow != toolsSent) {
      at = -1;
    } else {
      final upTo = sent.length < shapes.length ? sent.length : shapes.length;
      for (var i = 0; i < upTo; i++) {
        if (shapes[i] != sent[i] || shapes[i] == _unreadable) {
          at = i;
          break;
        }
      }
    }
    if (at != null) {
      var count = 0;
      for (var i = at + 1; i < out.length; i++) {
        if (!dropped.contains(i) && _hasSigned(out[i])) {
          dropped.add(i);
          count += 1;
        }
      }
      if (count > 0) {
        out = apply(messages);
        onDropped?.call(DroppedThinking(messages: count, at: at));
      }
    }
    sent = out.map(_shapeOf).toList();
    if (toolsNow != null) toolsSent = toolsNow;
    return out;
  };
}

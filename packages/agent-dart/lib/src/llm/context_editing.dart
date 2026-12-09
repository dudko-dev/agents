// Context editing inside one tool loop (`llm/context-editing.ts`): once the loop's conversation
// grows past `triggerTokens`, the OLDEST tool results are replaced with a one-line stub (the calls
// stay, so the model knows what it did and can call again), keeping the `keep` most recent - and
// every result of the last round, which the model has not read yet - verbatim. Sticky: a result
// cleared once stays cleared. A call made again for a cleared result raises the trigger by its
// own size, up to three times it.

import 'dart:convert';

import '../json.dart';
import '../memory/compress.dart';
import 'model.dart';

class ToolResultClearing {
  const ToolResultClearing({required this.triggerTokens, this.keep});
  final int triggerTokens;

  /// Most recent tool results kept verbatim (default 3).
  final int? keep;
}

class ClearedInfo {
  const ClearedInfo({required this.cleared, required this.beforeTokens, required this.afterTokens});
  final int cleared;
  final int beforeTokens;
  final int afterTokens;
}

String _stub(String name) =>
    '[$name result cleared to save context — call the tool again if you still need it]';

/// What one picture or file in the conversation counts.
const mediaPartTokens = 1600;

Object? _partJson(ContentPart p) => switch (p) {
  TextPart(:final text) => {'type': 'text', 'text': text},
  FilePart(:final mediaType) => {'type': 'file', 'mediaType': mediaType},
  ReasoningPart(:final text) => {'type': 'reasoning', 'text': text},
  ToolCallPart(:final toolCallId, :final toolName, :final input) => {
    'type': 'tool-call',
    'toolCallId': toolCallId,
    'toolName': toolName,
    'input': toJsonValue(input),
  },
  ToolResultPart(:final toolCallId, :final toolName, :final output) => {
    'type': 'tool-result',
    'toolCallId': toolCallId,
    'toolName': toolName,
    'output': {'type': output.type, 'value': toJsonValue(output.value)},
  },
};

/// The estimated tokens of a conversation (a picture counts [mediaPartTokens], never its bytes).
int estimateMessages(List<ModelMessage> messages) {
  try {
    final media = messages.fold(0, (n, m) => n + m.content.whereType<FilePart>().length);
    final json = [
      for (final m in messages)
        {
          'role': m.role,
          'content': [for (final p in m.content) _partJson(p)],
        },
    ];
    return estimateTokens(jsonEncode(json)) + media * mediaPartTokens;
  } catch (_) {
    return 0;
  }
}

String _callSignature(String name, Object? input) {
  try {
    return '$name:${jsonEncode(toJsonValue(input))}';
  } catch (_) {
    return '$name:?';
  }
}

List<String> _positionsOf(List<ModelMessage> messages) => [
  for (var i = 0; i < messages.length; i += 1)
    if (messages[i].role == 'tool')
      for (var j = 0; j < messages[i].content.length; j += 1)
        if (messages[i].content[j] is ToolResultPart) '$i:$j',
];

Map<String, String> _signaturesOf(List<ModelMessage> messages) {
  final out = <String, String>{};
  final calls = <String, String>{};
  for (var i = 0; i < messages.length; i += 1) {
    final m = messages[i];
    if (m.role == 'assistant') {
      for (final p in m.content.whereType<ToolCallPart>()) {
        calls[p.toolCallId] = _callSignature(p.toolName, p.input);
      }
    } else if (m.role == 'tool') {
      for (var j = 0; j < m.content.length; j += 1) {
        final p = m.content[j];
        if (p is ToolResultPart) {
          final sig = calls[p.toolCallId];
          if (sig != null) out['$i:$j'] = sig;
        }
      }
    }
  }
  return out;
}

List<String> _lastCallsOf(List<ModelMessage> messages) {
  for (var i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role != 'assistant') continue;
    return [
      for (final p in messages[i].content.whereType<ToolCallPart>())
        _callSignature(p.toolName, p.input),
    ];
  }
  return const [];
}

Set<String> _unreadOf(List<ModelMessage> messages) {
  for (var i = messages.length - 1; i >= 0; i -= 1) {
    final m = messages[i];
    if (m.role == 'tool') {
      return {
        for (var j = 0; j < m.content.length; j += 1)
          if (m.content[j] is ToolResultPart) '$i:$j',
      };
    }
    if (m.role == 'assistant') return {};
  }
  return {};
}

/// A stateful clearer for one loop: call it with each round's messages; it returns the
/// (possibly) edited copy and reports what it newly cleared.
List<ModelMessage> Function(List<ModelMessage>) createToolResultClearer(
  ToolResultClearing opts, [
  void Function(ClearedInfo info)? onCleared,
]) {
  final keep = (opts.keep ?? 3) < 0 ? 0 : (opts.keep ?? 3);
  final cleared = <String>{};
  final clearedCalls = <String>{};
  var trigger = opts.triggerTokens;
  final counted = <int>{};

  List<ModelMessage> apply(List<ModelMessage> messages) => cleared.isEmpty
      ? messages
      : [
          for (var i = 0; i < messages.length; i += 1)
            messages[i].role == 'tool'
                ? ModelMessage('tool', [
                    for (var j = 0; j < messages[i].content.length; j += 1)
                      () {
                        final p = messages[i].content[j];
                        return p is ToolResultPart && cleared.contains('$i:$j')
                            ? ToolResultPart(
                                toolCallId: p.toolCallId,
                                toolName: p.toolName,
                                output: ToolResultOutput('text', _stub(p.toolName)),
                              )
                            : p;
                      }(),
                  ])
                : messages[i],
        ];

  void backOff(List<ModelMessage> messages) {
    var last = -1;
    for (var i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role == 'assistant') {
        last = i;
        break;
      }
    }
    if (last < 0 || counted.contains(last)) return;
    counted.add(last);
    if (_lastCallsOf(messages).any(clearedCalls.contains)) {
      final raised = trigger + opts.triggerTokens;
      final cap = opts.triggerTokens * 3;
      trigger = raised < cap ? raised : cap;
    }
  }

  return (messages) {
    var edited = apply(messages);
    backOff(messages);
    final before = estimateMessages(edited);
    if (before <= trigger) return edited;
    final unread = _unreadOf(messages);
    final signatures = _signaturesOf(messages);
    final positions = _positionsOf(messages).where((p) => !unread.contains(p)).toList();
    final keepRead = keep - unread.length < 0 ? 0 : keep - unread.length;
    var added = 0;
    final upTo = positions.length - keepRead < 0 ? 0 : positions.length - keepRead;
    for (final pos in positions.take(upTo)) {
      if (cleared.add(pos)) {
        final sig = signatures[pos];
        if (sig != null) clearedCalls.add(sig);
        added += 1;
      }
    }
    if (added == 0) return edited;
    edited = apply(messages);
    onCleared?.call(
      ClearedInfo(cleared: added, beforeTokens: before, afterTokens: estimateMessages(edited)),
    );
    return edited;
  };
}

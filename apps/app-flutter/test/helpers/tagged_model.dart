// A model in the process, for tests of several chats answered at once: a chat is told apart by the
// `[tag]` in what is asked of it. It uses a tool first - `[w…]` takes a note with `write_note`,
// which asks for consent; `[s…]` reads `https://example.com/<tag>` with `web_fetch`; any other
// takes a note with `read_note`, which asks nothing - and its answer is then written by hand
// ([push], [end], [fail]).

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';

final _tag = RegExp(r'\[(\w+)\]');

class TaggedModel extends LanguageModel {
  @override
  String get provider => 'test';

  @override
  String get modelId => 'tagged';

  final _answers = <String, StreamController<StreamPart>>{};
  int _calls = 0;

  /// The tags whose answer was asked for, in order; a gated one's tool call among them.
  final asked = <String>[];

  /// A tag's tool call waits for this.
  final gates = <String, Completer<void>>{};

  /// The thinking level each call was asked at, in order (null: none).
  final levels = <String?>[];

  bool writing(String tag) => _answers.containsKey(tag);

  /// The chat of what is asked: the last `[tag]` in it.
  String tagOf(String asked) => _tag.allMatches(asked).lastOrNull?.group(1) ?? '?';

  void push(String tag, String text) => _answers[tag]!.add(TextDeltaPart(text));

  /// The answer under way breaks off: the provider refuses it.
  void fail(String tag) {
    final call = _answers.remove(tag)!;
    call.addError(ApiCallError(message: 'the provider is gone', statusCode: 401));
    unawaited(call.close());
  }

  void end(String tag) {
    final answer = _answers.remove(tag)!;
    answer.add(
      const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1)),
    );
    unawaited(answer.close());
  }

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) {
    final last = options.messages.lastIndexWhere((m) => m.role == 'user');
    final user = last < 0 ? '' : options.messages[last].text;
    final tag = tagOf(user);
    levels.add(options.reasoning);
    final noted = options.messages
        .skip(last + 1)
        .any((m) => m.content.any((p) => p is ToolResultPart));
    final synthesizer = (options.system ?? '').contains('You are the SYNTHESIZER');
    // `[f…]`: the step's call is under way until the test breaks it off ([fail]).
    if (synthesizer || tag.startsWith('f')) {
      asked.add(tag);
      return _stream(tag, options.abortSignal);
    }
    if (!noted && tag != '?') {
      final site = tag.startsWith('s');
      final parts = <StreamPart>[
        ToolCallStreamPart(
          toolCallId: 'call-${++_calls}',
          toolName: site
              ? 'web_fetch'
              : tag.startsWith('w')
              ? 'write_note'
              : 'read_note',
          inputText: jsonEncode(site ? {'url': 'https://example.com/$tag'} : {'text': tag}),
        ),
        const FinishPart(finishReason: 'tool-calls', usage: Usage(inputTokens: 1, outputTokens: 1)),
      ];
      final gate = gates[tag];
      if (gate == null) return Stream.fromIterable(parts);
      asked.add(tag);
      return Stream.fromFuture(gate.future).asyncExpand((_) => Stream.fromIterable(parts));
    }
    return Stream.fromIterable(const [
      TextDeltaPart('Noted.'),
      FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1)),
    ]);
  }

  Stream<StreamPart> _stream(String tag, AbortSignal? signal) {
    late final StreamController<StreamPart> out;
    out = StreamController<StreamPart>(
      onListen: () => _answers[tag] = out,
      onCancel: () {
        if (_answers[tag] == out) _answers.remove(tag);
      },
    );
    signal?.addListener(() {
      if (_answers[tag] != out) return;
      _answers.remove(tag);
      out.addError(AbortError());
      unawaited(out.close());
    });
    return out.stream;
  }
}

/// What the notes tools were called with, in order.
class Notes {
  final read = <String>[];
  final written = <String>[];

  /// A written note waits for this, when set.
  Completer<void>? hold;

  AgentTool _tool(List<String> into, {required bool readOnly}) => defineTool(
    description: 'A note.',
    readOnly: readOnly,
    inputSchema: const {
      'type': 'object',
      'properties': {
        'text': {'type': 'string'},
      },
    },
    execute: (input, _) async {
      into.add('${(input as Map)['text']}');
      if (!readOnly) await hold?.future;
      return 'done';
    },
  );

  Map<String, AgentTool> get tools => {
    'read_note': _tool(read, readOnly: true),
    'write_note': _tool(written, readOnly: false),
  };
}

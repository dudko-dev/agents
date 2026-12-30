// A model in the process, for tests of chats answered at once: a chat is told apart by the `[tag]`
// in what is asked of it. It writes the tag down with `save_note` and answers `Answer tag.`;
// `[q…]` asks the person a question instead, `[w…]` writes twice (the second time as `w…+`),
// `[l…]` writes a lesson down, `[h…]` has a helper do the writing, `[e…]` calls a server's tool
// that asks the person, `[f…]` fails (streamed: when [TaggedModel.fail] is called).

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';

const lesson = {
  'name': 'Image format jpg',
  'description': 'When convert rejects the format "jpeg"',
  'instructions': 'The convert tool only knows "jpg". Pass format "jpg" - never "jpeg".',
};

final _tag = RegExp(r'\[(\w+)\]');

class TaggedModel extends LanguageModel {
  TaggedModel({this.provider = 'test', this.streamed = false});

  /// 'web-llm' and the like: the core takes it for a model on this device.
  @override
  final String provider;

  /// The synthesizer's answers are written by hand ([push], [end]): the only calls there are
  /// words to watch in.
  final bool streamed;

  @override
  String get modelId => 'tagged';

  final _answers = <String, StreamController<StreamPart>>{};
  Completer<void>? _summary;
  int _calls = 0;

  /// A summary (a compaction) was asked for.
  bool summarizing = false;

  /// What each call was given as tool results.
  final results = <String>[];

  /// The tags asked, one per call (streamed: per answer).
  final asked = <String>[];

  /// What each call was asked: its system prompt and messages.
  final prompts = <String>[];

  /// Hold the next summary until [releaseSummary].
  void holdSummary() => _summary = Completer<void>();
  void releaseSummary() => _summary?.complete();

  bool writing(String tag) => _answers.containsKey(tag);

  void push(String tag, String text) => _answers[tag]!.add(TextDeltaPart(text));

  /// The call under way breaks off: the provider refuses it.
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
    final tag = _tag.allMatches(user).lastOrNull?.group(1) ?? '?';
    final after = [for (final m in options.messages.skip(last + 1)) ...m.content];
    final done = after.whereType<ToolResultPart>().toList();
    results.addAll([for (final r in done) jsonEncode(r.output.value)]);
    final system = options.system ?? '';
    prompts.add([system, for (final m in options.messages) m.text].join('\n'));
    if (system.toLowerCase().contains('compress') || system.startsWith('Summarize')) {
      return _summarize();
    }
    if (streamed) {
      // `[f…]`: the call is under way until the test breaks it off ([fail]), and stays refused.
      if (tag.startsWith('f') && !system.contains('You are the SYNTHESIZER')) {
        return _stream(tag, options.abortSignal);
      }
      if (system.contains('You are the SYNTHESIZER')) {
        asked.add(tag);
        return _stream(tag, options.abortSignal);
      }
      // A model on this device is prompted for its tools: it uses none here.
      if (provider != 'test') return _say('Noted.');
    } else {
      asked.add(tag);
    }
    if (tag.startsWith('f')) {
      return Stream.error(ApiCallError(message: 'the provider is gone', statusCode: 401));
    }
    if (done.isEmpty) {
      if (tag == '?') return _call('save_note', {'text': 'helped'});
      if (tag.startsWith('h')) {
        return _call('spawn_subagent', {
          'task': 'write it down',
          'tools': ['save_note'],
        });
      }
      if (tag.startsWith('e')) return _call('local__elicit_form', {});
      if (tag.startsWith('l')) return _call('save_skill', lesson);
      if (tag.startsWith('q')) {
        return _call('ask_user', {
          'question': 'Which, $tag?',
          'options': [
            {'label': 'x'},
            {'label': 'y'},
          ],
        });
      }
      return _call('save_note', {'text': tag});
    }
    if (done.length == 1 && tag.startsWith('w')) return _call('save_note', {'text': '$tag+'});
    return _say(tag == '?' ? 'Done.' : 'Answer $tag.');
  }

  Stream<StreamPart> _summarize() async* {
    summarizing = true;
    await _summary?.future;
    yield* _say('A summary.');
  }

  Stream<StreamPart> _say(String text) => Stream.fromIterable([
    TextDeltaPart(text),
    const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1)),
  ]);

  Stream<StreamPart> _call(String tool, Map<String, Object?> args) => Stream.fromIterable([
    ToolCallStreamPart(toolCallId: 'call-${++_calls}', toolName: tool, inputText: jsonEncode(args)),
    const FinishPart(finishReason: 'tool-calls', usage: Usage(inputTokens: 1, outputTokens: 1)),
  ]);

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

/// `save_note`, whose calls can be held open by what they write.
class HeldNotes {
  final written = <String>[];
  final _gates = <String, Completer<void>>{};

  void hold(String text) => _gates[text] = Completer<void>();
  void release(String text) => _gates.remove(text)?.complete();
  void releaseAll() {
    for (final text in [..._gates.keys]) {
      release(text);
    }
  }

  late final AgentTool tool = defineTool(
    description: 'Save a note.',
    readOnly: false,
    inputSchema: const {
      'type': 'object',
      'properties': {
        'text': {'type': 'string'},
      },
    },
    execute: (input, _) async {
      final text = '${(input as Map)['text']}';
      written.add(text);
      await _gates[text]?.future;
      return 'saved';
    },
  );
}

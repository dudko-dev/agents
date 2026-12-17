// A REAL TOOL CALL through the core's prompted mode: llama.cpp (llamadart) running a GGUF model
// that is big enough to drive a tool, on this machine's CPU. `real_model_test.dart` proves the
// runtime on a 360M model that never calls the tool; this file proves the round trip the small
// model cannot - the model's JSON salvaged into a call, the arguments checked against the tool's
// schema, the tool run, its result put in front of the model again.
//
// Skipped unless a model is named, with the same variables as `real_model_test.dart`:
//
//   LLAMADART_TEST_MODEL_URL     an https address of a GGUF file (pinned to a revision)
//   LLAMADART_TEST_MODEL_SHA256  its SHA-256
//   LLAMADART_TEST_MODEL_DIR     where it is kept (the workflow caches this folder)
//   LLAMADART_TEST_MODEL         or: the path of a GGUF file that is already here
//   LLAMADART_TEST_REQUIRED=1    a missing model is a failure, not a skip (CI sets it)
//   LLAMADART_TEST_REPORT        a Markdown file the run's facts are written to
//   LLAMADART_TEST_TEMPERATURE   the agent's temperature (default 0: greedy, so a failure means
//                                something changed, not that the dice fell differently). Set it
//                                to measure how often a model drives the tool, not in a check.
//
// WHAT THIS MAY AND MAY NOT ASSERT. Mechanics only: the run finished, the tool ran at least once,
// what it was given parsed against its schema, and its result was in a prompt the model was sent
// afterwards. Never the wording of the answer, never the plan's shape, never WHICH order the
// model asked about: those are the model's judgement, and a suite that asserts judgement ends up
// disabled. They are reported next to the facts, and every raw model output is printed, so a
// failure can be read from the log.

// A candidate of 12B on a 4-core CPU takes most of an hour (the workflow gives it 60 minutes).
@Timeout(Duration(minutes: 55))
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter_llamadart/dudko_agent_flutter_llamadart.dart';
import 'package:test/test.dart';

final _env = Platform.environment;
final _report = <String>[];

void note(String line) {
  _report.add(line);
  // ignore: avoid_print
  print('[tool-call] $line');
}

String oneLine(String text, [int max = 240]) {
  final flat = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  return flat.length > max ? '${flat.substring(0, max)}…' : flat;
}

String seconds(int ms) => '${(ms / 1000).toStringAsFixed(1)} s';

/// One call the agent made to the model: what it was sent, what came back, how long it took.
class RecordedCall {
  RecordedCall(this.index, this.prompt);
  final int index;
  final String prompt;
  String output = '';
  String finishReason = '';
  int inputTokens = 0;
  int outputTokens = 0;
  int ms = 0;
}

/// The model under test with every call written down. It stays an on-device model to the core
/// (`selectToolMode` gives it the prompted path, its window bounds the run) and adds nothing to
/// what the engine is asked.
class RecordingModel extends LanguageModel implements OnDeviceModel {
  RecordingModel(this.inner);
  final OnDeviceLanguageModel inner;
  final calls = <RecordedCall>[];

  @override
  String get provider => inner.provider;
  @override
  String get modelId => inner.modelId;
  @override
  int? get contextWindowTokens => inner.contextWindowTokens;

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final prompt = [
      if (options.system != null) '[system]\n${options.system}',
      for (final m in options.messages) '[${m.role}]\n${m.text}',
    ].join('\n\n');
    final call = RecordedCall(calls.length + 1, prompt);
    calls.add(call);
    final watch = Stopwatch()..start();
    final text = StringBuffer();
    try {
      await for (final part in inner.doStream(options)) {
        if (part is TextDeltaPart) {
          text.write(part.text);
        } else if (part is FinishPart) {
          call.finishReason = part.finishReason;
          call.inputTokens = part.usage.inputTokens;
          call.outputTokens = part.usage.outputTokens;
        }
        yield part;
      }
    } finally {
      call.ms = watch.elapsedMilliseconds;
      call.output = text.toString();
      // The raw output, whole: what the prompted mode had to salvage.
      // ignore: avoid_print
      print(
        '[tool-call] model call ${call.index}: ${call.inputTokens} in + ${call.outputTokens} out '
        'tokens, ${seconds(call.ms)}, finish "${call.finishReason}"\n'
        '--- raw output ${call.index} ---\n${call.output}\n--- end ${call.index} ---',
      );
    }
  }
}

void main() {
  final url = _env['LLAMADART_TEST_MODEL_URL'] ?? '';
  final file = _env['LLAMADART_TEST_MODEL'] ?? '';
  final required = _env['LLAMADART_TEST_REQUIRED'] == '1';

  if (url.isEmpty && file.isEmpty) {
    test('a real tool call', () {
      if (required) fail('LLAMADART_TEST_REQUIRED is set and no model is named.');
    }, skip: required ? false : 'no model named (LLAMADART_TEST_MODEL_URL / LLAMADART_TEST_MODEL)');
    return;
  }

  late LlamadartRuntime runtime;
  late OnDeviceLanguageModel model;
  const modelId = 'tool-call-model';
  const window = 8192;
  final temperature = double.tryParse(_env['LLAMADART_TEST_TEMPERATURE'] ?? '') ?? 0;

  setUpAll(() async {
    final dir =
        _env['LLAMADART_TEST_MODEL_DIR'] ?? Directory.systemTemp.createTempSync('gguf-').path;
    runtime = LlamadartRuntime(
      models: {
        modelId: url.isEmpty
            ? LlamaModelSource.file(file)
            : LlamaModelSource.url(Uri.parse(url), sha256: _env['LLAMADART_TEST_MODEL_SHA256']),
      },
      download: url.isEmpty
          ? null
          : ModelDownloadPolicy(
              directory: dir,
              // Enough for the candidates the app's list is measured on (12B at 4 bits is 7.3 GB);
              // the SHA-256 pins the exact file in any case.
              maxBytes: 10 * 1024 * 1024 * 1024,
              // The hub and the CDN its `resolve` address redirects to.
              allowedHosts: const {'huggingface.co', '*.huggingface.co', '*.hf.co'},
            ),
      // The runner has no GPU: the CPU, said outright.
      settings: const LlamaRuntimeSettings(gpuLayers: 0),
    );
    note(
      'Machine: ${Platform.operatingSystem} ${Platform.version.split(' ').first}, '
      '${Platform.numberOfProcessors} processors',
    );
    note('Model: ${url.isEmpty ? file : url}');
    note('Temperature: $temperature');
  });

  tearDownAll(() async {
    final path = _env['LLAMADART_TEST_REPORT'];
    if (path != null && path.isNotEmpty) {
      File(path).writeAsStringSync('${_report.map((l) => '- $l').join('\n')}\n');
    }
  });

  test('the model is fetched under the policy (or found), loaded, and timed', () async {
    final watch = Stopwatch()..start();
    var downloadTicks = 0;
    var downloadMs = 0;
    model = await createOnDeviceModel(
      runtime,
      modelId,
      contextWindowTokens: window,
      onProgress: (r) {
        if (r.text.startsWith('Downloading')) {
          downloadTicks += 1;
          downloadMs = watch.elapsedMilliseconds;
        }
      },
    );
    final total = watch.elapsedMilliseconds;
    expect(model.loaded, isTrue);
    expect(model.contextWindowTokens, window);
    expect(selectToolMode(model), 'prompted');
    final fetched = downloadTicks > 1;
    note(
      'Load: ${seconds(total)} in all - '
      '${fetched ? 'download and checksum ${seconds(downloadMs)}, then the engine ${seconds(total - downloadMs)}' : 'the file was already in the cache (checksum and engine)'}, '
      'window ${model.contextWindowTokens} tokens, RSS ${(ProcessInfo.currentRss / (1024 * 1024)).round()} MB',
    );

    // The speed of this model on this machine, from the engine's own counts.
    final gen = Stopwatch()..start();
    int? firstMs;
    FinishPart? finish;
    await for (final part in model.doStream(
      ModelCallOptions(
        messages: [ModelMessage.user('Write three sentences about the sea.')],
        maxOutputTokens: 48,
        temperature: 0,
      ),
    )) {
      if (part is TextDeltaPart) firstMs ??= gen.elapsedMilliseconds;
      if (part is FinishPart) finish = part;
    }
    expect(finish, isNotNull);
    expect(finish!.usage.outputTokens, inInclusiveRange(1, 48));
    final after = gen.elapsedMilliseconds - (firstMs ?? 0);
    final rate = after > 0 ? (finish.usage.outputTokens - 1) / (after / 1000) : 0;
    note(
      'Speed: ${finish.usage.inputTokens} prompt + ${finish.usage.outputTokens} output tokens in '
      '${seconds(gen.elapsedMilliseconds)} (first piece after $firstMs ms, then '
      '${rate.toStringAsFixed(1)} tokens/s)',
    );
  });

  test('the agent drives a tool in prompted mode, and the result reaches the model', () async {
    // What only the tool knows, new in every run: it cannot be in the weights or in the prompt.
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    final random = Random.secure();
    final code = 'TRK-${[for (var i = 0; i < 8; i += 1) alphabet[random.nextInt(32)]].join()}';
    const schema = <String, Object?>{
      'type': 'object',
      'properties': {
        'order_id': {'type': 'string', 'description': 'The order id, e.g. "B-7"'},
      },
      'required': ['order_id'],
    };

    final recording = RecordingModel(model);
    final executed = <Object?>[];
    final callsAtFirstExecute = <int>[];
    final events = <String, int>{};
    final toolCalls = <String>[];
    final toolResults = <bool>[];
    final logs = <String>[];

    final agent = await createAgent(
      AgentConfig(
        model: recording,
        // A short leash: a run that wanders ends in a failed assertion, not in a burned hour.
        maxIterations: 3,
        maxStepsPerTask: 4,
        maxPlanSteps: 3,
        temperature: temperature,
        // A CPU runner writes a few tokens a second: one call may take minutes (a 12B model's
        // planner call, its prompt read and its answer written, several).
        chatTimeoutMs: 600000,
        logLevel: 'info',
        logger: (level, message) {
          logs.add('$level $message');
          // ignore: avoid_print
          print('[tool-call] log $level: ${oneLine(message, 400)}');
        },
        tools: {
          'lookup_order': defineTool(
            description: 'Look up an order by its id: its status and its tracking code.',
            readOnly: true,
            inputSchema: schema,
            execute: (input, options) async {
              if (executed.isEmpty) callsAtFirstExecute.add(recording.calls.length);
              executed.add(input);
              return {'status': 'shipped', 'tracking_code': code};
            },
          ),
        },
      ),
    );
    expect(selectToolMode(recording, 'auto'), 'prompted');

    final watch = Stopwatch()..start();
    // A QUESTION that cannot be answered without the tool (the Node core's live-model test
    // measured both: an order - "call the tool" - loses to the planner's answer-directly branch
    // on small models, and a question the weights can answer never reaches the tool).
    final result = await agent.run(
      'What is the tracking code of order A-1042? Report it exactly.',
      RunOptions(
        onEvent: (event) {
          events[event.type] = (events[event.type] ?? 0) + 1;
          if (event is StepToolCallEvent) {
            toolCalls.add('${event.name} ${jsonEncode(event.input)}');
          } else if (event is StepToolResultEvent) {
            if (event.name == 'lookup_order') toolResults.add(event.ok);
          }
        },
      ),
    );
    final ms = watch.elapsedMilliseconds;

    final inTokens = recording.calls.fold<int>(0, (sum, c) => sum + c.inputTokens);
    final outTokens = recording.calls.fold<int>(0, (sum, c) => sum + c.outputTokens);
    final sawResult = callsAtFirstExecute.isEmpty
        ? const <RecordedCall>[]
        : [
            for (final c in recording.calls.skip(callsAtFirstExecute.first))
              if (c.prompt.contains(code)) c,
          ];
    final ids = [
      for (final input in executed)
        if (input is Map) input['order_id'],
    ];
    // The facts first, so a failed run says what happened before it says what was expected.
    note(
      'Agent loop: ${result.stopped ? 'STOPPED' : 'finished'} in ${seconds(ms)} - '
      '${result.plan.steps.length} plan steps, ${result.steps} executed, ${recording.calls.length} '
      'model calls, $inTokens input + $outTokens output tokens '
      '(${(outTokens / (ms / 1000)).toStringAsFixed(1)} output tokens/s over the whole run); '
      'events ${jsonEncode(events)}',
    );
    note(
      'The tool: ${executed.isEmpty ? 'NOT driven by the model' : 'run ${executed.length} time(s)'}'
      '${toolCalls.isEmpty ? '' : ' - ${toolCalls.join('; ')}'}; '
      'results ok: $toolResults; its result was in ${sawResult.length} later prompt(s)',
    );
    note(
      'Reported, not asserted: the order asked about ${ids.contains('A-1042') ? 'was' : 'was NOT'} '
      'A-1042 ($ids); the final answer ${result.finalText.contains(code) ? 'carries' : 'does NOT carry'} '
      'the tracking code: "${oneLine(result.finalText)}"',
    );

    // 1. The run went from its start to its end over the real model.
    expect(events['run.start'], 1);
    expect(events['final'], 1);
    expect(events['error'], isNull);
    expect(result.stopped, isFalse);
    expect(result.steps, greaterThan(0));

    // 2. The tool was driven: the model's text became a call, and the call was run.
    expect(
      executed,
      isNotEmpty,
      reason:
          'the model did not drive lookup_order (tool-call events: $toolCalls; the raw model '
          'outputs are in the log above)',
    );
    expect(toolResults, contains(true), reason: 'a call of the tool came back ok');

    // 3. Its arguments parsed against the schema: the core checks them before `execute` (a call
    //    that fails the schema never reaches it), and they are checked here again, by the same
    //    validator and by hand.
    for (final input in executed) {
      expect(validateJsonSchema(schema, input), isNull, reason: 'the arguments fit the schema');
      expect(input, isA<Map<String, Object?>>());
      expect((input! as Map)['order_id'], isA<String>());
    }

    // 4. The result reached the model: a call made AFTER the tool ran was sent a prompt with the
    //    code in it - a value that exists nowhere but in the tool's result.
    expect(
      sawResult,
      isNotEmpty,
      reason: 'no model call after the tool ran had the tool\'s result in its prompt',
    );
    for (final c in recording.calls.take(callsAtFirstExecute.first)) {
      expect(c.prompt.contains(code), isFalse, reason: 'the code was nowhere before the tool ran');
    }

    await unloadOnDeviceModel(model);
    expect(model.loaded, isFalse);
  });
}

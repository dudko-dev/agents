// A model that lives ON THE DEVICE: the Dart counterpart of the browser core's
// `providers/webllm.ts`. There the runtime is WebLLM (WebGPU) behind `@browser-ai/web-llm`; a
// Dart or Flutter app has many runtimes to choose from (llama.cpp, LiteRT-LM / MediaPipe, MLC,
// the browser's built-in model on Flutter web), every one of them native code this package must
// not depend on. So the seam is an interface - [OnDeviceRuntime] loads a model and gives an
// [OnDeviceSession] that writes text - and [OnDeviceLanguageModel] is the agent's
// [LanguageModel] over it: the load with its progress, one generation at a time, the call's
// abort signal, the window, the unload. The host's adapter of a runtime is a few dozen lines.
//
// As with WebLLM: nothing is downloaded until the model is loaded ([createOnDeviceModel] loads
// at once unless `preload: false`; a model built by hand loads on its first call), tools go
// through the prompted mode (`selectToolMode`), and the model's own window - a few thousand
// tokens - bounds the run's (`contextWindowOf`).

import 'dart:async';

import '../abort.dart';
import '../json.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import '../memory/compress.dart';

/// Download / initialisation progress of a model.
class OnDeviceLoadProgress {
  const OnDeviceLoadProgress(this.progress, [this.text = '']);

  /// 0..1.
  final double progress;

  /// Human-readable status from the runtime.
  final String text;
}

typedef OnDeviceProgressCallback = void Function(OnDeviceLoadProgress report);

/// What a load is given.
class OnDeviceLoadOptions {
  const OnDeviceLoadOptions({this.onProgress, this.contextWindowTokens, this.abortSignal});

  /// Report progress (weights downloaded, the engine starting).
  final OnDeviceProgressCallback? onProgress;

  /// The window to load the model with, when the host asked for one (a larger window costs
  /// memory, not a new download).
  final int? contextWindowTokens;

  /// Aborted when the load is dropped (the model unloaded while it loads): stop the download.
  final AbortSignal? abortSignal;
}

/// One turn of the conversation as a runtime is given it. The runtime applies the model's own
/// chat template.
class OnDeviceMessage {
  const OnDeviceMessage(this.role, this.text, {this.files = const []});

  /// 'system' | 'user' | 'assistant'
  final String role;
  final String text;

  /// Pictures (and other files) of the turn, for a runtime whose model reads them.
  final List<FilePart> files;
}

/// One generation.
class OnDeviceRequest {
  const OnDeviceRequest({
    required this.messages,
    this.maxOutputTokens,
    this.temperature,
    this.jsonSchema,
    this.abortSignal,
  });
  final List<OnDeviceMessage> messages;
  final int? maxOutputTokens;
  final double? temperature;

  /// The answer must be a JSON object of this schema: a hint a runtime with constrained
  /// decoding (a grammar) may enforce. The agent checks the answer either way.
  final Map<String, Object?>? jsonSchema;

  /// Aborted when the call is (a stop of the run, a step's time limit). The model also cancels
  /// its subscription to the stream: a runtime may watch either.
  final AbortSignal? abortSignal;
}

/// A piece of the answer. The last one may say why the model stopped and what it counted.
class OnDeviceChunk {
  const OnDeviceChunk({
    this.text = '',
    this.reasoning = '',
    this.finishReason,
    this.inputTokens,
    this.outputTokens,
  });

  /// A text piece.
  const OnDeviceChunk.text(this.text)
    : reasoning = '',
      finishReason = null,
      inputTokens = null,
      outputTokens = null;
  final String text;

  /// The model's thinking, for a runtime that separates it.
  final String reasoning;

  /// 'stop' | 'length' (the output cap or the window cut it), when the runtime says.
  final String? finishReason;

  /// The runtime's own token counts, when it has them (else the model estimates).
  final int? inputTokens;
  final int? outputTokens;
}

/// A loaded model.
abstract class OnDeviceSession {
  /// The window the model was loaded with, in tokens, when the runtime says.
  int? get contextWindowTokens => null;

  /// Write an answer, piece by piece. Cancelling the subscription (or the request's
  /// `abortSignal`) must stop the generation.
  Stream<OnDeviceChunk> generate(OnDeviceRequest request);

  /// Free the model's memory.
  Future<void> unload();
}

/// One kind of on-device runtime: what a host implements over llama.cpp, LiteRT-LM, MLC, the
/// browser's built-in model, or its own.
abstract class OnDeviceRuntime {
  /// The runtime's name: the model's `provider` is `on-device.<name>`.
  String get name;

  /// Whether this device can run it at all.
  bool get supported => true;

  /// The error a load reports when [supported] is false.
  String get unsupportedMessage => 'This device cannot run this model.';

  /// Download the weights (when they are not here) and start the model.
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options);
}

/// A load that was dropped: the model was unloaded while it loaded.
class OnDeviceUnloadedError extends NamedError {
  @override
  String get name => 'OnDeviceUnloadedError';
  @override
  String get message => 'The model was unloaded.';
}

/// The agent's [LanguageModel] over an [OnDeviceRuntime].
class OnDeviceLanguageModel extends LanguageModel implements OnDeviceModel {
  OnDeviceLanguageModel(this.runtime, this.modelId, {this.onProgress, int? contextWindowTokens})
    : _requestedWindow = contextWindowTokens;

  final OnDeviceRuntime runtime;
  @override
  final String modelId;

  /// Progress of every load of this model.
  final OnDeviceProgressCallback? onProgress;
  final int? _requestedWindow;

  OnDeviceSession? _session;
  Future<void>? _loading;
  AbortController? _loadAbort;
  // Bumped by unload(): a load that finishes after it is stale and frees what it built.
  int _epoch = 0;
  // One generation at a time: a runtime holds one context.
  Future<void> _tail = Future.value();

  @override
  String get provider => 'on-device.${runtime.name}';

  /// Whether the model is in memory.
  bool get loaded => _session != null;

  /// The loaded model's window; before the load, the one it was asked for.
  @override
  int? get contextWindowTokens {
    final own = _session?.contextWindowTokens;
    return own != null && own > 0 ? own : _requestedWindow;
  }

  /// Download the weights and start the model now. A second call while it loads shares the
  /// load; after a failure the next call tries again. [onProgress] is told of this load too.
  Future<void> load({OnDeviceProgressCallback? onProgress}) {
    if (_session != null) return Future.value();
    final inflight = _loading;
    if (inflight != null) return inflight;
    if (!runtime.supported) return Future.error(UnsupportedError(runtime.unsupportedMessage));
    final epoch = _epoch;
    final abort = _loadAbort = AbortController();
    void report(OnDeviceLoadProgress r) {
      if (epoch != _epoch) return;
      this.onProgress?.call(r);
      onProgress?.call(r);
    }

    final future = () async {
      try {
        final session = await runtime.load(
          modelId,
          OnDeviceLoadOptions(
            onProgress: report,
            contextWindowTokens: _requestedWindow,
            abortSignal: abort.signal,
          ),
        );
        if (epoch != _epoch) {
          // Unloaded meanwhile: its memory is not leaked.
          await _free(session);
          throw OnDeviceUnloadedError();
        }
        _session = session;
      } finally {
        if (epoch == _epoch) {
          _loading = null;
          _loadAbort = null;
        }
      }
    }();
    _loading = future;
    return future;
  }

  /// Free the model's memory, and drop a load in flight. The model loads again on its next use.
  Future<void> unload() async {
    _epoch += 1;
    _loading = null;
    _loadAbort?.abort(OnDeviceUnloadedError());
    _loadAbort = null;
    final session = _session;
    _session = null;
    if (session != null) await _free(session);
  }

  static Future<void> _free(OnDeviceSession session) async {
    try {
      await session.unload();
    } catch (_) {
      /* best-effort */
    }
  }

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) {
    final signal = options.abortSignal;
    late final StreamController<StreamPart> out;
    StreamSubscription<OnDeviceChunk>? sub;
    void Function()? unlisten;
    final turn = Completer<void>();
    var done = false;

    void finish([Object? error, StackTrace? stack]) {
      if (done) return;
      done = true;
      unlisten?.call();
      final s = sub;
      sub = null;
      if (s != null) unawaited(s.cancel().catchError((Object _) {}));
      if (!turn.isCompleted) turn.complete();
      if (out.isClosed) return;
      if (error != null) out.addError(error, stack);
      unawaited(out.close());
    }

    Future<void> run() async {
      if (options.tools?.isNotEmpty ?? false) {
        throw UnsupportedError(
          'An on-device model takes tools through the prompt: leave toolMode at "auto" (or set "prompted") for $modelId.',
        );
      }
      signal?.throwIfAborted();
      unlisten = signal?.addListener(() => finish(signal.reason ?? AbortError()));
      // Wait for the generation before this one; the turn is given back in finish().
      final before = _tail;
      _tail = turn.future;
      await before;
      if (done) return;
      await load();
      if (done) return;
      final session = _session;
      if (session == null) throw OnDeviceUnloadedError();
      final request = OnDeviceRequest(
        messages: onDeviceMessages(options),
        maxOutputTokens: options.maxOutputTokens,
        temperature: options.temperature,
        jsonSchema: options.responseFormat?.schema,
        abortSignal: signal,
      );
      final text = StringBuffer();
      String? reason;
      int? inputTokens;
      int? outputTokens;
      sub = session
          .generate(request)
          .listen(
            (chunk) {
              if (done) return;
              if (chunk.reasoning.isNotEmpty) out.add(ReasoningDeltaPart(chunk.reasoning));
              if (chunk.text.isNotEmpty) {
                text.write(chunk.text);
                out.add(TextDeltaPart(chunk.text));
              }
              reason = chunk.finishReason ?? reason;
              inputTokens = chunk.inputTokens ?? inputTokens;
              outputTokens = chunk.outputTokens ?? outputTokens;
            },
            onError: (Object e, StackTrace st) => finish(e, st),
            onDone: () {
              if (done) return;
              // A runtime that does not count is estimated - high on purpose, so the run's
              // token limits still hold on a model that reports nothing.
              out.add(
                FinishPart(
                  finishReason: reason ?? 'stop',
                  usage: Usage(
                    inputTokens:
                        inputTokens ??
                        request.messages.fold<int>(0, (n, m) => n + estimateTokens(m.text)),
                    outputTokens: outputTokens ?? estimateTokens(text.toString()),
                  ),
                ),
              );
              finish();
            },
          );
    }

    out = StreamController<StreamPart>(
      onListen: () => unawaited(run().catchError((Object e, StackTrace st) => finish(e, st))),
      onPause: () => sub?.pause(),
      onResume: () => sub?.resume(),
      onCancel: () => finish(),
    );
    return out.stream;
  }
}

/// The conversation of a call as a runtime takes it (`system` first): text turns, a tool call
/// and its result written out as text (an on-device model has no tool turns of its own).
List<OnDeviceMessage> onDeviceMessages(ModelCallOptions options) {
  final out = <OnDeviceMessage>[];
  final system = options.system;
  if (system != null && system.isNotEmpty) out.add(OnDeviceMessage('system', system));
  for (final m in options.messages) {
    final text = <String>[];
    final files = <FilePart>[];
    for (final part in m.content) {
      switch (part) {
        case TextPart(text: final t):
          text.add(t);
        case FilePart():
          files.add(part);
        case ToolCallPart(:final toolName, :final input):
          text.add('[tool call] $toolName ${asJson(input)}');
        case ToolResultPart(:final toolName, :final output):
          text.add('[tool result] $toolName ${asJson(output.value)}');
        case ReasoningPart():
          break;
      }
    }
    // A tool turn has no role of its own in a chat template: it is shown as the user's.
    final role = m.role == 'tool' ? 'user' : m.role;
    out.add(OnDeviceMessage(role, text.join('\n'), files: files));
  }
  return out;
}

/// Build a model on the device (`createWebLLMModel`): by default the weights are downloaded
/// and the model started NOW, with [onProgress] told - so the returned model is ready, and the
/// download does not silently happen on the person's first message. `preload: false` keeps it
/// lazy (the first call loads; [preloadOnDeviceModel] loads it later).
Future<OnDeviceLanguageModel> createOnDeviceModel(
  OnDeviceRuntime runtime,
  String modelId, {
  OnDeviceProgressCallback? onProgress,
  bool preload = true,
  int? contextWindowTokens,
}) async {
  final model = OnDeviceLanguageModel(
    runtime,
    modelId,
    onProgress: onProgress,
    contextWindowTokens: contextWindowTokens,
  );
  if (preload) await preloadOnDeviceModel(model);
  return model;
}

/// Download a model's weights and start it (`preloadWebLLMModel`).
Future<void> preloadOnDeviceModel(OnDeviceLanguageModel model) => model.load();

/// Free a model's memory (`unloadWebLLMModel`): call it when switching models - two models in
/// memory at once is what a phone does not have. Never throws.
Future<void> unloadOnDeviceModel(LanguageModel model) async {
  if (model is OnDeviceLanguageModel) await model.unload();
}

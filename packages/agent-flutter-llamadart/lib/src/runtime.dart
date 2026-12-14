// The Dart core's `OnDeviceRuntime` over a llama.cpp engine: where a model comes from (a file on
// the device, or an https address through the guarded download), how it is started, and a loaded
// model as an `OnDeviceSession` - the model's own chat template, streamed pieces, a stop, the
// window, the unload. The engine itself is behind `LlamaBinding`, so nothing here is native.

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;

import 'binding.dart';
import 'download.dart';

/// A model the runtime knows by a name of the host's.
class LlamaModelSource {
  /// A GGUF file that is already on the device.
  const LlamaModelSource.file(String this.path) : url = null, sha256 = null;

  /// A GGUF file at an https address, downloaded once under the download policy. [sha256]: the
  /// file's SHA-256 (hex) - give it whenever the address is not the app's own.
  const LlamaModelSource.url(Uri this.url, {this.sha256}) : path = null;

  final String? path;
  final Uri? url;
  final String? sha256;
}

/// How the runtime starts and runs a model.
class LlamaRuntimeSettings {
  const LlamaRuntimeSettings({
    this.contextSize,
    this.threads,
    this.gpuLayers,
    this.constrainJson = true,
    this.enableThinking = false,
  });

  /// The window to start a model with when the agent asks for none (null: the engine's default).
  final int? contextSize;

  /// CPU threads for generation (null: the engine picks).
  final int? threads;

  /// Layers offloaded to a GPU: 0 keeps the model on the CPU; null leaves the engine's default.
  final int? gpuLayers;

  /// Hold an answer that must be JSON to its schema with a grammar. The agent checks the answer
  /// either way; a small model writes valid JSON far more often with it.
  final bool constrainJson;

  /// Let a model that can think before it answers do so (its thinking is reported apart from
  /// the answer). Off: a small window is better spent on the answer.
  final bool enableThinking;
}

/// The platforms llama.cpp is built for here.
bool llamaPlatformSupported() =>
    Platform.isAndroid ||
    Platform.isIOS ||
    Platform.isMacOS ||
    Platform.isLinux ||
    Platform.isWindows;

/// The `OnDeviceRuntime` of a llama.cpp engine behind a [LlamaBinding].
///
/// A model id is a name from [models], an `https://` address, or the path of a GGUF file on the
/// device. An address is downloaded only when the runtime has a [download] policy.
class LlamaOnDeviceRuntime extends OnDeviceRuntime {
  LlamaOnDeviceRuntime({
    required this.binding,
    this.models = const {},
    this.download,
    this.settings = const LlamaRuntimeSettings(),
    this.httpClient,
    bool? supported,
  }) : _supported = supported;

  /// The engine.
  final LlamaBinding binding;

  /// The models the host names (the model id is the key).
  final Map<String, LlamaModelSource> models;

  /// What a download may do. Null: nothing is downloaded - an address is refused.
  final ModelDownloadPolicy? download;

  final LlamaRuntimeSettings settings;

  /// The HTTP client of a download (a new one per download by default; a test gives its own).
  final http.Client Function()? httpClient;

  final bool? _supported;

  @override
  String get name => 'llamadart';

  @override
  bool get supported => _supported ?? llamaPlatformSupported();

  @override
  String get unsupportedMessage =>
      'This platform has no llama.cpp runtime (Android, iOS, macOS, Linux and Windows do).';

  /// Where [modelId] comes from: a named model, an address, or a file's path.
  LlamaModelSource resolve(String modelId) {
    final named = models[modelId];
    if (named != null) return named;
    final uri = Uri.tryParse(modelId);
    if (uri != null && uri.hasScheme && uri.scheme.length > 1) {
      // Any scheme but file: is an address, and the download judges it (https only).
      if (uri.scheme == 'file') return LlamaModelSource.file(uri.toFilePath());
      return LlamaModelSource.url(uri);
    }
    return LlamaModelSource.file(modelId);
  }

  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    if (!supported) throw UnsupportedError(unsupportedMessage);
    final report = options.onProgress;
    final signal = options.abortSignal;
    final source = resolve(modelId);
    final String path;
    final url = source.url;
    if (url != null) {
      final policy = download;
      if (policy == null) {
        throw ModelDownloadError(
          'host_not_allowed',
          'This app downloads no models: give the runtime a download policy, or a file on the device.',
        );
      }
      final client = httpClient?.call();
      try {
        path = await downloadModel(
          url,
          policy,
          sha256Hex: source.sha256,
          abortSignal: signal,
          client: client,
          // The download is nine tenths of the bar; starting the model is the rest.
          onProgress: report == null
              ? null
              : (received, total) => report(
                  OnDeviceLoadProgress(
                    total == null || total <= 0 ? 0 : (received / total).clamp(0.0, 1.0) * 0.9,
                    'Downloading the model: ${_megabytes(received)}'
                    '${total == null ? '' : ' of ${_megabytes(total)}'}',
                  ),
                ),
        );
      } finally {
        client?.close();
      }
    } else {
      path = source.path!;
      if (!await File(path).exists()) {
        throw StateError('There is no model file at $path.');
      }
    }
    signal?.throwIfAborted();
    report?.call(const OnDeviceLoadProgress(0.9, 'Starting the model'));
    final model = await binding.load(
      path,
      LlamaLoadParams(
        contextSize: options.contextWindowTokens ?? settings.contextSize,
        threads: settings.threads,
        gpuLayers: settings.gpuLayers,
      ),
    );
    if (signal?.aborted ?? false) {
      // Dropped while the engine started it: its memory is given back here.
      await _dispose(model);
      throw signal!.reason ?? AbortError();
    }
    report?.call(const OnDeviceLoadProgress(1, 'Ready'));
    return LlamaOnDeviceSession(model, settings);
  }
}

String _megabytes(int bytes) => '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';

Future<void> _dispose(LlamaBindingModel model) async {
  try {
    await model.dispose();
  } catch (_) {
    /* best-effort */
  }
}

/// A loaded model.
class LlamaOnDeviceSession extends OnDeviceSession {
  LlamaOnDeviceSession(this._model, this._settings);

  final LlamaBindingModel _model;
  final LlamaRuntimeSettings _settings;
  bool _unloaded = false;
  // One generation at a time: an engine holds one context. The core's model already queues its
  // own calls; this holds for a session used directly too.
  Future<void> _tail = Future.value();
  final _running = <void Function([Object?, StackTrace?])>{};

  @override
  int? get contextWindowTokens {
    final n = _model.contextSize;
    return n != null && n > 0 ? n : null;
  }

  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) {
    final signal = request.abortSignal;
    late final StreamController<OnDeviceChunk> out;
    StreamSubscription<LlamaBindingChunk>? sub;
    void Function()? unlisten;
    final turn = Completer<void>();
    var done = false;

    // Ends the generation: the engine's stream is cancelled (it stops writing), the turn is
    // given to the next call.
    void finish([Object? error, StackTrace? stack]) {
      if (done) return;
      done = true;
      _running.remove(finish);
      unlisten?.call();
      final s = sub;
      sub = null;
      Future<void> stopped = Future.value();
      if (s != null) stopped = s.cancel().catchError((Object _) {});
      // The next generation starts only once the engine has let go of this one.
      unawaited(
        stopped.whenComplete(() {
          if (!turn.isCompleted) turn.complete();
        }),
      );
      if (out.isClosed) return;
      if (error != null) out.addError(error, stack);
      unawaited(out.close());
    }

    Future<void> run() async {
      // A signal that is already aborted runs the listener at once.
      unlisten = signal?.addListener(finish);
      final before = _tail;
      _tail = turn.future;
      await before;
      if (done) return;
      if (_unloaded) throw StateError('The model was unloaded.');
      _running.add(finish);
      final schema = request.jsonSchema;
      sub = _model
          .generate(
            LlamaBindingRequest(
              messages: [for (final m in request.messages) LlamaBindingMessage(m.role, m.text)],
              maxTokens: request.maxOutputTokens,
              temperature: request.temperature,
              jsonSchema: _settings.constrainJson ? schema : null,
              enableThinking: _settings.enableThinking,
            ),
          )
          .listen(
            (chunk) {
              if (done) return;
              out.add(
                OnDeviceChunk(
                  text: chunk.text,
                  reasoning: chunk.thinking,
                  finishReason: chunk.finishReason,
                  inputTokens: chunk.promptTokens,
                  outputTokens: chunk.completionTokens,
                ),
              );
            },
            onError: (Object e, StackTrace st) => finish(e, st),
            onDone: finish,
          );
    }

    out = StreamController<OnDeviceChunk>(
      onListen: () => unawaited(run().catchError((Object e, StackTrace st) => finish(e, st))),
      onPause: () => sub?.pause(),
      onResume: () => sub?.resume(),
      onCancel: finish,
    );
    return out.stream;
  }

  @override
  Future<void> unload() async {
    if (_unloaded) return;
    _unloaded = true;
    // A generation under way is stopped first: the engine is not freed under it.
    for (final stop in List.of(_running)) {
      stop(StateError('The model was unloaded.'));
    }
    await _tail;
    await _model.dispose();
  }
}

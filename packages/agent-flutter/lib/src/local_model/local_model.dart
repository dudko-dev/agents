// A model on the device, loaded on request and its download tracked: a port of the React
// package's `useLocalModel` (`hooks/use-local-model.ts`) as a controller. The runtime is ANY
// on-device one, described by a [LocalModelEngine]; [createOnDeviceEngine] is the engine of the
// Dart core's `OnDeviceRuntime` (what `createWebLLMEngine` is to WebLLM on the web). This package
// depends on no runtime: the host brings the engine.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart';

/// Download / initialisation progress of a local model.
class LocalModelProgress {
  const LocalModelProgress(this.progress, [this.text = '']);

  /// 0..1.
  final double progress;

  /// Human-readable status from the runtime.
  final String text;
}

/// What `create` and `warmUp` are given.
class LocalModelLoadContext {
  const LocalModelLoadContext({required this.onProgress, this.contextWindowTokens});

  /// Report progress; the controller shows it for the load in flight only.
  final void Function(LocalModelProgress report) onProgress;

  /// The window to load the model with, when the host asked for one.
  final int? contextWindowTokens;
}

/// How to run one kind of on-device model. Only [create] is required.
class LocalModelEngine<M extends LanguageModel> {
  const LocalModelEngine({
    required this.create,
    this.warmUp,
    this.unload,
    this.supported,
    this.unsupportedMessage,
    this.contextWindowOf,
  });

  /// Build the model (cheap: the download starts in [warmUp]).
  final Future<M> Function(String modelId, LocalModelLoadContext ctx) create;

  /// Download the weights and initialise now, so `ready` means "ready to chat" and the progress
  /// shows during the load (default: nothing - the runtime then loads on the first message).
  final Future<void> Function(M model, LocalModelLoadContext ctx)? warmUp;

  /// Free the model's memory (default: nothing).
  final Future<void> Function(M model)? unload;

  /// Whether this device can run it at all (default true).
  final bool Function()? supported;

  /// The error a load reports when [supported] answers false.
  final String? unsupportedMessage;

  /// The model's context window once loaded, when the runtime says.
  final int? Function(M model)? contextWindowOf;
}

/// The [LocalModelEngine] of an [OnDeviceRuntime] (the Dart core's seam for a model on the
/// device): built without loading, loaded - with its progress - in the warm-up, freed on unload.
LocalModelEngine<OnDeviceLanguageModel> createOnDeviceEngine(OnDeviceRuntime runtime) =>
    LocalModelEngine<OnDeviceLanguageModel>(
      create: (id, ctx) => createOnDeviceModel(
        runtime,
        id,
        preload: false,
        contextWindowTokens: ctx.contextWindowTokens,
      ),
      warmUp: (model, ctx) =>
          model.load(onProgress: (r) => ctx.onProgress(LocalModelProgress(r.progress, r.text))),
      unload: (model) => model.unload(),
      supported: () => runtime.supported,
      unsupportedMessage: runtime.unsupportedMessage,
      contextWindowOf: (model) => model.contextWindowTokens,
    );

class _Loaded<M> {
  _Loaded(this.id, this.key, this.model, this.free);
  final String id;

  /// The id and the window it was loaded with: another window is another load.
  final String key;
  final M model;

  /// Frees it with the engine that built it (the engine may change since).
  final Future<void> Function() free;
}

String _keyOf(String id, int? tokens) => tokens != null && tokens > 0 ? '$id@$tokens' : id;

/// Load an on-device model and track its download (`useLocalModel`). Nothing downloads until
/// [load] is called (models are large), so it can sit behind a person's tap.
///
/// Everything it reports is about the CURRENT [modelId]: switch the id and [model] / [ready] /
/// [progress] / [error] describe the new one (not loaded yet), while the previous model stays in
/// memory - switching back is instant. Loading the new id frees the previous one first, so two
/// models never hold memory at once; [unload] frees it on demand. A load superseded by another
/// frees its model; a second [load] of the same id shares the download.
///
/// ```dart
/// final local = LocalModelController('qwen3-0.6b', createOnDeviceEngine(myRuntime));
/// // ChatButton(label: 'Load', onPressed: local.supported && !local.loading ? local.load : null)
/// // if (local.loading) ModelLoadBar(progress: local.progress, text: local.text)
/// // if (local.ready) LocalAgentController(AgentConfig(model: local.model!))
/// ```
class LocalModelController<M extends LanguageModel> extends ChangeNotifier {
  LocalModelController(String modelId, this._engine, {int? contextWindowTokens})
    : _modelId = modelId,
      _windowTokens = contextWindowTokens;

  String _modelId;
  LocalModelEngine<M> _engine;
  int? _windowTokens;
  _Loaded<M>? _loaded;
  ({String key, double progress, String text})? _pending;
  ({String key, String message})? _failure;
  ({String key, Future<M?> future})? _inflight;
  // Bumped by every load() / unload(): an older load that finishes late is stale.
  int _seq = 0;
  bool _disposed = false;

  String get _key => _keyOf(_modelId, _windowTokens);

  /// The model everything here is about.
  String get modelId => _modelId;
  set modelId(String id) {
    if (id == _modelId) return;
    _modelId = id;
    _changed();
  }

  /// The engine is read at load time: another one takes effect on the next load.
  LocalModelEngine<M> get engine => _engine;
  set engine(LocalModelEngine<M> engine) {
    _engine = engine;
    _changed();
  }

  /// The window to load the model with. A different window is a different load.
  int? get contextWindowTokens => _windowTokens;
  set contextWindowTokens(int? tokens) {
    if (tokens == _windowTokens) return;
    _windowTokens = tokens;
    _changed();
  }

  /// The built model, once THIS [modelId] is loaded - give it to `AgentConfig(model:)`. Null
  /// right after the id changes, until the new one is loaded.
  M? get model => _loaded?.key == _key ? _loaded!.model : null;

  /// The id of the model held in memory, whichever id is current.
  String? get loadedModelId => _loaded?.id;

  ({String key, double progress, String text})? get _progressing =>
      _pending?.key == _key ? _pending : null;

  /// True while the current [modelId] is downloading / initialising.
  bool get loading => _progressing != null;

  /// Load progress of the current [modelId], 0..1.
  double get progress => _progressing?.progress ?? 0;

  /// Human-readable progress text from the runtime.
  String get text => _progressing?.text ?? '';

  /// Why the current [modelId] failed to load.
  String? get error => _failure?.key == _key ? _failure!.message : null;

  /// Whether this device can run the engine.
  bool get supported => _engine.supported?.call() ?? true;

  /// True once the current [modelId] is ready.
  bool get ready => model != null;

  /// The loaded model's context window, in tokens, when the runtime says.
  int? get contextWindow {
    final m = model;
    return m == null ? null : _engine.contextWindowOf?.call(m);
  }

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  Future<void> Function() _freeWith(LocalModelEngine<M> eng, M model) => () async {
    try {
      await eng.unload?.call(model);
    } catch (_) {
      /* best-effort */
    }
  };

  /// Download and initialise the current [modelId]. Completes with the model already loaded for
  /// it, if any. Loading another id first frees the previous model's memory (one model per
  /// controller); call again after an error to retry. Never throws: a failure is [error].
  Future<M?> load() {
    final id = _modelId;
    final key = _key;
    final windowTokens = _windowTokens;
    if (_loaded?.key == key) return Future.value(_loaded!.model);
    if (_inflight?.key == key) return _inflight!.future;
    final eng = _engine;
    if (eng.supported != null && !eng.supported!()) {
      _failure = (
        key: key,
        message: eng.unsupportedMessage ?? 'This device cannot run this model.',
      );
      _changed();
      return Future.value();
    }
    final seq = ++_seq;
    bool current() => seq == _seq && !_disposed;
    final ctx = LocalModelLoadContext(
      onProgress: (report) {
        if (!current()) return;
        _pending = (key: key, progress: report.progress, text: report.text);
        _changed();
      },
      contextWindowTokens: windowTokens != null && windowTokens > 0 ? windowTokens : null,
    );
    final future = () async {
      _pending = (key: key, progress: 0, text: '');
      _failure = null;
      _changed();
      M? built;
      try {
        // One model per controller: free the previous one before the next download.
        final previous = _loaded;
        if (previous != null) {
          _loaded = null;
          _changed();
          await previous.free();
        }
        built = await eng.create(id, ctx);
        await eng.warmUp?.call(built, ctx);
        if (!current()) {
          // Superseded by another load() or an unload(): its memory is not leaked.
          await _freeWith(eng, built)();
          return null;
        }
        _loaded = _Loaded(id, key, built, _freeWith(eng, built));
        return built;
      } catch (err) {
        if (built != null) await _freeWith(eng, built)();
        if (current()) _failure = (key: key, message: _message(err));
        return null;
      } finally {
        if (current()) {
          _inflight = null;
          _pending = null;
          _changed();
        }
      }
    }();
    _inflight = (key: key, future: future);
    return future;
  }

  /// Free the loaded model's memory (and drop a load in flight).
  Future<void> unload() async {
    _seq += 1; // a load in flight becomes stale and frees itself
    _inflight = null;
    _pending = null;
    final previous = _loaded;
    _loaded = null;
    _changed();
    if (previous != null) await previous.free();
  }

  /// Leaving: the model's memory is freed, a load in flight frees what it builds.
  @override
  void dispose() {
    _disposed = true;
    _seq += 1;
    final previous = _loaded;
    _loaded = null;
    if (previous != null) unawaited(previous.free());
    super.dispose();
  }
}

String _message(Object err) =>
    err is UnsupportedError ? (err.message ?? errorMessage(err)) : errorMessage(err);

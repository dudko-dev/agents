// "Chat on this device" in the web build, WebLLM's side: the web app's own worker
// (apps/app/src/device-chat/device-chat.worker.ts, bundled by tool/device_chat_worker.mjs into
// web/device-chat/) driven from Dart, as the core's `OnDeviceRuntime`, and the screen's state.
// Pure Dart over two seams the web build fills (`web_chat_web.dart`), tests over fakes:
//
// - [WebChatHost]: the page module (`device-chat-page.js`: the web app's WebGPU probe and its
//   Cache Storage records), imported when the connect screen first opens - nothing of WebLLM.
// - [WebChatPort]: the worker (`device-chat-worker.js`, WebLLM's 6 MB), started only at a download
//   or a chat, terminated by Stop.
//
// The DOWNLOAD POLICY (`test/web_chat_test.dart`, a `guard:` test per line, mutation-checked):
// - the worker's caches are this app's (`init` with [webChatCachePrefix] before anything else);
// - only a model of the catalogue is ever named to the worker;
// - a download (`download: true`, the worker's gate open for that model's files) only after the
//   person's yes in the consent, for that model, once - and only for a model that runs here;
// - the window is the catalogue's allowed one ([allowedWindow]), whatever is asked;
// - a chat's load never downloads (`download: false`: a model not all here fails as missing).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart';

import 'catalogue.dart';

/// The Cache Storage names of the FLUTTER app's models (the web app's are `agent-app-device-chat-`:
/// the two share the origin, and neither claims the other's). tool/device_chat_worker.mjs checks
/// this line.
const webChatCachePrefix = 'dudko-agent-demo-device-chat-';

/// The id of the browser's own model in the device controller (`engines/prompt_api_web.dart`).
const browserBuiltInModelId = 'browser-built-in';

/// The page module: what the page does without WebLLM.
abstract class WebChatHost {
  /// What the graphics chip offers (asked of WebGPU; nothing downloaded).
  Future<WebGpuProbe> probe();

  /// Each model of the catalogue on the device: 'downloaded' | 'partial'.
  Future<Map<String, String>> states();

  /// The record that this model's download ended well, with its window.
  Future<void> mark(String id, int? window);

  /// Deletes a model (its record, and its files no other downloaded model shares).
  Future<void> remove(String id);

  /// Asks the browser to keep what this origin stores: 'kept' | 'may-evict' | 'unknown'.
  Future<String> persist();
}

/// The worker, as messages (the web app's `protocol.ts`).
abstract class WebChatPort {
  void post(Map<String, Object?> message);
  Stream<Map<String, Object?>> get messages;
  void terminate();
}

/// Why a load or a call failed (the worker's `LoadFailure`): missing | gpu | network | stopped |
/// other.
class WebChatError implements Exception {
  const WebChatError(this.failure, [this.message = '']);
  final String failure;
  final String message;
  @override
  String toString() => message.isEmpty ? 'WebChatError($failure)' : message;
}

int? _int(Object? v) => v is num ? v.round() : null;

/// The worker's client: one worker, started on first use, its caches named first.
class WebLlmClient {
  WebLlmClient(this._open);
  final WebChatPort Function() _open;
  WebChatPort? _port;
  StreamSubscription<Map<String, Object?>>? _sub;
  int _next = 0;
  final _pending = <int, StreamController<Map<String, Object?>>>{};

  /// Whether a worker is running.
  bool get started => _port != null;

  WebChatPort _ensure() {
    final open = _port;
    if (open != null) return open;
    final port = _port = _open();
    _sub = port.messages.listen((m) {
      final id = _int(m['id']);
      if (id != null) _pending[id]?.add(m);
    });
    port.post({'t': 'init', 'prefix': webChatCachePrefix});
    return port;
  }

  /// Messages about one request, until its end; [send] is posted once listened to.
  Stream<Map<String, Object?>> _request(
    int id,
    Map<String, Object?> send, {
    VoidCallback? onCancel,
  }) {
    late final StreamController<Map<String, Object?>> c;
    c = StreamController<Map<String, Object?>>(
      onListen: () => _ensure().post({...send, 'id': id}),
      onCancel: () {
        if (_pending.remove(id) != null) onCancel?.call();
      },
    );
    _pending[id] = c;
    return c.stream;
  }

  static WebChatRecord _record(String modelId) {
    final r = webChatRecordOf(modelId);
    if (r == null) throw const WebChatError('other', 'Not a model of the catalogue.');
    return r;
  }

  /// Loads [modelId] with [window] (the catalogue's allowed one). [download]: the person agreed to
  /// download it - only [WebDeviceChat.download] says so.
  Future<void> load(
    String modelId, {
    required bool download,
    int? window,
    void Function(double progress, String text)? onProgress,
  }) async {
    final r = _record(modelId);
    await for (final m in _request(++_next, {
      't': 'load',
      'modelId': r.id,
      'download': download,
      'window': allowedWindow(r, window),
    })) {
      switch (m['t']) {
        case 'progress':
          final p = m['progress'];
          onProgress?.call(p is num ? p.toDouble().clamp(0, 1) : 0, '${m['text'] ?? ''}');
        case 'loaded':
          return;
        case 'error':
          throw WebChatError('${m['failure'] ?? 'other'}', '${m['message'] ?? ''}');
      }
    }
    throw const WebChatError('stopped');
  }

  /// One streamed call: the AI SDK's stream parts. Cancelling the subscription aborts it.
  Stream<Map<String, Object?>> stream(String modelId, Map<String, Object?> options, {int? window}) {
    final WebChatRecord r;
    try {
      r = _record(modelId);
    } on WebChatError catch (e) {
      return Stream.error(e);
    }
    final id = ++_next;
    var over = false;
    StreamSubscription<Map<String, Object?>>? sub;
    late final StreamController<Map<String, Object?>> out;
    void finish([Object? error]) {
      over = true;
      if (out.isClosed) return;
      if (error != null) out.addError(error);
      unawaited(out.close());
      unawaited(sub?.cancel());
    }

    out = StreamController<Map<String, Object?>>(
      onListen: () {
        sub =
            _request(
              id,
              {
                't': 'call',
                'kind': 'stream',
                'modelId': r.id,
                'options': options,
                'window': allowedWindow(r, window),
              },
              onCancel: () {
                if (!over) _port?.post({'t': 'abort', 'id': id});
              },
            ).listen(
              (m) {
                switch (m['t']) {
                  case 'part':
                    final part = m['part'];
                    if (part is Map) out.add(part.cast<String, Object?>());
                  case 'end':
                    finish();
                  case 'error':
                    finish(WebChatError('${m['failure'] ?? 'other'}', '${m['message'] ?? ''}'));
                }
              },
              onError: finish,
              onDone: () => finish(const WebChatError('stopped')),
            );
      },
      onCancel: () => sub?.cancel(),
    );
    return out.stream;
  }

  /// Frees the GPU's memory (the worker stays).
  void unload() => _port?.post({'t': 'unload'});

  /// Stop: the worker is terminated (a download stops at once, what was fetched stays); every
  /// request in flight ends as stopped.
  void stop() {
    final port = _port;
    _port = null;
    unawaited(_sub?.cancel());
    _sub = null;
    port?.terminate();
    final pending = [..._pending.values];
    _pending.clear();
    for (final c in pending) {
      c.addError(const WebChatError('stopped'));
      unawaited(c.close());
    }
  }
}

/// The AI SDK's call options of one generation (`LanguageModelV3CallOptions`).
Map<String, Object?> webLlmCallOptions(OnDeviceRequest request) => {
  'prompt': [
    for (final m in request.messages)
      m.role == 'system'
          ? {'role': 'system', 'content': m.text}
          : {
              'role': m.role,
              'content': [
                {'type': 'text', 'text': m.text},
              ],
            },
  ],
  if (request.maxOutputTokens != null) 'maxOutputTokens': request.maxOutputTokens,
  if (request.temperature != null) 'temperature': request.temperature,
  if (request.jsonSchema != null) 'responseFormat': {'type': 'json', 'schema': request.jsonSchema},
};

int? _total(Object? usage, String key) {
  final v = usage is Map ? usage[key] : null;
  return v is Map ? _int(v['total']) : _int(v);
}

/// The AI SDK's stream parts as the core's chunks; a `<think>` block the model opens with is its
/// reasoning (Qwen's, empty with thinking off).
Stream<OnDeviceChunk> webLlmChunks(Stream<Map<String, Object?>> parts) {
  var head = '';
  var thinking = false;
  var settled = false;

  void text(String delta, EventSink<OnDeviceChunk> sink) {
    if (settled) {
      if (delta.isNotEmpty) sink.add(OnDeviceChunk.text(delta));
      return;
    }
    head += delta;
    if (!thinking) {
      final lead = head.trimLeft();
      if (lead.startsWith('<think>')) {
        thinking = true;
        head = lead.substring('<think>'.length);
      } else if ('<think>'.startsWith(lead)) {
        return;
      } else {
        settled = true;
        final out = head;
        head = '';
        sink.add(OnDeviceChunk.text(out));
        return;
      }
    }
    final end = head.indexOf('</think>');
    if (end < 0) return;
    final reasoning = head.substring(0, end).trim();
    if (reasoning.isNotEmpty) sink.add(OnDeviceChunk(reasoning: reasoning));
    final rest = head.substring(end + '</think>'.length).replaceFirst(RegExp(r'^\s+'), '');
    settled = true;
    head = '';
    if (rest.isNotEmpty) sink.add(OnDeviceChunk.text(rest));
  }

  void flush(EventSink<OnDeviceChunk> sink) {
    if (!settled && head.trim().isNotEmpty) {
      sink.add(thinking ? OnDeviceChunk(reasoning: head.trim()) : OnDeviceChunk.text(head));
    }
    head = '';
    settled = true;
  }

  return parts.transform(
    StreamTransformer<Map<String, Object?>, OnDeviceChunk>.fromHandlers(
      handleData: (part, sink) {
        switch (part['type']) {
          case 'text-delta':
            text('${part['delta'] ?? ''}', sink);
          case 'reasoning-delta':
            final delta = '${part['delta'] ?? ''}';
            if (delta.isNotEmpty) sink.add(OnDeviceChunk(reasoning: delta));
          case 'error':
            sink.addError(WebChatError('other', '${part['error'] ?? 'error'}'));
          case 'finish':
            flush(sink);
            final reason = part['finishReason'];
            final unified = reason is Map ? reason['unified'] : reason;
            final usage = part['usage'];
            sink.add(
              OnDeviceChunk(
                finishReason: unified == 'length' ? 'length' : 'stop',
                inputTokens: _total(usage, 'inputTokens'),
                outputTokens: _total(usage, 'outputTokens'),
              ),
            );
        }
      },
      handleDone: (sink) {
        flush(sink);
        sink.close();
      },
    ),
  );
}

/// WebLLM's catalogue as the core's on-device runtime: a chat model already on the device.
class WebLlmRuntime extends OnDeviceRuntime {
  WebLlmRuntime(this.client);
  final WebLlmClient client;

  @override
  String get name => 'webllm';

  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    final r = webChatRecordOf(modelId);
    if (r == null) throw UnsupportedError('Not a model of the catalogue: $modelId');
    final window = allowedWindow(r, options.contextWindowTokens);
    // A chat never downloads: the consent's download put the model here.
    await client.load(
      r.id,
      download: false,
      window: window,
      onProgress: options.onProgress == null
          ? null
          : (p, t) => options.onProgress!(OnDeviceLoadProgress(p, t)),
    );
    return _WebLlmSession(client, r.id, window);
  }
}

class _WebLlmSession extends OnDeviceSession {
  _WebLlmSession(this.client, this.modelId, this.window);
  final WebLlmClient client;
  final String modelId;
  final int window;

  @override
  int? get contextWindowTokens => window;

  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) {
    final signal = request.abortSignal;
    signal?.throwIfAborted();
    late final StreamSubscription<OnDeviceChunk> sub;
    late final StreamController<OnDeviceChunk> out;
    void Function()? remove;
    out = StreamController<OnDeviceChunk>(
      onListen: () {
        sub = webLlmChunks(
          client.stream(modelId, webLlmCallOptions(request), window: window),
        ).listen(out.add, onError: out.addError, onDone: () => unawaited(out.close()));
        remove = signal?.addListener(() {
          unawaited(sub.cancel());
          unawaited(out.close());
        });
      },
      onCancel: () {
        remove?.call();
        return sub.cancel();
      },
    );
    return out.stream;
  }

  @override
  Future<void> unload() async => client.unload();
}

/// The web build's model on the device: the browser's own ([browserBuiltInModelId]) or one of
/// WebLLM's catalogue, by id - one device controller for both.
class BrowserDeviceRuntime extends OnDeviceRuntime {
  BrowserDeviceRuntime({this.builtIn, this.webLlm});
  final OnDeviceRuntime? builtIn;
  final OnDeviceRuntime? webLlm;

  @override
  String get name => 'browser';

  @override
  bool get supported => (builtIn?.supported ?? false) || (webLlm?.supported ?? false);

  @override
  String get unsupportedMessage => builtIn?.unsupportedMessage ?? super.unsupportedMessage;

  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) {
    final runtime = modelId == browserBuiltInModelId ? builtIn : webLlm;
    if (runtime == null || !runtime.supported) {
      throw UnsupportedError(runtime?.unsupportedMessage ?? unsupportedMessage);
    }
    return runtime.load(modelId, options);
  }
}

/// The consent's yes, for one model, once ([WebDeviceChat.allow], [WebDeviceChat.download]).
class WebChatGate {
  final _yes = <String>{};

  /// The person agreed to download [id]: only a model of the catalogue that runs on [gpu].
  bool allow(String id, WebGpuInfo? gpu) {
    final r = webChatRecordOf(id);
    if (r == null || gpu == null) return false;
    if (fitOf(r, gpu) != WebChatFit.ok || !windowFor(r, gpu).ok) return false;
    _yes.add(id);
    return true;
  }

  /// One download per yes.
  bool take(String id) => _yes.remove(id);
}

/// What a row is doing.
enum WebChatPhase { downloading, stopped, failed, ready }

class WebChatBusy {
  const WebChatBusy(this.id, this.phase, {this.progress = 0, this.failure, this.persistence});
  final String id;
  final WebChatPhase phase;
  final double progress;
  final String? failure;

  /// After a download: 'kept' | 'may-evict' | 'unknown'.
  final String? persistence;
}

/// The screen's state: the probe, the models on the device, a download, Stop, Delete.
class WebDeviceChat extends ChangeNotifier {
  WebDeviceChat({required Future<WebChatHost> Function() openHost, required this.client})
    : _openHost = openHost;

  final Future<WebChatHost> Function() _openHost;
  final WebLlmClient client;
  final gate = WebChatGate();
  WebChatHost? _host;
  Future<void>? _opening;
  bool _disposed = false;

  /// What WebGPU said (null while asking).
  WebGpuProbe? probe;

  /// The page module could not be loaded (an old browser, a network error).
  bool failedToOpen = false;

  /// Each model on the device: 'downloaded' | 'partial'.
  Map<String, String> states = const {};

  /// "Show all models".
  bool showAll = false;

  WebChatBusy? busy;
  bool _stopping = false;

  WebGpuInfo? get gpu => probe?.kind == WebGpuProbeKind.ok ? probe!.gpu : null;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  /// Asks WebGPU and the caches (the first time the screen opens).
  Future<void> open() => _opening ??= () async {
    try {
      final host = _host = await _openHost();
      probe = await host.probe();
      states = await host.states();
    } catch (_) {
      failedToOpen = true;
    }
    _notify();
  }();

  /// The short list, and with "Show all" the rest (a build on the device kept).
  List<WebChatRow> get rows {
    final g = gpu;
    if (g == null) return const [];
    return [...shortlistRows(g), if (showAll) ...otherRows(g, states.keys.toSet())];
  }

  void toggleAll() {
    showAll = !showAll;
    _notify();
  }

  /// The consent's yes (its confirm button).
  bool allow(String id) => gate.allow(id, gpu);

  /// Downloads [id] after [allow]: loaded with the window this device gets, recorded, then the
  /// browser asked to keep it.
  Future<void> download(String id) async {
    final host = _host;
    if (host == null || !gate.take(id)) throw StateError('No consent to download $id.');
    final r = webChatRecordOf(id)!;
    final w = windowFor(r, gpu!);
    final window = allowedWindow(r, w.window);
    _stopping = false;
    busy = WebChatBusy(id, WebChatPhase.downloading);
    _notify();
    try {
      await client.load(
        id,
        download: true,
        window: window,
        onProgress: (p, _) {
          busy = WebChatBusy(id, WebChatPhase.downloading, progress: p);
          _notify();
        },
      );
      await host.mark(id, window);
      states = await host.states();
      final kept = await host.persist().catchError((_) => 'unknown');
      busy = WebChatBusy(id, WebChatPhase.ready, persistence: kept);
    } catch (e) {
      states = await host.states().catchError((_) => states);
      final failure = e is WebChatError ? e.failure : 'other';
      busy = _stopping || failure == 'stopped'
          ? WebChatBusy(id, WebChatPhase.stopped)
          : WebChatBusy(id, WebChatPhase.failed, failure: failure);
    }
    _notify();
  }

  /// Stops the download: the worker goes.
  void stop() {
    _stopping = true;
    client.stop();
  }

  /// Deletes [id] from the device (the worker stopped first: it may hold the files).
  Future<void> delete(String id) async {
    final host = _host;
    if (host == null || webChatRecordOf(id) == null) return;
    client.stop();
    await host.remove(id);
    states = await host.states().catchError((_) => states);
    if (busy?.id == id) busy = null;
    _notify();
  }

  /// The window [id] is loaded with for the chat here.
  int? windowOf(String id) {
    final r = webChatRecordOf(id);
    final g = gpu;
    if (r == null || g == null) return null;
    return allowedWindow(r, windowFor(r, g).window);
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}

/// What the build has for WebLLM's catalogue: the page module and the worker (the web build's
/// `web_chat_web.dart`; none elsewhere).
class WebChatPlatform {
  const WebChatPlatform({required this.openHost, required this.openPort});
  final Future<WebChatHost> Function() openHost;
  final WebChatPort Function() openPort;
}

// ENGINE ADAPTER (the demo's, not the package's): the browser's built-in model - Chrome's and
// Edge's Prompt API (`LanguageModel`: Gemini Nano, Phi) - as the Dart core's `OnDeviceRuntime`.
// No package and no download of ours: the browser owns the model, downloads it once when the
// person asks (a tap: the API wants a user gesture) and runs it on the device.
// `dart:js_interop` only.
//
// NOT VERIFIED ON A REAL MODEL: written against the Prompt API as documented for Chrome 138+
// (`availability()`, `create({ initialPrompts, monitor, signal })`, `promptStreaming()` yielding
// pieces, `destroy()`) and tested in Chromium against a scripted `LanguageModel`
// (`test/web/prompt_api_web_test.dart`). A browser without the API reports the device as
// unsupported and nothing else happens.

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent/dudko_agent.dart';

import '../app/i18n.dart' show tr;
import '../device_chat/built_in.dart';

/// The on-device runtime this build has, or null.
OnDeviceRuntime? deviceRuntime() => PromptApiRuntime();

/// The model the runtime runs (the browser has one; the name is a label).
const deviceModelId = 'browser-built-in';

/// What the connect screen asks of the browser's model (which it is, whether it is here).
BuiltInProbe? builtInProbe() => PromptApiRuntime();

JSObject? _object(JSAny? value) => value.isA<JSObject>() ? value as JSObject : null;

int? _int(JSAny? value) => value.isA<JSNumber>() ? (value as JSNumber).toDartDouble.round() : null;

JSObject _message(String role, String text) => JSObject()
  ..['role'] = role.toJS
  ..['content'] = text.toJS;

/// A JS AbortSignal that follows the core's.
JSObject? _jsSignal(JSObject scope, AbortSignal? signal) {
  final ctor = scope['AbortController'];
  if (signal == null || !ctor.isA<JSFunction>()) return null;
  final controller = (ctor as JSFunction).callAsConstructor<JSObject>();
  void abort() => controller.callMethod<JSAny?>('abort'.toJS);
  if (signal.aborted) {
    abort();
  } else {
    signal.addListener(abort);
  }
  return _object(controller['signal']);
}

class PromptApiRuntime extends OnDeviceRuntime implements BuiltInProbe {
  /// [scope]: the global object (tests give their own).
  PromptApiRuntime([JSObject? scope]) : _scope = scope ?? globalContext;

  final JSObject _scope;

  JSObject? get _api => _object(_scope['LanguageModel']);

  @override
  String get name => 'prompt-api';

  @override
  bool get supported => _api != null;

  @override
  String get unsupportedMessage => tr('fl.prompt.unsupported');

  @override
  BrowserModel? get browserModel {
    final nav = _object(_scope['navigator']);
    if (nav == null) return null;
    final brands = <String>[];
    final list = _object(nav['userAgentData'])?['brands'];
    if (list.isA<JSArray>()) {
      for (final b in (list as JSArray<JSAny?>).toDart) {
        final name = _object(b)?['brand'];
        if (name.isA<JSString>()) brands.add((name as JSString).toDart);
      }
    }
    final ua = nav['userAgent'];
    return browserModelOf(
      brands: brands,
      userAgent: ua.isA<JSString>() ? (ua as JSString).toDart : '',
    );
  }

  @override
  Future<BuiltInAvailability> availability() async {
    final api = _api;
    if (api == null) return BuiltInAvailability.none;
    try {
      final state = await api.callMethod<JSPromise<JSAny?>>('availability'.toJS).toDart;
      return builtInAvailabilityOf(state.isA<JSString>() ? (state as JSString).toDart : null);
    } catch (_) {
      return BuiltInAvailability.unavailable;
    }
  }

  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    final api = _api;
    if (api == null) throw UnsupportedError(unsupportedMessage);
    if (await availability() == BuiltInAvailability.unavailable) {
      throw UnsupportedError(tr('fl.prompt.cannotRun'));
    }
    final report = options.onProgress;
    final create = JSObject();
    if (report != null) {
      create['monitor'] = ((JSObject monitor) {
        monitor.callMethod<JSAny?>(
          'addEventListener'.toJS,
          'downloadprogress'.toJS,
          ((JSObject ev) {
            final loaded = ev['loaded'];
            if (!loaded.isA<JSNumber>()) return;
            final share = (loaded as JSNumber).toDartDouble.clamp(0.0, 1.0);
            report(OnDeviceLoadProgress(share, tr('fl.prompt.downloading')));
          }).toJS,
        );
      }).toJS;
    }
    final signal = _jsSignal(_scope, options.abortSignal);
    if (signal != null) create['signal'] = signal;
    // The first create downloads the model; the session kept here holds it in memory.
    final base = await api.callMethod<JSPromise<JSObject>>('create'.toJS, create).toDart;
    report?.call(const OnDeviceLoadProgress(1));
    return _PromptSession(_scope, api, base);
  }
}

class _PromptSession extends OnDeviceSession {
  _PromptSession(this._scope, this._api, this._base);

  final JSObject _scope;
  final JSObject _api;
  final JSObject _base;

  /// `inputQuota` (`contextWindow` in newer builds): the tokens a session holds.
  @override
  int? get contextWindowTokens {
    final n = _int(_base['contextWindow']) ?? _int(_base['inputQuota']);
    return n != null && n > 0 ? n : null;
  }

  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) {
    final abort = AbortController();
    request.abortSignal?.addListener(abort.abort);
    if (request.abortSignal?.aborted ?? false) abort.abort();
    late final StreamController<OnDeviceChunk> out;
    Future<void> run() async {
      JSObject? session;
      try {
        // A session keeps its conversation: each call gets a fresh one with this call's system
        // text, and the turns as its prompt.
        final system = [
          for (final m in request.messages)
            if (m.role == 'system') m.text,
        ].join('\n\n');
        final turns = [
          for (final m in request.messages)
            if (m.role != 'system') _message(m.role, m.text),
        ];
        final signal = _jsSignal(_scope, abort.signal);
        final create = JSObject();
        if (system.isNotEmpty) create['initialPrompts'] = [_message('system', system)].toJS;
        if (signal != null) create['signal'] = signal;
        session = await _api.callMethod<JSPromise<JSObject>>('create'.toJS, create).toDart;
        final options = JSObject();
        if (signal != null) options['signal'] = signal;
        final schema = request.jsonSchema;
        if (schema != null) options['responseConstraint'] = schema.jsify();
        final stream = session.callMethod<JSObject>('promptStreaming'.toJS, turns.toJS, options);
        final reader = stream.callMethod<JSObject>('getReader'.toJS);
        // A stop while a piece is awaited: the reader is cancelled, so the browser stops writing.
        abort.signal.addListener(() => reader.callMethod<JSAny?>('cancel'.toJS));
        while (!abort.signal.aborted) {
          final step = await reader.callMethod<JSPromise<JSObject>>('read'.toJS).toDart;
          if ((step['done'] as JSBoolean?)?.toDart ?? true) break;
          final piece = step['value'];
          if (piece.isA<JSString>() && !out.isClosed) {
            out.add(OnDeviceChunk.text((piece as JSString).toDart));
          }
        }
        if (!out.isClosed && !abort.signal.aborted) {
          out.add(const OnDeviceChunk(finishReason: 'stop'));
        }
      } catch (err) {
        if (!out.isClosed && !abort.signal.aborted) out.addError(StateError(_text(err)));
      } finally {
        try {
          session?.callMethod<JSAny?>('destroy'.toJS);
        } catch (_) {
          /* best-effort */
        }
        if (!out.isClosed) await out.close();
      }
    }

    out = StreamController<OnDeviceChunk>(
      onListen: () => unawaited(run()),
      // The reader stops asking and the JS signal stops the model.
      onCancel: abort.abort,
    );
    return out.stream;
  }

  @override
  Future<void> unload() async {
    _base.callMethod<JSAny?>('destroy'.toJS);
  }
}

/// A JS error's own sentence, not `[object Object]`.
String _text(Object err) {
  try {
    final message = (err as JSObject)['message'];
    if (message.isA<JSString>()) return (message as JSString).toDart;
  } catch (_) {
    /* not a JS object */
  }
  return '$err';
}

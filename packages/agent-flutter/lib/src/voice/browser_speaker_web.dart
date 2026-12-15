// The Web Speech API's synthesis (`speechSynthesis`, `SpeechSynthesisUtterance`) behind the
// device engine's seam: what agent-web-ui's `createBrowserSpeaker` reads with. A local voice
// works offline; an online one sends the text to the browser's maker. No package:
// `dart:js_interop` only.

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'speak.dart';

/// The browser's speech synthesis, or null when this browser has none.
DeviceSpeechEngine? browserSpeechEngine() => browserSpeechEngineIn(globalContext);

/// [browserSpeechEngine] over a given global object (tests give their own).
DeviceSpeechEngine? browserSpeechEngineIn(JSObject scope) {
  final synth = scope['speechSynthesis'];
  final ctor = scope['SpeechSynthesisUtterance'];
  if (!synth.isA<JSObject>() || !ctor.isA<JSFunction>()) return null;
  return _BrowserSpeech(synth as JSObject, ctor as JSFunction);
}

String? _string(JSAny? value) => value.isA<JSString>() ? (value as JSString).toDart : null;

class _BrowserSpeech implements DeviceSpeechEngine {
  _BrowserSpeech(this._synth, this._ctor);
  final JSObject _synth;
  final JSFunction _ctor;
  final _byId = <String, JSObject>{};

  List<SpeechVoice> _read() {
    final list = _synth.callMethod<JSAny?>('getVoices'.toJS);
    if (!list.isA<JSArray>()) return const [];
    final out = <SpeechVoice>[];
    for (final v in (list as JSArray<JSAny?>).toDart) {
      if (!v.isA<JSObject>()) continue;
      final o = v as JSObject;
      final id = _string(o['voiceURI']) ?? '';
      if (id.isEmpty) continue;
      _byId[id] = o;
      out.add(
        SpeechVoice(
          id: id,
          name: _string(o['name']) ?? id,
          lang: _string(o['lang']) ?? '',
          localService: (o['localService'] as JSBoolean?)?.toDart,
          isDefault: (o['default'] as JSBoolean?)?.toDart ?? false,
        ),
      );
    }
    return out;
  }

  @override
  Future<List<SpeechVoice>> voices() async {
    final now = _read();
    if (now.isNotEmpty) return now;
    // Chrome loads its voices after the page: wait for `voiceschanged`, a moment at most.
    final ready = Completer<void>();
    _synth['onvoiceschanged'] = (() {
      if (!ready.isCompleted) ready.complete();
    }).toJS;
    await ready.future.timeout(const Duration(milliseconds: 800), onTimeout: () {});
    return _read();
  }

  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) {
    final done = Completer<void>();
    final u = _ctor.callAsConstructor<JSObject>(text.toJS);
    u['lang'] = (voice?.lang ?? lang ?? '').toJS;
    final v = voice == null ? null : _byId[voice.id];
    if (v != null) u['voice'] = v;
    u['rate'] = rate.toJS;
    u['onstart'] = ((JSAny? _) => onStart?.call()).toJS;
    u['onend'] = ((JSAny? _) {
      if (!done.isCompleted) done.complete();
    }).toJS;
    u['onerror'] = ((JSObject event) {
      if (done.isCompleted) return;
      final error = _string(event['error']);
      // `interrupted` / `canceled`: this reading was stopped (by us, or by another one).
      if (error == 'interrupted' || error == 'canceled') {
        done.complete();
      } else {
        done.completeError(SpeechOutputError(error ?? 'synthesis-failed'));
      }
    }).toJS;
    _synth.callMethod<JSAny?>('speak'.toJS, u);
    return done.future;
  }

  @override
  void cancel() => _synth.callMethod<JSAny?>('cancel'.toJS);

  @override
  bool pause() {
    _synth.callMethod<JSAny?>('pause'.toJS);
    return true;
  }

  @override
  void resume() => _synth.callMethod<JSAny?>('resume'.toJS);
}

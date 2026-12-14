// The Web Speech API (`SpeechRecognition`, prefixed in Chrome and Safari) behind the recognizer
// seam: what the React package's `useSpeechToText` uses by default. Chrome sends the audio to its
// own recognition service. No package: `dart:js_interop` only.

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'speech_types.dart';

/// A factory of the browser's recognizer, or null when this browser has none.
SpeechRecognizerLike Function()? browserRecognizer() => browserRecognizerIn(globalContext);

/// [browserRecognizer] over a given global object (tests give their own).
SpeechRecognizerLike Function()? browserRecognizerIn(JSObject scope) {
  final ctor = _function(scope['SpeechRecognition']) ?? _function(scope['webkitSpeechRecognition']);
  if (ctor == null) return null;
  return () => _BrowserRecognizer(ctor.callAsConstructor<JSObject>());
}

JSFunction? _function(JSAny? value) => value.isA<JSFunction>() ? value as JSFunction : null;

String? _string(JSAny? value) => value.isA<JSString>() ? (value as JSString).toDart : null;

class _BrowserRecognizer extends SpeechRecognizerLike {
  _BrowserRecognizer(this._rec) {
    _rec['onresult'] = ((JSObject ev) {
      final list = ev['results'];
      if (!list.isA<JSObject>()) return;
      final results = list as JSObject;
      final length = (results['length'] as JSNumber?)?.toDartInt ?? 0;
      final from = (ev['resultIndex'] as JSNumber?)?.toDartInt ?? 0;
      final out = <SpeechResultLike>[];
      for (var i = 0; i < length; i += 1) {
        final r = results[i.toString()];
        if (!r.isA<JSObject>()) {
          out.add(const SpeechResultLike('', isFinal: false));
          continue;
        }
        final result = r as JSObject;
        final first = result['0'];
        out.add(
          SpeechResultLike(
            first.isA<JSObject>() ? (_string((first as JSObject)['transcript']) ?? '') : '',
            isFinal: (result['isFinal'] as JSBoolean?)?.toDart ?? false,
          ),
        );
      }
      onresult?.call(SpeechResultEventLike(resultIndex: from, results: out));
    }).toJS;
    _rec['onerror'] = ((JSObject ev) {
      onerror?.call(SpeechErrorLike(error: _string(ev['error']), message: _string(ev['message'])));
    }).toJS;
    _rec['onend'] = (() {
      onend?.call();
    }).toJS;
  }

  final JSObject _rec;

  @override
  void start() {
    _rec['lang'] = lang.toJS;
    _rec['continuous'] = continuous.toJS;
    _rec['interimResults'] = interimResults.toJS;
    _rec.callMethod<JSAny?>('start'.toJS);
  }

  @override
  void stop() => _rec.callMethod<JSAny?>('stop'.toJS);

  @override
  void abort() {
    if (_function(_rec['abort']) != null) _rec.callMethod<JSAny?>('abort'.toJS);
  }
}

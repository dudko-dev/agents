// The browser's speech recognition behind the recognizer seam, in Chrome: a stand-in for the Web
// Speech API's constructor (headless Chrome has no speech service to talk to), driven as the
// browser drives the real one - the same properties, methods and event shapes.

@TestOn('browser')
library;

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/voice/browser_recognizer_web.dart' show browserRecognizerIn;
import 'package:flutter_test/flutter_test.dart';

@JS('eval')
external JSAny? _eval(String code);

/// A scope with a recognizer class under [name]; every instance is kept in `made`.
JSObject scopeWith(String name) =>
    _eval('''(() => {
      const made = [];
      class Rec {
        constructor() { this.calls = []; made.push(this); }
        start() { this.calls.push('start:' + this.lang + ':' + this.continuous + ':' + this.interimResults); }
        stop() { this.calls.push('stop'); }
        abort() { this.calls.push('abort'); }
      }
      return { $name: Rec, made };
    })()''')
        as JSObject;

JSObject lastOf(JSObject scope) {
  final made = scope['made'] as JSArray<JSObject>;
  return made.toDart.last;
}

List<String> callsOf(JSObject rec) => [
  for (final c in (rec['calls'] as JSArray<JSString>).toDart) c.toDart,
];

void main() {
  test('no constructor in the browser: no recognizer, so no mic is drawn', () {
    expect(browserRecognizerIn(_eval('({})') as JSObject), isNull);
    expect(browserRecognizerIn(_eval('({ SpeechRecognition: 1 })') as JSObject), isNull);
  });

  for (final name in ['SpeechRecognition', 'webkitSpeechRecognition']) {
    test('$name: nothing is built until asked; then it is driven as the Web Speech API', () {
      final scope = scopeWith(name);
      final factory = browserRecognizerIn(scope);
      expect(factory, isNotNull);
      expect((scope['made'] as JSArray).toDart, isEmpty, reason: 'looking is not asking');

      final heard = <String>[];
      final stt = SpeechToTextController(
        lang: 'de-DE',
        createRecognizer: factory,
        onFinal: heard.add,
      );
      addTearDown(stt.dispose);
      stt.start();
      final rec = lastOf(scope);
      expect(callsOf(rec), ['start:de-DE:true:true']);
      expect(stt.listening, isTrue);

      // A result event as the browser gives it: an array-like of array-likes.
      (rec['onresult'] as JSFunction).callAsFunction(
        rec,
        _eval('''({ resultIndex: 0, results: [
          Object.assign([{ transcript: ' guten Tag ' }], { isFinal: true }),
          Object.assign([{ transcript: 'wie geht' }], { isFinal: false }),
        ] })'''),
      );
      expect(heard, ['guten Tag']);
      expect(stt.interim, 'wie geht');

      (rec['onerror'] as JSFunction).callAsFunction(
        rec,
        _eval("({ error: 'not-allowed', message: '' })"),
      );
      expect(stt.error, 'not-allowed');

      stt.stop();
      expect(callsOf(rec).last, 'stop');
      expect(stt.finishing, isTrue);
      (rec['onend'] as JSFunction).callAsFunction(rec);
      expect(stt.listening, isFalse);
      expect(stt.finishing, isFalse);
    });
  }

  test('guard: dispose aborts the browser\'s recognizer - the microphone is let go', () {
    final scope = scopeWith('SpeechRecognition');
    final stt = SpeechToTextController(createRecognizer: browserRecognizerIn(scope))..start();
    stt.dispose();
    expect(callsOf(lastOf(scope)).last, 'abort');
  });

  test('the standard name wins over the prefixed one', () {
    final scope =
        _eval('''(() => {
          const made = [];
          class A { constructor() { made.push('standard') } start() {} stop() {} }
          class B { constructor() { made.push('prefixed') } start() {} stop() {} }
          return { SpeechRecognition: A, webkitSpeechRecognition: B, made };
        })()''')
            as JSObject;
    browserRecognizerIn(scope)!().start();
    expect([for (final s in (scope['made'] as JSArray<JSString>).toDart) s.toDart], ['standard']);
  });

  test('this browser: the default is whatever it has, and asking builds nothing', () {
    final has =
        globalContext['SpeechRecognition'].isA<JSFunction>() ||
        globalContext['webkitSpeechRecognition'].isA<JSFunction>();
    expect(browserRecognizer() != null, has);
    expect(SpeechToTextController().supported, has);
  });
}

// The page's WebSocket behind the Gemini Live transport, in Chrome: a stand-in for the constructor,
// driven as the browser drives the real one, and the real one with nobody at the other end.

@TestOn('browser')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:dudko_agent_flutter/src/voice/session/gemini_live_socket.dart';
import 'package:flutter_test/flutter_test.dart';

@JS('eval')
external JSAny? _eval(String code);

void main() {
  test('it is driven as the page’s WebSocket, and says nothing once it is closed', () {
    final real = globalContext['WebSocket'];
    addTearDown(() => globalContext['WebSocket'] = real);
    final made =
        _eval('''(() => {
      const made = [];
      globalThis.WebSocket = class {
        constructor(url) { this.url = url; this.calls = []; made.push(this); }
        send(data) { this.calls.push('send:' + data); }
        close(code) { this.calls.push('close:' + code); }
        message(data) { this.onmessage?.({ data }); }
        bytes(text) { this.message(new TextEncoder().encode(text).buffer); }
        say(name, event) { this['on' + name]?.(event); }
      };
      return made;
    })()''')!
            as JSArray<JSObject>;
    final heard = <Object>[];
    final socket = openGeminiLiveSocket(
      'wss://live.test/?key=the-key',
      onOpen: () => heard.add('open'),
      onMessage: (data) => heard.add(data is String ? data : utf8.decode(data as List<int>)),
      onClose: (code, reason) => heard.add((code, reason)),
    );
    final one = made.toDart.single;
    expect((one['url']! as JSString).toDart, 'wss://live.test/?key=the-key');
    expect((one['binaryType']! as JSString).toDart, 'arraybuffer');

    void say(String name, String event) => one.callMethod('say'.toJS, name.toJS, _eval('($event)'));
    say('open', '{}');
    one.callMethod('bytes'.toJS, '{"a":1}'.toJS);
    one.callMethod('message'.toJS, 'text'.toJS);
    one.callMethod('message'.toJS, 7.toJS);
    say('close', "{ code: 1011, reason: 'busy' }");
    expect(heard, ['open', '{"a":1}', 'text', (1011, 'busy')]);

    socket
      ..send('hello')
      ..close(1000);
    say('open', '{}');
    say('close', "{ code: 1000, reason: '' }");
    one.callMethod('message'.toJS, 'late'.toJS);
    expect(heard, hasLength(4));
    expect(
      [for (final c in (one['calls']! as JSArray<JSString>).toDart) c.toDart],
      ['send:hello', 'close:1000'],
    );
  });

  test('a connection that cannot be made is a close with no reason', () async {
    final closed = Completer<(int, String)>();
    openGeminiLiveSocket(
      'ws://127.0.0.1:9/?key=the-key',
      onOpen: () => fail('opened'),
      onMessage: (_) => fail('heard'),
      onClose: (code, reason) => closed.complete((code, reason)),
    );
    expect(await closed.future, (1006, ''));
  });
}

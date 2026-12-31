// `dart:io`'s WebSocket behind the Gemini Live transport, against a server of the test's. The
// `guard:` tests are mutation-checked: what a socket throws quotes its address, and the address has
// the credential.
@TestOn('vm')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/src/voice/session/gemini_live_connection.dart';
import 'package:dudko_agent_flutter/src/voice/session/gemini_live_socket.dart';
import 'package:flutter_test/flutter_test.dart';

class Server {
  Server._(this._http) {
    _http.listen((request) async {
      paths.add('${request.uri}');
      final socket = await WebSocketTransformer.upgrade(request);
      connected.complete(socket);
    });
  }
  static Future<Server> start() async {
    final server = Server._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0));
    addTearDown(() => server._http.close(force: true));
    return server;
  }

  final HttpServer _http;
  final paths = <String>[];
  final connected = Completer<WebSocket>();
  String get url => 'ws://127.0.0.1:${_http.port}/live?key=the-key';
}

class Heard {
  final opened = Completer<void>();
  final messages = StreamController<Object>();
  final closed = Completer<(int, String)>();
  var opens = 0;
  GeminiLiveSocket connect(String url) => openGeminiLiveSocket(
    url,
    onOpen: () {
      opens++;
      opened.complete();
    },
    onMessage: messages.add,
    onClose: (code, reason) => closed.complete((code, reason)),
  );
}

void main() {
  test('messages go both ways, and the server’s close is told with its reason', () async {
    final server = await Server.start();
    final heard = Heard();
    final socket = heard.connect(server.url);
    expect(heard.opens, 0, reason: 'nothing is called before it returns');
    await heard.opened.future;
    final other = await server.connected.future;
    expect(server.paths, ['/live?key=the-key']);
    socket.send('{"setup":{}}');
    final incoming = StreamIterator<Object>(heard.messages.stream);
    final received = StreamIterator<dynamic>(other);
    expect(await received.moveNext(), isTrue);
    expect(received.current, '{"setup":{}}');
    other
      ..add(utf8.encode('{"setupComplete":{}}'))
      ..add('text');
    expect(await incoming.moveNext(), isTrue);
    expect(utf8.decode(incoming.current as List<int>), '{"setupComplete":{}}');
    expect(await incoming.moveNext(), isTrue);
    expect(incoming.current, 'text');
    unawaited(other.close(4001, 'quota'));
    expect(await heard.closed.future, (4001, 'quota'));
  });

  test('close while it connects closes what was made, and nothing is opened', () async {
    final server = await Server.start();
    final heard = Heard();
    heard.connect(server.url).close(1000);
    final other = await server.connected.future;
    await other.drain<void>();
    expect(other.closeCode, 1000);
    expect(heard.opens, 0);
  });

  test(
    'guard: a connection that cannot be made is a close without a word of the address',
    () async {
      final gone = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final port = gone.port;
      await gone.close();
      for (final url in ['ws://127.0.0.1:$port/live?key=the-key', 'ws://[/live?key=the-key']) {
        final said = <Object>[];
        final heard = Heard();
        await runZonedGuarded(() async {
          heard.connect(url);
          expect(await heard.closed.future, (1006, ''));
        }, (error, _) => said.add(error));
        expect(said, isEmpty, reason: 'nor is it thrown to nobody');
      }
    },
  );

  test('guard: through the connection, neither the key nor the address is in the error', () async {
    final closed = Completer<Object>();
    LiveConnection(
      LiveConnectionDeps(
        credentials: () async => const GeminiLiveCredential.apiKey('the-secret-key'),
        connect: (url, {required onOpen, required onMessage, required onClose}) =>
            openGeminiLiveSocket(
              'ws://[/${Uri.parse(url).query}',
              onOpen: onOpen,
              onMessage: onMessage,
              onClose: onClose,
            ),
        setTimer: (run, ms) => Timer(Duration(milliseconds: ms.round()), run).cancel,
      ),
      const {},
      ready: () {},
      message: (_) {},
      closed: (error, {required ready}) => closed.complete(error),
    );
    expect('${await closed.future}', 'GeminiLiveError: Gemini Live closed the connection (1006)');
  });
}

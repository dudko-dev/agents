import 'dart:async';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' hide Json;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'helpers/voice_chat.dart' hide Json;
import 'remote_controller_test.dart' show Gateway;

void main() {
  for (final ctx in [true, false])
  test('remote ctx=$ctx', () async {
    final gw = Gateway();
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: gw.client,
      newMessageId: () => 'm${gw.posts.length}',
      pageContextOptions: ctx ? PageContextOptions(extra: () => {'screen': 'Orders'}) : null,
    );
    addTearDown(c.dispose);
    final v = Chained(c);
    await v.voice.start();
    await v.say('send the report to Bob');
    for (var i = 0; i < 30; i++) await turn();
    print('ctx=$ctx spoken=${v.spoken} posts=${[for (final p in gw.posts) '${p.path} ${p.body}']} running=${c.value.isRunning}');
    v.voice.stop();
  });
}

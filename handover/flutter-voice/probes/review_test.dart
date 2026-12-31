import 'dart:async';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' hide Json;
import 'package:flutter_test/flutter_test.dart';
import 'helpers/voice_chat.dart' hide Json;

void main() {
  for (final ctx in [true, false]) for (final how in ["load", "reset", "stop", "dispose", "second"])
  test('leave $how ctx=$ctx', () async {
    final memory = MemoryStore();
    final persistence = MemoryStore();
    final events = <String>[];
    final m = scripted();
    final c = LocalAgentController(
      AgentConfig(model: m, toolMode: 'native', memory: memory, sessionId: 'first'),
      pageContextOptions: !ctx ? null : PageContextOptions(extra: () => {'screen': 'Orders'}),
      onRunEvent: (e, i) => events.add('${e.toJson()['type']} ${i.sessionId}'),
      onRunEnd: (i) => events.add('END ${i.sessionId}'),
    );
    await until(() => c.value.isReady, 'ready');
    final run = c.run('secret of first');
    print('running at once ${c.value.isRunning}');
    if (how == 'load') c.loadChat('other', messages: []);
    if (how == 'reset') c.reset();
    if (how == 'stop') c.stop();
    if (how == 'dispose') c.dispose();
    Future<Object?>? second;
    if (how != 'dispose') second = c.run('new chat goal');
    final r = await run;
    final r2 = await second;
    for (var i = 0; i < 20; i++) await turn();
    print("$how ctx=$ctx r="); print('r=${r?.stopped} second=$r2 calls=${m.calls.length} events=$events');
    for (final s in ['first', 'other']) print('  mem $s: ${[for (final x in await memory.load(s)) '${x.role}: ${x.content}']}');
    if (how != 'dispose') print('  view ${c.value.sessionId} msgs=${[for (final x in c.value.messages) x.content]} undel=${c.value.undelivered} running=${c.value.isRunning}');
    if (how != 'dispose') c.dispose();
  });
}

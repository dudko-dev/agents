// A vault that refuses (a locked keychain): the list of MCP servers in memory stays the list that
// is stored, the reason is the server's error, and the next try works.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

class _Vault extends MemoryVaultForTests {
  bool refuseDelete = false;

  /// The id whose write is refused.
  String? refuseWrite;

  @override
  Future<void> deleteSecret(String id) async {
    if (refuseDelete) throw StateError('the keychain is locked');
    await super.deleteSecret(id);
  }

  @override
  Future<void> setSecret(String id, String value) async {
    if (id == refuseWrite) throw StateError('the keychain is locked');
    await super.setSecret(id, value);
  }
}

// Off, so nothing is asked of the network.
const _spec = McpServerSpec(
  name: 'docs',
  url: 'https://docs.example/mcp',
  auth: McpAuthKind.headers,
  enabled: false,
);
const _headers = {'Authorization': 'Bearer secret'};

void main() {
  late _Vault vault;
  McpServers make() {
    final m = McpServers(vault: vault, redirectUrl: 'dudkoagent://oauth');
    addTearDown(m.dispose);
    return m;
  }

  /// The names a new start finds.
  Future<List<String>> stored() async {
    final m = make();
    await m.load();
    return [for (final s in m.servers) s.spec.name];
  }

  setUp(() => vault = _Vault());

  test(
    'a server that could not be removed stays, with the reason, and goes at the next try',
    () async {
      final m = make();
      await m.add(_spec, headers: _headers);
      vault.refuseDelete = true;
      await expectLater(m.remove('docs'), throwsStateError);
      expect(m.server('docs')!.error, contains('the keychain is locked'));
      expect([for (final s in m.servers) s.spec.name], await stored());
      vault.refuseDelete = false;
      await m.remove('docs');
      expect(m.servers, isEmpty);
      expect(await stored(), isEmpty);
      expect(vault.raw.values.join(), isNot(contains('secret')));
    },
  );

  test('a list that could not be written: a removal is not half done on the screen', () async {
    final m = make();
    await m.add(_spec);
    vault.refuseWrite = vault.raw.keys.single;
    await expectLater(m.remove('docs'), throwsStateError);
    expect([for (final s in m.servers) s.spec.name], ['docs']);
    expect(await stored(), ['docs']);
  });

  test('a server that could not be saved is not in the list, nor are its headers kept', () async {
    final m = make();
    await m.add(_spec);
    final list = vault.raw.keys.single;
    await m.remove('docs');
    vault.refuseWrite = list;
    await expectLater(m.add(_spec, headers: _headers), throwsStateError);
    expect(m.servers, isEmpty);
    expect(vault.raw.values.join(), isNot(contains('secret')));
  });

  test('a switch that could not be saved goes back', () async {
    final m = make();
    await m.add(_spec);
    vault.refuseWrite = vault.raw.keys.single;
    await expectLater(m.setEnabled('docs', true), throwsStateError);
    expect(m.server('docs')!.spec.enabled, isFalse);
    expect(m.server('docs')!.error, contains('the keychain is locked'));
  });

  testWidgets('the panel says why a server was not removed', (tester) async {
    tester.view.physicalSize = const Size(390, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final m = make();
    await m.add(_spec);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: McpServersPanel(servers: m)),
      ),
    );
    // Asked first, each time.
    Future<void> remove() async {
      await tester.tap(find.text('Remove this server'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('mcp-remove-yes')));
      await tester.pumpAndSettle();
    }

    vault.refuseDelete = true;
    await remove();
    expect(tester.takeException(), isNull);
    expect(find.textContaining('the keychain is locked'), findsOneWidget);
    vault.refuseDelete = false;
    await remove();
    expect(find.text('docs'), findsNothing);
  });
}

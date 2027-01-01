// The permissions of a server's tools on the servers screen (`McpServersPanel`): what may destroy
// data is warned before it is allowed for good, and a removal is asked about.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/widgets/select.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

/// The least of a 2025 MCP server: the tools in [tools], listed on each connection.
class FakeMcp {
  FakeMcp(this.tools);
  List<Map<String, Object?>> tools;

  late final client = MockClient((req) async {
    if (req.method == 'DELETE') return http.Response('', 200);
    if (req.method != 'POST') return http.Response('', 405);
    final message = jsonDecode(req.body) as Map;
    if (message['id'] == null) return http.Response('', 202);
    return http.Response(
      jsonEncode({
        'jsonrpc': '2.0',
        'id': message['id'],
        'result': message['method'] == 'initialize'
            ? {
                'protocolVersion': '2025-06-18',
                'capabilities': {'tools': <String, Object?>{}},
                'serverInfo': {'name': 'fake', 'version': '1'},
              }
            : {'tools': tools},
      }),
      200,
      headers: {'content-type': 'application/json'},
    );
  });
}

/// A tool as a listing says it.
Map<String, Object?> toolOf(String name, {bool? readOnly, bool? destructive}) => {
  'name': name,
  'inputSchema': {'type': 'object'},
  'annotations': {'readOnlyHint': ?readOnly, 'destructiveHint': ?destructive},
};

/// A server `files` connected to [fake].
Future<McpServers> connected(WidgetTester tester, FakeMcp fake, {bool apps = false}) async {
  final servers = McpServers(
    vault: MemoryVaultForTests(),
    redirectUrl: 'dudkoagent://oauth',
    httpClient: fake.client,
  );
  addTearDown(servers.dispose);
  await tester.runAsync(
    () => servers.add(McpServerSpec(name: 'files', url: 'https://mcp.example/mcp', apps: apps)),
  );
  expect(servers.server('files')!.status, McpServerStatus.connected);
  return servers;
}

Future<void> pumpPanel(
  WidgetTester tester,
  McpServers servers, {
  double width = 400,
  ToolApprovalMode? mode,
}) async {
  tester.view.physicalSize = Size(width, 1200) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: McpServersPanel(servers: servers, approvalMode: mode),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> press(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

/// The tool's permission select: [words] chosen in it.
Future<void> permit(WidgetTester tester, String key, String words) async {
  await press(tester, find.byKey(ValueKey('mcp-permission-$key')));
  // The menu's item, not a box that shows the same words.
  await press(tester, find.widgetWithText(ChatMenuItem, words));
}

Map<String, ToolPermission> rules(McpServers servers) =>
    servers.server('files')!.spec.toolPermissions;

void main() {
  testWidgets('guard: "Always allow" on a tool that may destroy data is warned, and kept only '
      'on the second press', (tester) async {
    final servers = await connected(
      tester,
      FakeMcp([toolOf('wipe'), toolOf('look', readOnly: true), toolOf('note', destructive: false)]),
    );
    await pumpPanel(tester, servers);
    await press(tester, find.text('3 tools'));
    const warning =
        'This tool may delete or change data on the server. With “Always allow” it runs '
        'without asking, in every mode.';

    await permit(tester, 'files__wipe', 'Always allow');
    expect(find.text(warning), findsOneWidget);
    expect(rules(servers), isEmpty);
    // The box shows what is being asked about.
    final box = find.byKey(const ValueKey('mcp-permission-files__wipe'));
    expect(tester.widget<ChatSelect<String>>(box).value, 'allow');
    await press(tester, find.text('Cancel'));
    expect(find.text(warning), findsNothing);
    expect(rules(servers), isEmpty);

    await permit(tester, 'files__wipe', 'Always allow');
    await press(tester, find.text('Allow anyway'));
    expect(find.text(warning), findsNothing);
    expect(rules(servers), {'files__wipe': ToolPermission.allow});

    // Asking and blocking need no warning, nor does allowing what destroys nothing.
    await permit(tester, 'files__wipe', 'Always ask');
    expect(rules(servers), {'files__wipe': ToolPermission.ask});
    await permit(tester, 'files__look', 'Always allow');
    await permit(tester, 'files__note', 'Always allow');
    expect(find.text(warning), findsNothing);
    expect(rules(servers), {
      'files__wipe': ToolPermission.ask,
      'files__look': ToolPermission.allow,
      'files__note': ToolPermission.allow,
    });
  });

  testWidgets('removing a server asks first, by the panel or the host', (tester) async {
    final servers = await connected(tester, FakeMcp([toolOf('look')]));
    await pumpPanel(tester, servers);
    final remove = find.text('Remove this server');
    await press(tester, remove);
    expect(
      find.text('Remove files from this device, with its headers and sign-in?'),
      findsOneWidget,
    );
    await press(tester, find.text('Cancel'));
    expect(servers.server('files'), isNotNull);

    // The host's own question instead of the panel's.
    final asked = <String>[];
    var answer = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: McpServersPanel(
            servers: servers,
            confirmRemove: (_, server) async {
              asked.add(server.name);
              return answer;
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await press(tester, remove);
    expect(asked, ['files']);
    expect(find.byKey(const ValueKey('mcp-remove')), findsNothing);
    expect(servers.server('files'), isNotNull);
    answer = true;
    await press(tester, remove);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    expect(servers.server('files'), isNull);
  });

  testWidgets('what closes a server\'s connection asks the host first, what opens it does not', (
    tester,
  ) async {
    final servers = await connected(tester, FakeMcp([toolOf('look')]));
    final asked = <String>[];
    var answer = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: McpServersPanel(
              servers: servers,
              offerApps: true,
              scrolls: false,
              confirmClose: (_, server) async {
                asked.add(server.name);
                return answer;
              },
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    Future<void> flip(String key) async {
      await press(tester, find.byKey(ValueKey(key)));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pumpAndSettle();
    }

    McpServerSpec spec() => servers.server('files')!.spec;
    // Refused: nothing changes.
    await flip('mcp-enabled-files');
    expect(asked, ['files']);
    expect(spec().enabled, isTrue);
    // Allowed: made. Turned on again: not asked.
    answer = true;
    await flip('mcp-enabled-files');
    expect(spec().enabled, isFalse);
    await flip('mcp-enabled-files');
    expect((asked.length, spec().enabled), (2, true));
    // Its apps, on then off: only off is asked.
    await flip('mcp-apps-files');
    expect((asked.length, spec().apps), (2, true));
    await flip('mcp-apps-files');
    expect((asked.length, spec().apps), (3, false));
  });

  testWidgets('a tool for the server\'s app only is marked, and has its permission', (
    tester,
  ) async {
    final servers = await connected(
      tester,
      FakeMcp([
        toolOf('look', readOnly: true),
        {
          ...toolOf('paint', readOnly: true),
          '_meta': {
            'ui': {
              'resourceUri': 'ui://files/paint',
              'visibility': ['app'],
            },
          },
        },
      ]),
      apps: true,
    );
    await pumpPanel(tester, servers);
    await press(tester, find.text('2 tools'));
    final paint = find.byWidgetPredicate(
      (w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('mcp-row-'),
    );
    expect(paint, findsNWidgets(2));
    expect(find.text('for the app only'), findsOneWidget);
    await permit(tester, 'files__paint', 'Never');
    expect(rules(servers), {'files__paint': ToolPermission.deny});
  });

  testWidgets('guard: a group "Always allow" over tools that may destroy data says how many '
      'first', (tester) async {
    final servers = await connected(
      tester,
      FakeMcp([
        toolOf('wipe'),
        toolOf('drop', destructive: true),
        toolOf('note', destructive: false),
        toolOf('look', readOnly: true),
      ]),
    );
    await pumpPanel(tester, servers);
    await press(tester, find.text('4 tools'));
    expect(find.text('All tools · 4'), findsOneWidget);
    expect(find.text('Changes or deletes data · 3'), findsOneWidget);
    expect(find.text('Read-only · 1'), findsOneWidget);
    expect(find.text('Interactive · 1'), findsNothing);
    final warning = find.textContaining('Tools here that may delete or change data on the server:');

    await permit(tester, 'group-write', 'Always allow');
    expect(find.textContaining('on the server: 2.'), findsOneWidget);
    expect(rules(servers), isEmpty);
    await press(tester, find.text('Cancel'));
    expect(warning, findsNothing);
    await permit(tester, 'group-write', 'Always allow');
    await press(tester, find.text('Allow anyway'));
    expect(rules(servers), {
      'files__wipe': ToolPermission.allow,
      'files__drop': ToolPermission.allow,
      'files__note': ToolPermission.allow,
    });

    // One tool changed on its own: its group is "Custom", with how many hold each choice.
    await permit(tester, 'files__drop', 'Never');
    final group = find.byKey(const ValueKey('mcp-permission-group-write'));
    expect(find.descendant(of: group, matching: find.text('Custom')), findsOneWidget);
    expect(find.text('Always allow: 2 · Never: 1'), findsOneWidget);

    // Nothing that destroys in the read-only group: no question. "All tools" sets every one.
    await permit(tester, 'group-read', 'Always allow');
    expect(warning, findsNothing);
    expect(rules(servers)['files__look'], ToolPermission.allow);
    await permit(tester, 'group-all', 'Always ask');
    expect(rules(servers).values.toSet(), {ToolPermission.ask});
    expect(rules(servers), hasLength(4));
    await permit(tester, 'group-all', 'As the consent mode says');
    expect(rules(servers), isEmpty);
  });

  testWidgets('a long list has a name filter; a group\'s choice still covers all of it', (
    tester,
  ) async {
    final servers = await connected(
      tester,
      FakeMcp([
        for (var i = 0; i < 21; i++) toolOf('read_$i', readOnly: true),
        toolOf('write_note', destructive: false),
      ]),
    );
    await pumpPanel(tester, servers);
    await press(tester, find.text('22 tools'));
    Finder row(String name) => find.byKey(ValueKey('mcp-row-files__$name'));
    // More than 15: its rows are not drawn until opened.
    expect(row('read_0'), findsNothing);
    expect(row('write_note'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('mcp-filter')), 'READ_2');
    await tester.pumpAndSettle();
    expect(find.text('Matching: 2 of 21'), findsOneWidget);
    expect(row('read_2'), findsOneWidget);
    expect(row('read_20'), findsOneWidget);
    expect(row('read_0'), findsNothing);
    expect(row('write_note'), findsNothing);
    await permit(tester, 'group-read', 'Never');
    expect(rules(servers), hasLength(21));
  });

  testWidgets('guard: a tool that is gone loses its "Always allow", and keeps "Ask" and '
      '"Never", which can be forgotten', (tester) async {
    final fake = FakeMcp([toolOf('look'), toolOf('send'), toolOf('wipe')]);
    final servers = await connected(tester, fake);
    await tester.runAsync(
      () => servers.setToolPermissions('files', {
        'files__look': ToolPermission.allow,
        'files__send': ToolPermission.allow,
        'files__wipe': ToolPermission.deny,
      }),
    );
    fake.tools = [toolOf('look')];
    await tester.runAsync(() => servers.refresh('files'));
    expect(rules(servers), {
      'files__look': ToolPermission.allow,
      'files__wipe': ToolPermission.deny,
    });
    // A tool of that name listed again starts as the consent mode says.
    fake.tools = [toolOf('look'), toolOf('send')];
    await tester.runAsync(() => servers.refresh('files'));
    expect(rules(servers).containsKey('files__send'), isFalse);

    await pumpPanel(tester, servers);
    await press(tester, find.text('2 tools'));
    expect(
      find.textContaining('Tools the server does not list now that keep a permission: 1.'),
      findsOneWidget,
    );
    await press(tester, find.text('Forget them'));
    expect(rules(servers), {'files__look': ToolPermission.allow});
    expect(find.text('Forget them'), findsNothing);
  });

  testWidgets('with the chat\'s mode, each tool and group says what happens now; a tool with an '
      'interface is marked, and it is said when apps are off', (tester) async {
    final fake = FakeMcp([
      toolOf('look', readOnly: true),
      toolOf('send'),
      toolOf('wipe'),
      {
        ...toolOf('show', readOnly: true),
        '_meta': {
          'ui': {'resourceUri': 'ui://files/show'},
        },
      },
    ]);
    final servers = await connected(tester, fake);
    await pumpPanel(tester, servers);
    await press(tester, find.text('4 tools'));
    expect(find.textContaining('Now, for'), findsNothing);
    expect(find.text('has an interface'), findsOneWidget);
    expect(find.text('Its interface is not shown: apps are off for this server.'), findsOneWidget);

    String now(String of) => tester.widget<Text>(find.byKey(ValueKey('mcp-now-$of'))).data!;
    await pumpPanel(tester, servers, mode: ToolApprovalMode.askWrites);
    expect(now('files__look'), 'Now, for the assistant: runs without asking');
    expect(now('files__send'), 'Now, for the assistant: asks you first');
    expect(now('group-write'), 'Now, for the assistant: asks you first');
    expect(now('group-all'), 'Now, for the assistant: runs without asking (2), asks you first (2)');

    // The person's rule is over the mode; a group of two choices counts them instead.
    await tester.runAsync(
      () => servers.setToolPermission('files', 'files__wipe', ToolPermission.deny),
    );
    await tester.pumpAndSettle();
    expect(now('files__wipe'), 'Now, for the assistant: blocked');
    expect(find.byKey(const ValueKey('mcp-now-group-write')), findsNothing);
    await pumpPanel(tester, servers, mode: ToolApprovalMode.autopilot);
    expect(now('files__send'), 'Now, for the assistant: runs without asking');
    expect(now('files__wipe'), 'Now, for the assistant: blocked');
    await pumpPanel(tester, servers, mode: ToolApprovalMode.readOnly);
    expect(now('files__send'), 'Now, for the assistant: blocked');
    expect(now('files__look'), 'Now, for the assistant: runs without asking');
  });

  testWidgets('a tool for the app alone says what happens to its app\'s call', (tester) async {
    final fake = FakeMcp([
      {
        ...toolOf('pick'),
        '_meta': {
          'ui': {
            'resourceUri': 'ui://files/pick',
            'visibility': ['app'],
          },
        },
      },
    ]);
    final servers = await connected(tester, fake, apps: true);
    await pumpPanel(tester, servers, mode: ToolApprovalMode.askAll);
    await press(tester, find.text('1 tool'));
    expect(
      tester.widget<Text>(find.byKey(const ValueKey('mcp-now-files__pick'))).data,
      'Now, for its app: asks you first',
    );
    // Apps are on: nothing to say of them.
    expect(find.textContaining('apps are off'), findsNothing);
  });

  testWidgets('guard: a rule filed under a tool\'s own name moves to the key it is mounted by, '
      'added or read from the vault; two that meet take the stricter', (tester) async {
    final fake = FakeMcp([toolOf('read.all'), toolOf('list (x)')]);
    final vault = MemoryVaultForTests();
    final servers = McpServers(
      vault: vault,
      redirectUrl: 'dudkoagent://oauth',
      httpClient: fake.client,
    );
    addTearDown(servers.dispose);
    await tester.runAsync(
      () => servers.add(
        McpServerSpec(
          name: 'files',
          url: 'https://mcp.example/mcp',
          toolPermissions: const {
            'files__read.all': ToolPermission.deny,
            'files__list__x_': ToolPermission.allow,
            'files__list (x)': ToolPermission.ask,
            'files__old*': ToolPermission.ask,
          },
        ),
      ),
    );
    final moved = {
      'files__read_all': ToolPermission.deny,
      'files__list__x_': ToolPermission.ask,
      'files__old*': ToolPermission.ask,
    };
    expect(rules(servers), moved);

    // What an earlier write left in the vault is read the same way.
    final listKey = (await tester.runAsync(vault.listSecretIds))!.single;
    await tester.runAsync(
      () => vault.setSecret(
        listKey,
        jsonEncode([
          {
            'name': 'files',
            'url': 'https://mcp.example/mcp',
            'toolPermissions': {'files__read.all': 'deny'},
          },
        ]),
      ),
    );
    final again = McpServers(
      vault: vault,
      redirectUrl: 'dudkoagent://oauth',
      httpClient: fake.client,
    );
    addTearDown(again.dispose);
    await tester.runAsync(again.load);
    expect(rules(again), {'files__read_all': ToolPermission.deny});
  });
}

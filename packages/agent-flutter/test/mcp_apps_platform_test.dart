// MCP Apps only where the platform can show them (`McpAppHost.supported`: the web, Android, iOS,
// macOS in the chat, Linux and Windows in a window of their own): elsewhere - or where a host says
// no (`supportedOverride`, `McpServers(appsSupported:)`) - the extension `io.modelcontextprotocol/ui` is never
// declared to a server, in either protocol revision, so it answers with text and its tools for an
// app alone are not offered. Against the real test server, every request body recorded. A guard:
// mutation-checked (declare it anyway / ignore the seam: these fail).

import 'dart:io' show Platform;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'helpers/mcp_servers.dart';

const _redirect = 'dudkoagent://oauth/callback';
const _extension = 'io.modelcontextprotocol/ui';

/// Records every request body it sends.
class _Recording extends http.BaseClient {
  final _inner = http.Client();
  final bodies = <String>[];
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    if (request is http.Request) bodies.add(request.body);
    return _inner.send(request);
  }

  @override
  void close() => _inner.close();
}

void main() {
  tearDown(() => McpAppHost.supportedOverride = null);

  test('the seam: the platform decides unless overridden; McpServers follows it', () {
    // This test runs on the VM of a desktop or CI machine: Linux and Windows open a window per
    // app, macOS draws it in a WebView - every desktop has a surface.
    expect(McpAppHost.supported, mcpAppSurfaceSupported());
    if (Platform.isLinux || Platform.isWindows || Platform.isMacOS) {
      expect(mcpAppSurfaceSupported(), isTrue);
      final surface = createMcpAppSurface();
      expect(surface, isNotNull);
      if (!Platform.isMacOS) expect(surface, isA<McpAppWindowSurface>());
      surface?.dispose();
    }
    McpAppHost.supportedOverride = true;
    expect(McpAppHost.supported, isTrue);
    final m = McpServers(vault: MemoryVaultForTests(), redirectUrl: _redirect);
    addTearDown(m.dispose);
    expect(m.appsSupported, isTrue);
    McpAppHost.supportedOverride = false;
    expect(m.appsSupported, isFalse);
    final own = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: _redirect,
      appsSupported: true,
    );
    addTearDown(own.dispose);
    expect(own.appsSupported, isTrue);
  });

  for (final protocol in ['legacy', 'modern']) {
    group('a $protocol server with apps on', () {
      late LocalMcp mcp;
      setUpAll(() async => mcp = await LocalMcp.start({'appTools': true, 'protocol': protocol}));
      tearDownAll(() => mcp.close());

      Future<(McpServers, _Recording)> connect(bool supported) async {
        final client = _Recording();
        final m = McpServers(
          vault: MemoryVaultForTests(),
          redirectUrl: _redirect,
          httpClient: client,
          appsSupported: supported,
        );
        await m.add(
          McpServerSpec(
            name: 'travel',
            url: mcp.url,
            apps: true,
            protocol: protocol == 'modern' ? 'modern' : 'legacy',
          ),
        );
        expect(
          m.server('travel')!.status,
          McpServerStatus.connected,
          reason: m.server('travel')!.error,
        );
        return (m, client);
      }

      test('guard: where apps cannot be shown, the extension is never declared', () async {
        final (m, client) = await connect(false);
        addTearDown(m.dispose);
        expect(client.bodies, isNotEmpty);
        expect(client.bodies.where((b) => b.contains(_extension)), isEmpty);
        expect(m.appsOf('travel'), isNull);
        // Its tool for the app alone is not offered; its model tools are, as text.
        expect(m.tools.keys, isNot(contains('travel__flights_refresh')));
        expect(m.tools.keys, contains('travel__flights_search'));
      });

      test('where they can, it is declared and the host reads the app', () async {
        final (m, client) = await connect(true);
        addTearDown(m.dispose);
        expect(client.bodies.where((b) => b.contains(_extension)), isNotEmpty);
        final apps = m.appsOf('travel')!;
        expect((await apps.readUiResource('travel', 'ui://travel/results.html')).html, isNotEmpty);
      });
    });
  }
}

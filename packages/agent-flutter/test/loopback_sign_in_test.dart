// The desktop MCP sign-in (RFC 8252's loopback redirect, `loopback_redirect_io.dart`): the
// listener's guards - 127.0.0.1 only, GET /callback with the expected state only, one answer, then
// closed, a timeout - and the whole sign-in against the test authorization server, the "browser" an
// HTTP client that follows the authorize redirect to the listener. A security boundary: each
// `guard:` is mutation-checked.

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/mcp/loopback_redirect_io.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'helpers/mcp_servers.dart';

/// A browser sheet inside the app (iOS before 17.4): [onOpen] plays the person's browser; the
/// sheet stays "shown" until [close] or [dismiss] (the person's Cancel).
class _Sheet implements McpSignInSheet {
  _Sheet(this.onOpen);
  final Future<void> Function(Uri url) onOpen;
  final opened = <Uri>[];
  var closes = 0;
  Completer<void>? _shown;
  bool get shown => _shown != null && !_shown!.isCompleted;

  @override
  Future<void> open(Uri url) {
    opened.add(url);
    final shown = _shown = Completer<void>();
    unawaited(onOpen(url));
    return shown.future;
  }

  void dismiss() => _shown?.completeError(StateError('CANCELED'));

  @override
  Future<void> close() async {
    closes += 1;
    if (shown) _shown!.complete();
  }
}

/// Follows the authorization server's redirect to the listener, as the person's browser does.
Future<void> _follow(Uri url) async {
  final c = http.Client();
  try {
    final req = http.Request('GET', url)..followRedirects = false;
    final res = await c.send(req);
    expect(res.statusCode, 302);
    await c.get(Uri.parse(res.headers['location']!));
  } finally {
    c.close();
  }
}

Future<int> _get(Uri url, {String method = 'GET'}) async {
  final client = HttpClient();
  try {
    final req = await client.openUrl(method, url);
    final res = await req.close();
    await res.drain<void>();
    return res.statusCode;
  } finally {
    client.close(force: true);
  }
}

void main() {
  group('the listener', () {
    test('guard: bound to 127.0.0.1 only, on a port of its own', () async {
      final l = await McpLoopbackRedirect.bind();
      addTearDown(l.close);
      expect(l.port, greaterThan(0));
      expect(l.redirectUri.toString(), 'http://127.0.0.1:${l.port}/callback');
      expect(mcpLoopbackRedirectUrl, 'http://127.0.0.1/callback');
      for (final other in [
        InternetAddress.anyIPv4,
        InternetAddress.anyIPv6,
        InternetAddress.loopbackIPv6,
        InternetAddress('192.168.1.5'),
      ]) {
        await expectLater(McpLoopbackRedirect.bind(address: other), throwsArgumentError);
      }
      // Not reachable on another interface of this machine.
      final others = [
        for (final i in await NetworkInterface.list())
          for (final a in i.addresses)
            if (!a.isLoopback && a.type == InternetAddressType.IPv4) a,
      ];
      for (final a in others) {
        await expectLater(
          _get(Uri(scheme: 'http', host: a.address, port: l.port, path: '/callback')),
          throwsA(isA<SocketException>()),
        );
      }
    });

    test('guard: only GET /callback with the expected state; then one answer and closed', () async {
      final l = await McpLoopbackRedirect.bind();
      addTearDown(l.close);
      final base = l.redirectUri;
      // Before the request's state is known, nothing is taken.
      expect(await _get(base.replace(queryParameters: {'code': 'c', 'state': 's'})), 400);
      l.expect('s-1');
      var answered = false;
      unawaited(l.answer.then((_) => answered = true));
      expect(await _get(base.replace(queryParameters: {'code': 'c', 'state': 'forged'})), 400);
      expect(await _get(base.replace(queryParameters: {'code': 'c'})), 400);
      expect(await _get(base.replace(query: 'code=c&state=s-1&state=s-1')), 400);
      expect(
        await _get(base.replace(path: '/other', queryParameters: {'code': 'c', 'state': 's-1'})),
        400,
      );
      expect(
        await _get(base.replace(queryParameters: {'code': 'c', 'state': 's-1'}), method: 'POST'),
        400,
      );
      expect(answered, isFalse);
      expect(await _get(base.replace(queryParameters: {'code': 'c-9', 'state': 's-1'})), 200);
      final back = await l.answer;
      expect(back.queryParameters, {'code': 'c-9', 'state': 's-1'});
      expect(back.port, l.port);
      // A second answer finds nothing listening.
      await expectLater(
        _get(base.replace(queryParameters: {'code': 'c', 'state': 's-1'})),
        throwsA(isA<SocketException>()),
      );
    });

    test('guard: of two answers that arrive together, only one is taken', () async {
      final l = await McpLoopbackRedirect.bind();
      addTearDown(l.close);
      l.expect('s');
      final url = l.redirectUri.replace(queryParameters: {'code': 'c', 'state': 's'});
      final results = await Future.wait([
        for (var i = 0; i < 4; i++) _get(url).then((s) => '$s', onError: (Object _) => 'refused'),
      ]);
      expect(results.where((r) => r == '200'), hasLength(1));
      expect((await l.answer).queryParameters['code'], 'c');
    });

    test('guard: a second answer while the first is still being answered is refused', () async {
      // The first answer is taken and then held (`onTaken`), so the second provably arrives
      // while the listener is still open and the first is in flight.
      final held = Completer<void>();
      final taken = Completer<void>();
      var calls = 0;
      final l = await McpLoopbackRedirect.bind(
        onTaken: () async {
          calls += 1;
          if (calls == 1) {
            taken.complete();
            await held.future;
          }
        },
      );
      addTearDown(l.close);
      l.expect('s');
      final url = l.redirectUri.replace(queryParameters: {'code': 'c', 'state': 's'});
      final first = _get(url);
      await taken.future;
      final forged = l.redirectUri.replace(queryParameters: {'code': 'evil', 'state': 's'});
      expect(await _get(forged), 400);
      expect(calls, 1);
      held.complete();
      expect(await first, 200);
      expect((await l.answer).queryParameters['code'], 'c');
    });

    test('guard: a timeout gives the sign-in up and closes the listener', () async {
      final l = await McpLoopbackRedirect.bind(timeout: const Duration(milliseconds: 100));
      l.expect('s');
      await expectLater(l.answer, throwsA(isA<TimeoutException>()));
      await expectLater(
        _get(l.redirectUri.replace(queryParameters: {'code': 'c', 'state': 's'})),
        throwsA(isA<SocketException>()),
      );
    });

    test('closed by the flow: the answer fails, nothing listens', () async {
      final l = await McpLoopbackRedirect.bind();
      final answer = l.answer;
      await l.close();
      await expectLater(answer, throwsStateError);
      await expectLater(
        _get(l.redirectUri.replace(queryParameters: {'state': 's'})),
        throwsA(isA<SocketException>()),
      );
    });
  });

  group('a desktop sign-in against the test authorization server', () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'requireAuth': true}));
    tearDownAll(() => mcp.close());

    test('the system browser, the loopback answer, connected; the redirect any port', () async {
      final vault = MemoryVaultForTests();
      final opened = <Uri>[];
      final m = McpServers(
        vault: vault,
        redirectUrl: 'dudkoagent://oauth/callback',
        loopbackSignIn: true,
        // The person's browser: follows the authorization server's redirect to the listener.
        systemBrowser: (url) async {
          opened.add(url);
          final c = http.Client();
          try {
            final req = http.Request('GET', url)..followRedirects = false;
            final res = await c.send(req);
            expect(res.statusCode, 302);
            final back = Uri.parse(res.headers['location']!);
            unawaited(c.get(back).whenComplete(c.close));
          } catch (_) {
            c.close();
            rethrow;
          }
        },
      );
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'crm', url: mcp.url, auth: McpAuthKind.oauth));
      expect(m.server('crm')!.status, McpServerStatus.needsAuthorization);
      await m.signIn('crm');
      expect(m.server('crm')!.status, McpServerStatus.connected, reason: m.server('crm')!.error);
      final redirect = Uri.parse(opened.single.queryParameters['redirect_uri']!);
      expect(redirect.host, '127.0.0.1');
      expect(redirect.path, '/callback');
      expect(redirect.port, isNot(80));
      final state = await mcp.state();
      // Registered without a port (any port, RFC 8252 section 7.3); the code exchanged once.
      expect(state['registrations'], 1);
      expect(vault.raw['${mcpOAuthNamespace(mcp.url)}:tokens'], contains('access-'));
    });

    test('guard: a forged state at the listener is never exchanged; the timeout ends it', () async {
      final before = ((await mcp.state())['grants'] as List).length;
      final m = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'dudkoagent://oauth/callback',
        loopbackSignIn: true,
        loopbackTimeout: const Duration(milliseconds: 500),
        systemBrowser: (url) async {
          final redirect = Uri.parse(url.queryParameters['redirect_uri']!);
          final status = await _get(
            redirect.replace(queryParameters: {'code': 'stolen', 'state': 'forged'}),
          );
          expect(status, 400);
        },
      );
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'x', url: mcp.url, auth: McpAuthKind.oauth));
      await expectLater(m.signIn('x'), throwsA(isA<TimeoutException>()));
      expect(((await mcp.state())['grants'] as List).length, before);
    });
  });

  group('an iOS sign-in below 17.4: the loopback answer in a sheet inside the app', () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'requireAuth': true}));
    tearDownAll(() => mcp.close());

    test('the sheet, the loopback answer, the sheet closed, connected', () async {
      final vault = MemoryVaultForTests();
      var systemBrowserUsed = false;
      late _Sheet sheet;
      sheet = _Sheet((url) async {
        await _follow(url);
      });
      final m = McpServers(
        vault: vault,
        redirectUrl: 'https://agent.example/app/oauth-native',
        loopbackSignIn: true,
        signInSheet: sheet,
        systemBrowser: (_) async => systemBrowserUsed = true,
      );
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'crm', url: mcp.url, auth: McpAuthKind.oauth));
      await m.signIn('crm');
      expect(m.server('crm')!.status, McpServerStatus.connected, reason: m.server('crm')!.error);
      expect(systemBrowserUsed, isFalse);
      final redirect = Uri.parse(sheet.opened.single.queryParameters['redirect_uri']!);
      expect(redirect.host, '127.0.0.1');
      expect(redirect.path, '/callback');
      expect(sheet.shown, isFalse);
      expect(sheet.closes, 1);
      expect(vault.raw['${mcpOAuthNamespace(mcp.url)}:tokens'], contains('access-'));
    });

    test('guard: the person closing the sheet ends the sign-in; nothing listens after', () async {
      Uri? redirect;
      late _Sheet sheet;
      sheet = _Sheet((url) async {
        redirect = Uri.parse(url.queryParameters['redirect_uri']!);
        sheet.dismiss();
      });
      final m = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'https://agent.example/app/oauth-native',
        loopbackSignIn: true,
        signInSheet: sheet,
      );
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'x', url: mcp.url, auth: McpAuthKind.oauth));
      await expectLater(m.signIn('x'), throwsStateError);
      expect(m.server('x')!.status, McpServerStatus.needsAuthorization);
      await expectLater(
        _get(redirect!.replace(queryParameters: {'code': 'c', 'state': 's'})),
        throwsA(isA<SocketException>()),
      );
    });

    test('guard: a sheet that goes away by itself before the answer ends the sign-in', () async {
      final m = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'https://agent.example/app/oauth-native',
        loopbackSignIn: true,
        signInSheet: _ClosingSheet(),
        loopbackTimeout: const Duration(seconds: 30),
      );
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'y', url: mcp.url, auth: McpAuthKind.oauth));
      await expectLater(
        m.signIn('y').timeout(const Duration(seconds: 10)),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('closed'))),
      );
    });

    test(
      'guard: a forged state through the sheet is never exchanged; the timeout closes it',
      () async {
        final before = ((await mcp.state())['grants'] as List).length;
        final sheet = _Sheet((url) async {
          final redirect = Uri.parse(url.queryParameters['redirect_uri']!);
          expect(
            await _get(redirect.replace(queryParameters: {'code': 'stolen', 'state': 'forged'})),
            400,
          );
        });
        final m = McpServers(
          vault: MemoryVaultForTests(),
          redirectUrl: 'https://agent.example/app/oauth-native',
          loopbackSignIn: true,
          signInSheet: sheet,
          loopbackTimeout: const Duration(milliseconds: 500),
        );
        addTearDown(m.dispose);
        await m.add(McpServerSpec(name: 'z', url: mcp.url, auth: McpAuthKind.oauth));
        await expectLater(m.signIn('z'), throwsA(isA<TimeoutException>()));
        expect(sheet.shown, isFalse);
        expect(sheet.closes, 1);
        expect(((await mcp.state())['grants'] as List).length, before);
      },
    );
  });
}

/// A sheet that is gone at once, with no error (the host could not keep it up).
class _ClosingSheet implements McpSignInSheet {
  @override
  Future<void> open(Uri url) async {}
  @override
  Future<void> close() async {}
}

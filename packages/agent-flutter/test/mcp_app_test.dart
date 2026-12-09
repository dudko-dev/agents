// The MCP Apps core of the Flutter frame (lib/src/mcp/mcp_app.dart) held to agent-web-ui's
// TypeScript: `tool/gen_mcp_app_fixtures.mjs` ran `./mcp-app` and `createPromptArming` on the
// inputs and the scripted conversations in test/generated/mcp_app_cases.json; this runs the port
// on the same ones and compares every answer, every message posted and every handler called.
// The generator's --check is a test too: a change to the TypeScript makes this red until the
// fixtures are written again.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart' show AppSamplingError;
import 'package:dudko_agent_flutter/src/mcp/mcp_app.dart';
import 'package:flutter_test/flutter_test.dart';

final _fixtures =
    jsonDecode(File('test/generated/mcp_app_cases.json').readAsStringSync())
        as Map<String, Object?>;

Map<String, Object?>? _map(Object? v) => v is Map ? v.cast<String, Object?>() : null;
List<String> _strings(Object? v) => (v as List).cast<String>();

Object? _link(AppLink? l) => l?.toJson();

Object? _target(Object? opts, Object? server, Object? page) {
  final t = mcpAppSandboxTarget(_map(opts)?['url'] as String?, server as String, page as String?);
  return t.ok
      ? {'ok': true, 'origin': t.origin, 'base': t.base}
      : {'ok': false, 'reason': t.reason};
}

/// Each function of the port, called with the fixture's JSON arguments, answering JSON.
final Map<String, Object? Function(List<Object?>)> _port = {
  'appHeightCap': (a) => appHeightCap(a[0] as num?),
  'nextAppHeightCap': (a) => nextAppHeightCap(a[0] as num, a[1] as num?),
  'clampAppHeight': (a) => clampAppHeight(a[0] as num, a[1] as num),
  'mcpAppPolicyOrigin': (a) => mcpAppPolicyOrigin(a[0]),
  'mcpAppCsp': (a) => mcpAppCsp(_map(a[0])),
  'grantedAppCsp': (a) => grantedAppCsp(_map(a[0])),
  'mcpAppHostCapabilities': (a) => mcpAppHostCapabilities(
    _map(a[0]),
    _map(a.length > 1 ? a[1] : null)?['downloadFile'] == true,
    _map(a.length > 1 ? a[1] : null)?['sampling'] == true,
  ),
  'mcpAppPolicy': (a) => mcpAppPolicy(
    connect: _strings(_map(a[0])!['connect']),
    resources: _strings(_map(a[0])!['resources']),
  ),
  'mcpAppPolicyToken': (a) => mcpAppPolicyToken(
    connect: _strings(_map(a[0])!['connect']),
    resources: _strings(_map(a[0])!['resources']),
  ),
  'mcpAppPolicyOfToken': (a) {
    final p = mcpAppPolicyOfToken(a[0]);
    return p == null ? null : {'connect': p.connect, 'resources': p.resources};
  },
  'appLinkOf': (a) => _link(appLinkOf(a[0])),
  'appMessageTextOf': (a) => appMessageTextOf(a.isEmpty ? null : a[0]),
  'appDisplayModeAllowed': (a) {
    final o = _map(a[0])!;
    return appDisplayModeAllowed(
      requested: o['requested'] as String,
      current: o['current'] as String,
      host: _strings(o['host']),
      app: o['app'] == null ? null : _strings(o['app']),
    );
  },
  'appMimeTypeOf': (a) => appMimeTypeOf(a[0]),
  'appFileNameOf': (a) => appFileNameOf(a[0]),
  'appFileExtensionOf': (a) => appFileExtensionOf(a[0] as String),
  'appDownloadRefusal': (a) =>
      appDownloadRefusal(a[0] as String, a.length > 1 ? a[1] as String? : null),
  'appDownloadOf': (a) {
    final r = a.length > 1
        ? appDownloadOf(a[0], a[1] as int)
        : appDownloadOf(a.isEmpty ? null : a[0]);
    return r is AppDownload ? r.toJson() : r;
  },
  'mcpAppSandboxTarget': (a) => _target(a[0], a[1], a.length > 2 ? a[2] : null),
  'mcpAppSandboxProxyUrl': (a) =>
      mcpAppSandboxProxyUrl(a[0] as String, _map(a.length > 1 ? a[1] : null)),
  'mcpAppSandboxShellCsp': (a) => mcpAppSandboxShellCsp(a[0] as String),
  'buildMcpAppSandboxShell': (a) =>
      buildMcpAppSandboxShell(a[0] as String, a.length > 1 ? a[1] as String? : null),
  'isMcpAppSandboxMessage': (a) => isMcpAppSandboxMessage(a[0]),
  'mcpAppColorScheme': (a) => mcpAppColorScheme(a.isEmpty ? null : a[0]),
};

/// The fixture's answer (`{value}` or `{throws}`) for what the port did.
Map<String, Object?> _run(String fn, List<Object?> args) {
  try {
    return {'value': _jsonOf(_port[fn]!(args))};
  } on ArgumentError catch (e) {
    return {'throws': e.message.toString()};
  }
}

Object? _jsonOf(Object? v) => jsonDecode(jsonEncode(v));

Future<void> _flush() async {
  for (var i = 0; i < 5; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

Future<List<Object?>> _runBridge(Map<String, Object?> options, List<Object?> steps) async {
  final posts = <Object?>[];
  final calls = <Object?>[];
  final waiting = <void Function()>[];
  Future<T> later<T>(void Function(Completer<T>) fn) {
    final c = Completer<T>();
    waiting.add(() => fn(c));
    return c.future;
  }

  final bridge = McpAppBridge(
    post: posts.add,
    handlers: McpAppBridgeHandlers(
      callTool: (name, args) {
        calls.add({'h': 'callTool', 'name': name, 'args': args});
        return later<Object?>(
          (c) => name == 'boom'
              ? c.completeError(StateError('the tool failed'))
              : name == 'rpc'
              ? c.completeError(McpAppRpcError(-32099, 'custom'))
              : c.complete({
                  'content': [
                    {'type': 'text', 'text': 'ran $name'},
                  ],
                }),
        );
      },
      openLink: (link) {
        calls.add({'h': 'openLink', 'link': link.toJson()});
        return later<bool>((c) => c.complete(link.host != 'deny.example.com'));
      },
      message: (text) {
        calls.add({'h': 'message', 'text': text});
        return later<bool>((c) => c.complete(text != 'deny'));
      },
      resize: (h) => calls.add({'h': 'resize', 'height': h}),
      displayMode: options['displayMode'] == true
          ? (mode) {
              calls.add({'h': 'displayMode', 'mode': mode});
              return Future.value(mode == 'pip' ? 'bogus' : mode);
            }
          : null,
      downloadFile: options['download'] == true
          ? (file) {
              calls.add({'h': 'downloadFile', 'file': file.toJson()});
              return later<bool>((c) => c.complete(file.name != 'no.txt'));
            }
          : null,
      sample: options['sample'] == true
          ? (params) {
              calls.add({'h': 'sample', 'params': params});
              return later<Object?>(
                (c) => c.complete({
                  'role': 'assistant',
                  'content': {'type': 'text', 'text': 'hi'},
                }),
              );
            }
          : null,
    ),
    hostInfo: {'name': 'host', 'version': '1'},
    hostCapabilities: mcpAppHostCapabilities(
      _map(options['csp']),
      options['download'] == true,
      options['sample'] == true,
    ),
    hostContext: {
      'theme': 'light',
      'displayMode': 'inline',
      'availableDisplayModes': options['hostModes'] ?? ['inline'],
    },
    toolInput: {'city': 'Oslo'},
    toolResult: options['noResult'] == true
        ? null
        : {
            'content': [
              {'type': 'text', 'text': 'done'},
            ],
          },
    cancelledReason: options['cancelledReason'] as String?,
    maxInFlight: options['maxInFlight'] as int?,
  );
  final out = <Object?>[];
  for (final raw in steps) {
    final step = _map(raw)!;
    posts.clear();
    calls.clear();
    if (step['release'] == true) {
      final all = [...waiting];
      waiting.clear();
      for (final go in all) {
        go();
      }
    } else if (step['close'] == true) {
      bridge.close();
    } else if (step['teardown'] != null) {
      bridge.teardown(step['teardown'] as String);
    } else if (step['context'] != null) {
      bridge.updateContext(_map(step['context'])!);
    } else {
      bridge.receive(step['in']);
    }
    await _flush();
    out.add(
      _jsonOf({
        'posts': posts,
        'calls': calls,
        'initialized': bridge.initialized,
        'displayMode': bridge.displayMode,
        'appDisplayModes': bridge.appDisplayModes,
      }),
    );
  }
  return out;
}

void main() {
  test('the fixtures are up to date with agent-web-ui (tool/gen_mcp_app_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_mcp_app_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });

  test('the constants are the TypeScript\'s', () {
    final c = _map(_fixtures['constants'])!;
    final port = <String, Object?>{
      'APP_DEFAULT_HEIGHT': appDefaultHeight,
      'APP_HEIGHT_CEILING': appHeightCeiling,
      'APP_HEIGHT_SCREENS': appHeightScreens,
      'APP_MAX_HEIGHT': appMaxHeight,
      'APP_MIN_HEIGHT': appMinHeight,
      'MCP_APP_DISPLAY_MODES': mcpAppDisplayModes,
      'MCP_APP_MAX_ARGS_CHARS': mcpAppMaxArgsChars,
      'MCP_APP_MAX_DOWNLOAD_BYTES': mcpAppMaxDownloadBytes,
      'MCP_APP_MAX_FILE_NAME_CHARS': mcpAppMaxFileNameChars,
      'MCP_APP_MAX_IN_FLIGHT': mcpAppMaxInFlight,
      'MCP_APP_MAX_MESSAGE_CHARS': mcpAppMaxMessageChars,
      'MCP_APP_MAX_URL_CHARS': mcpAppMaxUrlChars,
      'MCP_APP_NOTIFICATIONS': mcpAppNotifications,
      'MCP_APP_OPTIONAL_REQUESTS': mcpAppOptionalRequests,
      'MCP_APP_POLICY_MAX_ORIGINS': mcpAppPolicyMaxOrigins,
      'MCP_APP_POLICY_TOKEN_MAX_CHARS': mcpAppPolicyTokenMaxChars,
      'MCP_APP_PROTOCOL_VERSION': mcpAppProtocolVersion,
      'MCP_APP_REFUSED': mcpAppRefused,
      'MCP_APP_REFUSED_DOWNLOAD_EXTENSIONS': mcpAppRefusedDownloadExtensions,
      'MCP_APP_REFUSED_DOWNLOAD_TYPES': mcpAppRefusedDownloadTypes,
      'MCP_APP_REQUESTS': mcpAppRequests,
      'MCP_APP_SANDBOX_FRAME_TOKENS': mcpAppSandboxFrameTokens,
      'MCP_APP_SANDBOX_GRACE_MS': mcpAppSandboxGraceMs,
      'MCP_APP_SANDBOX_PROXY_READY': mcpAppSandboxProxyReady,
      'MCP_APP_SANDBOX_RESOURCE_READY': mcpAppSandboxResourceReady,
      'MCP_APP_SANDBOX_SERVER': mcpAppSandboxServer,
      'MCP_APP_SANDBOX_TIMEOUT_MS': mcpAppSandboxTimeoutMs,
      'MCP_APP_SCHEME_PARAM': mcpAppSchemeParam,
      'PROMPT_ARM_MS': promptArmMs,
    };
    for (final e in port.entries) {
      expect(_jsonOf(e.value), c[e.key], reason: e.key);
    }
  });

  final cases = (_fixtures['cases']! as List).cast<Map<String, Object?>>();
  final strict = _map(_fixtures['strict'])!;
  final strictLinks = _strings(strict['links']).toSet();
  final strictTargets = _strings(strict['targets']).toSet();

  test('the cases cover every function of the port', () {
    expect({for (final c in cases) c['fn']}, _port.keys.toSet());
  });

  test('every case answers as the TypeScript does', () {
    var failures = <String>[];
    for (final c in cases) {
      final fn = c['fn']! as String;
      final args = (c['args']! as List).cast<Object?>();
      final want = _map(c['out'])!;
      final got = _run(fn, args);
      if (jsonEncode(got) == jsonEncode(want)) continue;
      // Stricter than a browser, never looser: refused where the TypeScript takes it.
      final first = args.isEmpty ? null : args[0];
      if (fn == 'appLinkOf' && strictLinks.contains(first) && got['value'] == null) continue;
      if (fn == 'mcpAppSandboxTarget' &&
          strictTargets.contains(_map(first)?['url']) &&
          jsonEncode(got['value']) == jsonEncode({'ok': false, 'reason': 'invalid'})) {
        continue;
      }
      if (want.containsKey('throws') && got.containsKey('throws')) continue;
      failures.add(
        '$fn(${jsonEncode(args).substring(0, 0)}${_short(args)}):\n  want ${jsonEncode(want)}\n  got  ${jsonEncode(got)}',
      );
    }
    expect(failures, isEmpty, reason: failures.join('\n'));
  });

  test('a stricter answer is the only kind of difference (each strict input refused)', () {
    for (final l in strictLinks) {
      expect(appLinkOf(l), isNull, reason: l);
    }
    for (final t in strictTargets) {
      expect(mcpAppSandboxTarget(t, 'srv', 'https://agent.dudko.dev').reason, 'invalid');
    }
  });

  group('the sandbox link, scripted', () {
    final runs = (_fixtures['links']! as List).cast<Map<String, Object?>>();
    for (var i = 0; i < runs.length; i++) {
      test('script $i', () {
        final run = runs[i];
        final posts = <Object?>[];
        final link = McpAppSandboxLink(
          origin: 'https://apps.example.com',
          html: '<p>app</p>',
          csp: {
            'connectDomains': ['https://api.example.com', 'wss://ws.example.com', "'unsafe-eval'"],
            'resourceDomains': ['https://*.cdn.example.com', 'http://localhost:5173'],
            'frameDomains': ['https://frames.example.com'],
            'baseUriDomains': ['https://base.example.com'],
          },
          post: (m, o) => posts.add({'message': m, 'targetOrigin': o}),
        );
        final steps = (run['steps']! as List).cast<Map<String, Object?>>();
        final want = run['out']! as List;
        for (var s = 0; s < steps.length; s++) {
          final step = steps[s];
          posts.clear();
          String? result;
          if (step['close'] == true) {
            link.close();
          } else if (step.containsKey('send')) {
            link.send(step['send']);
          } else {
            result = link.receive(
              fromProxy: step['fromProxy'] == true,
              eventOrigin: step['origin']! as String,
              data: step['data'],
            );
          }
          expect(
            _jsonOf({'result': result, 'posts': posts, 'ready': link.ready, 'broken': link.broken}),
            want[s],
            reason: 'step $s: ${jsonEncode(step)}',
          );
        }
      });
    }
  });

  group('the bridge, scripted', () {
    final runs = (_fixtures['bridges']! as List).cast<Map<String, Object?>>();
    for (var i = 0; i < runs.length; i++) {
      test('script $i', () async {
        final run = runs[i];
        final steps = run['steps']! as List;
        final got = await _runBridge(_map(run['options'])!, steps);
        final want = run['out']! as List;
        for (var s = 0; s < steps.length; s++) {
          expect(got[s], want[s], reason: 'step $s: ${_short([steps[s]])}');
        }
      });
    }
  });

  group('prompt arming, scripted', () {
    final runs = (_fixtures['arming']! as List).cast<Map<String, Object?>>();
    for (var i = 0; i < runs.length; i++) {
      test('script $i', () {
        final run = runs[i];
        final arming = run['delay'] == null ? PromptArming() : PromptArming(run['delay']! as int);
        final ops = (run['ops']! as List).cast<List<Object?>>();
        final want = run['out']! as List;
        for (var s = 0; s < ops.length; s++) {
          final op = ops[s];
          Object? r;
          switch (op[0]) {
            case 'sample':
              r = arming.sample(op[1] as String?, op[2]! as num);
            case 'pointerDown':
              arming.pointerDown(op[1]! as num);
            case 'keyDown':
              r = arming.keyDown(key: op[1]! as String, repeat: op[2]! as bool, at: op[3]! as num);
            default:
              r = arming.click(op[1]! as int, op[2]! as num);
          }
          expect({'r': r, 'armed': arming.armed}, want[s], reason: 'op $s: $op');
        }
      });
    }
  });

  test('a sampling refusal keeps the core\'s JSON-RPC code; anything else is -32000', () {
    final e = appSamplingErrorOf(AppSamplingError('denied', 'The person said no'));
    expect(e.code, -1);
    expect(e.message, 'The person said no');
    expect(appSamplingErrorOf(StateError('x')).code, mcpAppRefused);
    final own = McpAppRpcError(-32602, 'bad');
    expect(appSamplingErrorOf(own), same(own));
  });

  group('a linked file is read from the app\'s own server, and judged again', () {
    const link = AppDownload.link(uri: 'ui://s/data.txt', name: 'data.txt', mimeType: 'text/plain');
    test('no reader: refused', () async {
      await expectLater(
        resolveAppDownload(link, 's', null),
        throwsA(isA<McpAppRpcError>().having((e) => e.code, 'code', mcpAppRefused)),
      );
    });
    test('the server it is read from is the app\'s own', () async {
      String? asked;
      final got = await resolveAppDownload(link, 'weather', (server, uri, max) async {
        asked = '$server $uri $max';
        return (mimeType: null, bytes: utf8.encode('hi'));
      });
      expect(asked, 'weather ui://s/data.txt $mcpAppMaxDownloadBytes');
      expect(got.source, 'link');
      expect(got.mimeType, 'text/plain');
      expect(utf8.decode(got.bytes), 'hi');
    });
    test('the type the SERVER gives is judged again', () async {
      await expectLater(
        resolveAppDownload(link, 's', (_, _, _) async => (mimeType: 'text/html', bytes: [1])),
        throwsA(
          isA<McpAppRpcError>()
              .having((e) => e.code, 'code', -32602)
              .having(
                (e) => e.message,
                'message',
                'Policy violation: text/html files are not saved',
              ),
        ),
      );
    });
    test('too large: refused', () async {
      await expectLater(
        resolveAppDownload(link, 's', (_, _, _) async => (mimeType: null, bytes: [1, 2, 3]), 2),
        throwsA(
          isA<McpAppRpcError>().having(
            (e) => e.message,
            'm',
            'Invalid content: larger than 2 bytes',
          ),
        ),
      );
    });
    test('a failed read: refused with its reason, cut', () async {
      await expectLater(
        resolveAppDownload(link, 's', (_, _, _) async => throw StateError('x' * 400)),
        throwsA(
          isA<McpAppRpcError>().having((e) => e.message.length, 'len', lessThanOrEqualTo(220)),
        ),
      );
    });
  });
}

String _short(List<Object?> args) {
  final s = jsonEncode(args);
  return s.length > 160 ? '${s.substring(0, 160)}…' : s;
}

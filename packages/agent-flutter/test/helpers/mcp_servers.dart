// Starts the Dart core's `test/helpers/mcp_servers.ts`: the test MCP server and authorization server
// of `packages/test-servers` (the TypeScript cores' own), on loopback. Needs Node 22.6+ on PATH and
// the workspace's `pnpm install`.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

class LocalMcp {
  LocalMcp._(this._process, this.info, this._lines);

  final Process _process;
  final Map<String, Object?> info;
  final StreamIterator<String> _lines;

  String get url => info['url'] as String;
  String get origin => info['origin'] as String;
  String get issuer => info['issuer'] as String;
  String get secret => info['secret'] as String;

  static String get _script {
    // The Dart core's helper: `flutter test` runs from this package's root.
    final here = Directory.current.path;
    return '$here/../agent-dart/test/helpers/mcp_servers.ts';
  }

  /// Start the pair with the `startLocalMcp` options [options] (`requireAuth`, `protocol`,
  /// `instructions`, `structuredTools`, `elicitationTools`, `clientIdMetadataDocument`, ...).
  /// [script]: another helper of that directory (`enterprise_servers.ts`: the IdP, the
  /// enterprise authorization server and the MCP server).
  static Future<LocalMcp> start([
    Map<String, Object?> options = const {},
    String script = 'mcp_servers.ts',
  ]) async {
    final process = await Process.start('node', [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      '${_script.substring(0, _script.lastIndexOf('/'))}/$script',
      jsonEncode(options),
    ]);
    process.stderr.transform(utf8.decoder).listen((e) => stderr.write(e));
    final lines = StreamIterator(
      process.stdout.transform(utf8.decoder).transform(const LineSplitter()),
    );
    if (!await lines.moveNext().timeout(const Duration(seconds: 30))) {
      throw StateError('the MCP test servers did not start');
    }
    return LocalMcp._(process, (jsonDecode(lines.current) as Map).cast(), lines);
  }

  Future<Map<String, Object?>> send(Map<String, Object?> command) async {
    _process.stdin.writeln(jsonEncode(command));
    if (!await _lines.moveNext().timeout(const Duration(seconds: 15))) {
      throw StateError('the MCP test servers stopped');
    }
    return (jsonDecode(_lines.current) as Map).cast();
  }

  Future<Map<String, Object?>> state() => send({'cmd': 'state'});

  Future<void> close() async {
    try {
      _process.stdin.writeln(jsonEncode({'cmd': 'close'}));
      await _process.stdin.close();
      await _process.exitCode.timeout(const Duration(seconds: 10));
    } catch (_) {
      _process.kill();
    }
  }
}

// `logLevel` / `logger` (`logger.ts`): leveled logs to a sink (default: stderr-like `print` is not
// used - the default sink writes nothing below 'warn' and uses `dart:developer`'s log).

import 'dart:developer' as developer;

import 'json.dart';

const _levels = ['silent', 'error', 'warn', 'info', 'debug'];

class AgentLogger {
  AgentLogger(String level, [this.sink])
    : _rank = _levels.contains(level) ? _levels.indexOf(level) : 2;
  final int _rank;
  final void Function(String level, String message)? sink;

  void _log(String level, String message, [Object? detail]) {
    if (_levels.indexOf(level) > _rank) return;
    final text = detail == null ? message : '$message ${asJson(detail)}';
    final s = sink;
    if (s != null) {
      s(level, text);
    } else {
      developer.log(text, name: 'agent-dart', level: level == 'error' ? 1000 : 800);
    }
  }

  void error(String m, [Object? d]) => _log('error', m, d);
  void warn(String m, [Object? d]) => _log('warn', m, d);
  void info(String m, [Object? d]) => _log('info', m, d);
  void debug(String m, [Object? d]) => _log('debug', m, d);
}

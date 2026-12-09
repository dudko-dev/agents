// The gateway's event stream (`text/event-stream`), read chunk by chunk: a port of
// @dudko.dev/agent-web-ui's `createSseParser` and the cursor helpers.

/// One frame: `id:` (the cursor) and the joined `data:` lines.
class RemoteFrame {
  const RemoteFrame({this.id, required this.data});
  final String? id;
  final String data;
}

/// An SSE parser fed chunk by chunk: frames end at a blank line, `data:` lines are joined by
/// `\n`, a `:` line is a comment, `retry:` is reported. Lines may end in `\n`, `\r\n` or `\r`,
/// and a chunk may end anywhere - inside a line, inside a CRLF.
class SseParser {
  SseParser(this.onFrame, [this.onRetry]);
  final void Function(RemoteFrame frame) onFrame;
  final void Function(int ms)? onRetry;

  String _buffer = '';
  List<String> _data = [];
  String? _id;
  bool _sawCr = false;
  static final _digits = RegExp(r'^\d+$');

  void _line(String text) {
    if (text.isEmpty) {
      if (_data.isNotEmpty) onFrame(RemoteFrame(id: _id, data: _data.join('\n')));
      _data = [];
      _id = null;
      return;
    }
    if (text.startsWith(':')) return;
    final colon = text.indexOf(':');
    final field = colon < 0 ? text : text.substring(0, colon);
    var value = colon < 0 ? '' : text.substring(colon + 1);
    if (value.startsWith(' ')) value = value.substring(1);
    if (field == 'data') {
      _data.add(value);
    } else if (field == 'id' && !value.contains('\u0000')) {
      _id = value;
    } else if (field == 'retry' && _digits.hasMatch(value)) {
      onRetry?.call(int.parse(value));
    }
  }

  /// Feed a piece of the stream.
  void push(String chunk) {
    var text = _buffer + chunk;
    _buffer = '';
    if (_sawCr && text.startsWith('\n')) text = text.substring(1);
    _sawCr = false;
    var start = 0;
    for (var i = 0; i < text.length; i += 1) {
      final c = text.codeUnitAt(i);
      if (c != 10 && c != 13) continue;
      _line(text.substring(start, i));
      if (c == 13) {
        if (i + 1 == text.length) {
          _sawCr = true;
        } else if (text.codeUnitAt(i + 1) == 10) {
          i += 1;
        }
      }
      start = i + 1;
    }
    _buffer = text.substring(start);
  }
}

/// A cursor `<turn>:<attempt>:<seq>`.
class RemoteCursor implements Comparable<RemoteCursor> {
  const RemoteCursor(this.turn, this.attempt, this.seq);
  final int turn;
  final int attempt;
  final int seq;

  static final _re = RegExp(r'^(\d+):(\d+):(\d+)$');

  /// The cursor of a frame's `id:`, or null when it is not one.
  static RemoteCursor? parse(String? raw) {
    if (raw == null) return null;
    final m = _re.firstMatch(raw.trim());
    if (m == null) return null;
    return RemoteCursor(int.parse(m[1]!), int.parse(m[2]!), int.parse(m[3]!));
  }

  @override
  int compareTo(RemoteCursor b) {
    if (turn != b.turn) return turn - b.turn;
    if (attempt != b.attempt) return attempt - b.attempt;
    return seq - b.seq;
  }
}

/// What part of the view an event writes into, so a LATER attempt's copy replaces the earlier
/// one (`remoteEventScope`); null for an event never written twice.
String? remoteEventScope(Map<String, Object?> event) {
  final type = '${event['type']}';
  final step = event['step'];
  final stepId = step is Map ? step['id'] : null;
  if (type.startsWith('step.') && stepId is String) return 'step:$stepId';
  if (type == 'final' || type.startsWith('final.')) return 'final';
  if (type.startsWith('plan.') || type == 'replan.decision') return 'plan';
  return null;
}

/// A server event as the reducer reads it: the Node core's `error` carries `{ name, message }`;
/// a steering event names its message as `messageId`.
Map<String, Object?> remoteEventOf(Map<String, Object?> event) {
  // A message steered into the running turn: the run's control names it with an id of its own,
  // the gateway adds the message's (`messageId`) - the one this controller sent and shows queued.
  if ((event['type'] == 'message.queued' || event['type'] == 'message.delivered') &&
      event['messageId'] is String) {
    return {...event, 'id': event['messageId']};
  }
  if (event['type'] == 'error' && event['error'] is! String) {
    final err = event['error'];
    final message = err is Map && err['message'] is String ? err['message'] : 'error';
    return {...event, 'error': message};
  }
  return event;
}

/// The protocol version this controller speaks (packages/agent-protocol).
const remoteProtocolVersion = '1';

/// The header every answer of the gateway names it in.
const remoteProtocolHeader = 'agent-protocol-version';

/// Why a server's protocol version cannot be spoken here - or null when it can: none named (a
/// gateway before the header: taken as 1), or the same MAJOR version (`1`, `1.2`).
String? remoteProtocolProblem(String? named) {
  if (named == null || named.trim().isEmpty) return null;
  final major = RegExp(r'^\s*(\d+)(?:\.\d+)*\s*$').firstMatch(named)?[1];
  if (major == remoteProtocolVersion) return null;
  final shown = named.trim().length > 32 ? named.trim().substring(0, 32) : named.trim();
  return "the agent's server speaks protocol version \"$shown\"; this chat speaks version "
      '$remoteProtocolVersion - update the chat (or point it at a server of version '
      '$remoteProtocolVersion)';
}

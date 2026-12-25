/// The rules of saving a chat that another window may have saved too - the contract's
/// `reference/merge.ts` in Dart: pure functions over JSON, no store in them. `messages.saveChat` is
/// these rules plus rows: it reads the stored chat, runs [mergeChat], gives every message a position
/// with [placeOrds], and writes what changed, all in one transaction.
///
/// Strings here are UTF-16 as in the reference, so the title's cut (59 units) and `msg-<n>` read
/// the same way; numbers are JSON numbers (a Dart int or double).
library;

typedef Json = Object?;
typedef Obj = Map<String, Object?>;

bool isObj(Object? v) => v is Map<String, Object?>;

String _str(Object? v) => v is String ? v : '';
num _num(Object? v) => v is num && v.isFinite ? v : 0;
Object? _field(Object? m, String key) => m is Map<String, Object?> ? m[key] : null;

// ---- the title

// What `\s` and `String.trim` call white space in ECMAScript, spelled out: another language's own
// idea of it differs.
final RegExp _wsRun = RegExp(
  '[\\t\\n\\u000b\\u000c\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+',
);

// The C0 controls that are not white space, and DEL: the escape codes of pasted terminal output,
// what a PDF's text carries.
final RegExp _controls = RegExp(r'[\u0000-\u0008\u000e-\u001f\u007f]');

/// A text on one line: the control characters dropped, then runs of white space become one space,
/// none at either end.
String oneLine(Object? text) {
  final t = _str(text).replaceAll(_controls, '').replaceAll(_wsRun, ' ');
  final from = t.startsWith(' ') ? 1 : 0;
  final to = t.length > from && t.endsWith(' ') ? t.length - 1 : t.length;
  return t.substring(from, to);
}

const int _titleMax = 60;

/// A message of attachments only, in words: `voiceMessage` when every attachment is audio, else the
/// files' names.
String attachmentsText(List<Object?> attachments, Obj? texts) {
  final allAudio =
      attachments.isNotEmpty &&
      attachments.every((a) => _str(_field(a, 'mediaType')).toLowerCase().startsWith('audio/'));
  if (allAudio) {
    final v = texts?['voiceMessage'];
    return v is String ? v : 'Voice message';
  }
  return attachments.map((a) => _str(_field(a, 'name'))).join(', ');
}

/// A chat's title: its first user message on one line; when that is attachments only, what the
/// next answer transcribed of them, else [attachmentsText]; 'New chat' when there is nothing.
/// Longer than 60 UTF-16 units: the first 59, cut where a pair of units is not split, and `…`.
String chatTitle(List<Object?> messages, [Obj? texts]) {
  final at = messages.indexWhere((m) => _field(m, 'role') == 'user');
  final user = at >= 0 ? messages[at] : null;
  var first = oneLine(_field(user, 'content'));
  final attachments = _field(user, 'attachments');
  if (first.isEmpty && attachments is List && attachments.isNotEmpty) {
    Object? answer;
    for (final m in messages.skip(at + 1)) {
      if (_field(m, 'role') == 'assistant') {
        answer = m;
        break;
      }
    }
    final transcripts = _field(answer, 'transcripts');
    Object? heard;
    if (transcripts is List) {
      for (final t in transcripts) {
        if (_field(t, 'source') == 'attachment') {
          heard = t;
          break;
        }
      }
    }
    first = oneLine(_field(heard, 'text'));
    if (first.isEmpty) first = oneLine(attachmentsText(attachments, texts));
  }
  if (first.isEmpty) return 'New chat';
  if (first.length <= _titleMax) return first;
  var cut = _titleMax - 1;
  final last = first.codeUnitAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  return '${first.substring(0, cut)}…';
}

// ---- the usage

const List<String> usageKeys = [
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'reasoningTokens',
  'cachedInputTokens',
  'cacheWriteTokens',
];

/// The stored total plus the usage of the given messages, counter by counter: every number a usage
/// holds, so the media and decision calls of a turn merged in are counted too. The token counts
/// ([usageKeys]) are all present (0 when nowhere); another counter a message has is left out when
/// it comes to nothing; what only the stored total holds is kept as it is.
Obj sumUsage(Object? base, List<Object?> more) {
  final out = Obj.of(base is Map<String, Object?> ? base : const <String, Object?>{});
  final summed = <String>{};
  for (final u in more) {
    if (u is! Map<String, Object?>) continue;
    for (final MapEntry(:key, value: n) in u.entries) {
      if (n is! num || !n.isFinite) continue;
      out[key] = _num(out[key]) + n;
      summed.add(key);
    }
  }
  for (final key in summed) {
    if (!usageKeys.contains(key) && !(_num(out[key]) > 0)) out.remove(key);
  }
  for (final key in usageKeys) {
    out[key] = _num(out[key]);
  }
  return out;
}

// ---- the ids

final RegExp _msgId = RegExp(r'^msg-([0-9]{1,15})$');

// Ids for messages appended after `after`'s: past the highest `msg-<n>` among them (n: up to 15
// decimal digits; none: start at 0), so none collide.
List<String> _nextIds(List<Object?> after, int count) {
  var top = -1;
  for (final m in after) {
    final hit = _msgId.firstMatch(_str(_field(m, 'id')));
    if (hit != null) {
      final n = int.parse(hit.group(1)!);
      if (n > top) top = n;
    }
  }
  return [for (var i = 0; i < count; i++) 'msg-${top + 1 + i}'];
}

// ---- the place of a turn

// When a message's turn began, if it says (`startedAt`, a number).
num? _turnAt(Object? m) {
  final at = _field(m, 'startedAt');
  return at is num && at.isFinite ? at : null;
}

/// Where a message of the result came from: the stored chat or the view (an index into
/// `view.messages`).
final class Placed {
  const Placed(this.fromView, this.index);

  final bool fromView;
  final int index;
}

typedef _Item = ({Object? json, Placed item});

// The stored messages with the own ones (in their order) among them, each where its turn belongs:
// after every stored message, except a stored turn that began LATER, which it goes before. Only
// what the times tell: a stored message without one is never passed, nor is one of the same
// time, and an own message without one goes after all that is stored. It only inserts.
List<Placed> _placeByTurn(List<_Item> stored, List<_Item> own) {
  // The stored messages that may be passed: those after the last one without a time.
  var i = stored.length;
  while (i > 0 && _turnAt(stored[i - 1].json) != null) {
    i -= 1;
  }
  final out = [for (final x in stored.take(i)) x.item];
  for (final m in own) {
    final at = _turnAt(m.json);
    while (i < stored.length) {
      final theirs = _turnAt(stored[i].json);
      final pass = at == null ? true : (theirs == null ? false : theirs <= at);
      if (!pass) break;
      out.add(stored[i].item);
      i += 1;
    }
    out.add(m.item);
  }
  return [...out, for (final x in stored.skip(i)) x.item];
}

// ---- the merge

/// A chat as the rules see it.
final class ChatRecord {
  ChatRecord({
    required this.id,
    required this.title,
    required this.createdAt,
    required this.contentAt,
    required this.usage,
    required this.source,
    required this.messages,
  });

  final String id;
  final String title;
  final int createdAt;
  final int contentAt;
  final Object? usage;
  final String? source;
  final List<Object?> messages;

  ChatRecord copyWith({
    String? title,
    int? createdAt,
    int? contentAt,
    Object? usage,
    bool setUsage = false,
    List<Object?>? messages,
  }) => ChatRecord(
    id: id,
    title: title ?? this.title,
    createdAt: createdAt ?? this.createdAt,
    contentAt: contentAt ?? this.contentAt,
    usage: setUsage ? usage : this.usage,
    source: source,
    messages: messages ?? this.messages,
  );
}

/// The chat as the store holds it: the record and the header's `changeSeq`.
final class StoredChat {
  StoredChat(this.changeSeq, this.record);

  final int changeSeq;
  final ChatRecord record;
}

/// What a window last read or wrote of the chat: the header's `changeSeq` and `contentAt` it saw,
/// and which of the view's messages it already knew, by position in `view.messages`.
final class MergeBase {
  const MergeBase(this.contentAt, this.changeSeq, this.known);

  final int contentAt;
  final int changeSeq;
  final List<int> known;
}

final class MergeOutput {
  MergeOutput(this.merged, this.record, this.placed);

  final bool merged;
  final ChatRecord record;
  final List<Placed> placed;
}

bool _isRemote(Object? m) => _field(m, 'remote') == true;

/// The record to save. A turn this window only followed from another (`remote`) is never saved from
/// here. When another window saved the chat after this one last read or wrote it (the stored
/// `changeSeq` is greater than the base's) or saved a chat this one never read (no base) THAT record
/// is the truth for everything that is not this window's own: the own new messages - those not in
/// `base.known` - go after it, renumbered past its ids, each before a stored turn that began after
/// its own. Otherwise the view is saved as it is, minus the remote messages. Either way the
/// `contentAt` of the result is the greater of the stored one and the view's.
MergeOutput mergeChat({
  required ChatRecord view,
  required StoredChat? stored,
  required MergeBase? base,
  required Obj? texts,
}) {
  final viewIdx = [
    for (var i = 0; i < view.messages.length; i++)
      if (!_isRemote(view.messages[i])) i,
  ];
  final savedSince = stored != null && (base == null || stored.changeSeq > base.changeSeq);
  final contentAt = stored == null
      ? view.contentAt
      : (stored.record.contentAt > view.contentAt ? stored.record.contentAt : view.contentAt);
  if (stored == null || !savedSince) {
    return MergeOutput(
      false,
      view.copyWith(contentAt: contentAt, messages: [for (final i in viewIdx) view.messages[i]]),
      [for (final i in viewIdx) Placed(true, i)],
    );
  }
  final known = (base?.known ?? const <int>[]).toSet();
  final ownIdx = [
    for (final i in viewIdx)
      if (!known.contains(i)) i,
  ];
  final ids = _nextIds(stored.record.messages, ownIdx.length);
  final own = <_Item>[];
  for (var n = 0; n < ownIdx.length; n++) {
    final m = view.messages[ownIdx[n]];
    own.add((
      json: isObj(m) ? (Obj.of(m as Obj)..['id'] = ids[n]) : <String, Object?>{'id': ids[n]},
      item: Placed(true, ownIdx[n]),
    ));
  }
  final items = <_Item>[
    for (var i = 0; i < stored.record.messages.length; i++)
      (json: stored.record.messages[i], item: Placed(false, i)),
  ];
  final placed = _placeByTurn(items, own);
  final byView = <int, Object?>{for (final o in own) o.item.index: o.json};
  final messages = [
    for (final p in placed) p.fromView ? byView[p.index] : stored.record.messages[p.index],
  ];
  final usage = sumUsage(stored.record.usage, [
    for (final i in ownIdx)
      _field(view.messages[i], 'role') == 'assistant' ? _field(view.messages[i], 'usage') : null,
  ]);
  return MergeOutput(
    true,
    view.copyWith(
      contentAt: contentAt,
      createdAt: stored.record.createdAt,
      title: chatTitle(messages, texts),
      messages: messages,
      usage: usage,
      setUsage: true,
    ),
    placed,
  );
}

// ---- the positions

/// A position (`ord`) for each message of the result, in order. `have[i]` is the position the
/// message has now (a stored one that stays) or null (a new one). The ones that stay keep theirs
/// when they are in strictly increasing order; each run of new ones takes positions after the last
/// kept one (+1, +2, ...), before the next (-k ... -1), evenly between the two
/// (`p + ((q - p) * j) / (k + 1)`, j = 1..k), or 1..k when there is no kept one; when the result
/// is not strictly increasing (a position with no more precision, a clash) every message is
/// numbered 1..n instead - `renumbered`.
({List<double> ords, bool renumbered}) placeOrds(List<double?> have) {
  final n = have.length;
  ({List<double> ords, bool renumbered}) all() =>
      (ords: [for (var i = 0; i < n; i++) (i + 1).toDouble()], renumbered: true);
  var last = double.negativeInfinity;
  for (final h in have) {
    if (h == null) continue;
    if (!(h > last)) return all();
    last = h;
  }
  final ords = List<double>.filled(n, 0);
  var i = 0;
  while (i < n) {
    final h = have[i];
    if (h != null) {
      ords[i] = h;
      i += 1;
      continue;
    }
    var j = i;
    while (j < n && have[j] == null) {
      j += 1;
    }
    final k = j - i;
    final p = i > 0 ? ords[i - 1] : null;
    final q = j < n ? have[j] : null;
    for (var m = 1; m <= k; m++) {
      ords[i + m - 1] = p == null && q == null
          ? m.toDouble()
          : q == null
          ? p! + m
          : p == null
          ? q - (k - m + 1)
          : p + ((q - p) * m) / (k + 1);
    }
    i = j;
  }
  for (var m = 1; m < n; m++) {
    if (!(ords[m] > ords[m - 1])) return all();
  }
  return (ords: ords, renumbered: false);
}

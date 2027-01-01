// "A site's own headers" (`egress.siteHeaders`; `tools/site-keys.ts`): access a host has set up
// for one site, sent by the library and never seen by the model. This file holds what does not
// depend on the rest of the package - what a configuration may say, what a write may look like,
// and the masking of an answer that repeats a value. `egress.dart` decides which request gets the
// headers; `approval.dart` asks about writes.
// A security boundary: every rule here has a test (test/egress_site_keys_test.dart) and a
// mutation check.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import '../abort.dart';
import '../base64_lenient.dart';

/// Access set up for one site (`IEgressSiteHeaders`).
class EgressSiteHeaders {
  const EgressSiteHeaders({required this.host, required this.headers, this.write = false});

  /// One exact public host name, e.g. "api.example.com": https, port 443.
  final String host;

  /// What is sent with every request to it: a `Map<String, String>`, or a function of no
  /// arguments that answers one (or a `Future` of one). A function is called for each request
  /// (and for a write's approval card, for the names), so a key can stay in the app's own vault.
  final Object headers;

  /// POST, PUT, PATCH and DELETE are permitted for this host (default false: it is only read).
  final bool write;
}

/// Headers to send: name and value, checked and trimmed.
typedef SiteHeaderList = List<(String, String)>;

/// One configured site. The values are reachable only through [read].
class SiteKeys {
  const SiteKeys(this.host, this.write, this.read);
  final String host;
  final bool write;

  /// The headers to send now, checked and trimmed. Throws an error that says nothing of them.
  final Future<SiteHeaderList> Function(AbortSignal? signal) read;
}

/// A site's headers could not be had. The message holds nothing of them.
class SiteHeadersError implements Exception {
  SiteHeadersError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// What a write is, for the card that asks about it (`EgressSiteWrite`). Header NAMES only, never
/// a value.
class EgressSiteWrite {
  const EgressSiteWrite({
    required this.method,
    required this.url,
    required this.host,
    this.body,
    this.contentType,
    required this.headers,
  });
  final String method;

  /// The full address that would be requested (no fragment).
  final String url;
  final String host;
  final String? body;
  final String? contentType;

  /// The headers that hold a key ([siteKeyNames]).
  final List<String> headers;

  Map<String, Object?> toJson() => {
    'method': method,
    'url': url,
    'host': host,
    'body': ?body,
    'contentType': ?contentType,
    'headers': headers,
  };
}

const siteWriteMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];

/// The largest body of a write, in bytes of UTF-8.
const siteBodyMaxBytes = 100000;
const siteContentTypes = {
  'json': 'application/json',
  'text': 'text/plain; charset=utf-8',
  'form': 'application/x-www-form-urlencoded',
};

/// The shortest value that is masked in an answer. A shorter one ("1", "v3", "2024-01") is sent
/// but not looked for: it would shred the page, and it is no secret worth the name.
const siteSecretMinChars = 8;

/// What stands where a value was.
const siteMask = '[hidden]';

/// The longest value of a header, in characters (once trimmed), and the most headers of one site.
const siteHeaderMaxChars = 8192;
const siteHeadersMax = 20;
// Headers whose values are public by their meaning: they are sent, and not looked for in an
// answer - looked for, "application/json" or a version's date would shred it. With them: "If-*"
// and names ending in "-version". Any other name is taken to hold a key: when unsure, hide.
const _publicHeaders = {'accept', 'accept-language', 'cache-control', 'pragma', 'prefer', 'range'};

bool _holdsKey(String name) {
  final low = name.toLowerCase();
  return !(_publicHeaders.contains(low) || low.startsWith('if-') || low.endsWith('-version'));
}

/// The names a write's card shows: of the headers that hold a key.
List<String> siteKeyNames(SiteHeaderList headers) => [
  for (final (name, _) in headers)
    if (_holdsKey(name)) name,
];

// ── the configuration ────────────────────────────────────────────────────

final _hostLabel = RegExp(r'^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$');
final _internalName = RegExp(r'\.(?:localhost|local|internal|intranet|lan|home|corp|home\.arpa)$');
// Echoed in an error only when it has the shape of a host name: a key put in the wrong field by
// mistake is not printed back.
final _shownHost = RegExp(r'^(?=.{1,100}$)[A-Za-z0-9*-]+(?:\.[A-Za-z0-9*-]+)+\.?$');
final _notPrintable = RegExp(r'[^\x21-\x7e]');
final _letterFirst = RegExp(r'^[a-z]');
final _oneFinalDot = RegExp(r'\.$');

String _siteHost(String value, String at) {
  Never bad(String why) {
    final shown = _shownHost.hasMatch(value) ? ' "$value"' : '';
    throw ArgumentError('$at.host$shown $why');
  }

  if (value.isEmpty) bad('is missing: one exact host name');
  if (_notPrintable.hasMatch(value)) {
    bad('has spaces or non-ASCII characters (write an international name as "xn--...")');
  }
  if (value.contains('://')) bad('is a URL: give the host alone, e.g. "api.example.com"');
  if (value.contains('*')) bad('is a pattern: one exact host only');
  if (value.contains('/')) bad('has "/": neither a URL nor an address range is a host');
  if (value.contains('@')) bad('has "@": no user name belongs in a host');
  if (value.contains(':')) bad('has ":": no port (a site is https, port 443) and no IP address');
  final host = value.toLowerCase().replaceFirst(_oneFinalDot, '');
  final labels = host.split('.');
  if (host.length > 253 || !labels.every(_hostLabel.hasMatch)) bad('is not a host name');
  if (labels.length < 2 || _internalName.hasMatch(host)) {
    bad('is an internal name: a site is a public host');
  }
  // Every way of writing an IPv4 address ends in a number.
  if (!_letterFirst.hasMatch(labels.last)) {
    bad('is an IP address or a number: a site is a named public host');
  }
  return host;
}

final _headerName = RegExp(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$");
// Dropped by a browser, or changing what the request is: its identity, its framing, its method.
const _refusedHeaders = {
  'accept-charset',
  'accept-encoding',
  'connection',
  'content-encoding',
  'content-length',
  'content-type',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'forwarded',
  'host',
  'http2-settings',
  'keep-alive',
  'origin',
  'permissions-policy',
  'referer',
  'set-cookie',
  'set-cookie2',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
  'x-http-method',
  'x-http-method-override',
  'x-method-override',
  'x-real-ip',
};
const _refusedPrefixes = ['access-control-', 'proxy-', 'sec-', 'x-forwarded-'];
// Printable ASCII, space and tab: no CR, LF, NUL or other control character.
final _headerValue = RegExp(r'^[\t\x20-\x7e]*$');
// A name is printed in an error only without digits: keys have them, header names rarely.
final _shownName = RegExp(r'^[A-Za-z-]{1,40}$');

/// What is wrong with a header's name: not a header name, or one that cannot be set.
enum SiteHeaderNameProblem { name, refused }

SiteHeaderNameProblem? siteHeaderNameProblem(String name) {
  if (!_headerName.hasMatch(name)) return SiteHeaderNameProblem.name;
  final low = name.toLowerCase();
  return _refusedHeaders.contains(low) || _refusedPrefixes.any(low.startsWith)
      ? SiteHeaderNameProblem.refused
      : null;
}

/// What is wrong with a header's value: [characters] - not a string of printable ASCII on one
/// line; [length] - empty once trimmed, or longer than [siteHeaderMaxChars].
enum SiteHeaderValueProblem { characters, length }

SiteHeaderValueProblem? siteHeaderValueProblem(Object? value) {
  if (value is! String || !_headerValue.hasMatch(value)) return SiteHeaderValueProblem.characters;
  final length = value.trim().length;
  return length > 0 && length <= siteHeaderMaxChars ? null : SiteHeaderValueProblem.length;
}

/// What is wrong with one entry of `egress.siteHeaders`, judged without throwing, for a settings
/// form. A value is never part of it. [field]: `host`; `headers` (none, or more than
/// [siteHeadersMax]); `header` - [name] as given, and [problem] `name`, `refused` or `twice`.
class SiteEntryProblem {
  const SiteEntryProblem(this.field, {this.name, this.problem});
  final String field;
  final String? name;
  final String? problem;
}

/// The first thing wrong with a site's entry, or null. [headers] are the names alone; left out,
/// the host alone is judged. That no two entries have one host is the list's rule, not an entry's.
SiteEntryProblem? siteEntryProblem({required String host, List<String>? headers}) {
  try {
    _siteHost(host, 'egress.siteHeaders');
  } on ArgumentError {
    return const SiteEntryProblem('host');
  }
  if (headers == null) return null;
  if (headers.isEmpty || headers.length > siteHeadersMax) return const SiteEntryProblem('headers');
  final seen = <String>{};
  for (final name in headers) {
    final wrong = siteHeaderNameProblem(name)?.name;
    if (wrong != null) return SiteEntryProblem('header', name: name, problem: wrong);
    if (!seen.add(name.toLowerCase())) {
      return SiteEntryProblem('header', name: name, problem: 'twice');
    }
  }
  return null;
}

/// The one place header names and values are judged. Throws without repeating a value.
SiteHeaderList checkSiteHeaders(Object? value, [String at = 'egress.siteHeaders']) {
  if (value is! Map) {
    throw ArgumentError('$at.headers must be an object of names and values, or a function');
  }
  if (value.isEmpty || value.length > siteHeadersMax) {
    throw ArgumentError('$at.headers needs 1 to $siteHeadersMax headers');
  }
  final seen = <String>{};
  final out = <(String, String)>[];
  var i = 0;
  for (final entry in value.entries) {
    final name = entry.key;
    i += 1;
    final which = name is String && _shownName.hasMatch(name) ? '"$name"' : 'number $i';
    final wrong = name is String ? siteHeaderNameProblem(name) : SiteHeaderNameProblem.name;
    if (name is! String || wrong == SiteHeaderNameProblem.name) {
      throw ArgumentError('$at.headers: header $which has a name that is not a header name');
    }
    final low = name.toLowerCase();
    if (wrong == SiteHeaderNameProblem.refused) {
      final prefix = _refusedPrefixes.where(low.startsWith).firstOrNull;
      throw ArgumentError(
        '$at.headers: a "${prefix != null ? '$prefix*' : low}" header cannot be set (a browser drops it, or it changes what the request is)',
      );
    }
    if (!seen.add(low)) throw ArgumentError('$at.headers: header $which is given twice');
    final raw = entry.value;
    final bad = siteHeaderValueProblem(raw);
    if (bad == SiteHeaderValueProblem.characters) {
      throw ArgumentError(
        '$at.headers: the value of header $which must be a string of printable ASCII, with no line break or other control character',
      );
    }
    if (bad != null) {
      throw ArgumentError(
        '$at.headers: the value of header $which is empty or longer than $siteHeaderMaxChars characters',
      );
    }
    final trimmed = (raw! as String).trim();
    out.add((name, trimmed));
  }
  return out;
}

/// Check `egress.siteHeaders` when the policy is resolved: whatever cannot work is refused here,
/// never dropped. A value given as a map is checked now; a function's on every call.
List<SiteKeys> resolveSiteKeys(List<EgressSiteHeaders>? list) {
  if (list == null) return const [];
  final seen = <String>{};
  final out = <SiteKeys>[];
  for (var i = 0; i < list.length; i += 1) {
    final entry = list[i];
    final at = 'egress.siteHeaders[$i]';
    final host = _siteHost(entry.host, at);
    if (!seen.add(host)) throw ArgumentError('$at.host "$host" is configured twice');
    final source = entry.headers;
    if (source is! Function) {
      final checked = checkSiteHeaders(source, at);
      out.add(SiteKeys(host, entry.write, (_) async => [...checked]));
      continue;
    }
    if (source is! Object? Function()) {
      throw ArgumentError('$at.headers must be an object of names and values, or a function');
    }
    out.add(
      SiteKeys(host, entry.write, (signal) async {
        try {
          return checkSiteHeaders(await raceAbort(Future<Object?>.sync(source), signal));
        } on Object {
          signal?.throwIfAborted();
          // Nothing of what the function threw or returned is in the error: it may hold the key.
          throw SiteHeadersError(
            'the access headers set up for $host could not be read. Do not retry; tell the user.',
          );
        }
      }),
    );
  }
  return out;
}

// ── writes ───────────────────────────────────────────────────────────────

/// The method a call's input asks for, `GET` without one; null for anything else.
String? siteMethodOf(Object? input) {
  final given = input is Map ? input['method'] : null;
  if (given == null) return 'GET';
  if (given is! String) return null;
  final method = given.toUpperCase();
  return method == 'GET' || siteWriteMethods.contains(method) ? method : null;
}

/// What a call asks to send, or why it cannot: [error] is set, or [method] with what goes.
class SiteRequestPlan {
  const SiteRequestPlan(this.method, {this.body, this.contentType}) : error = null;
  const SiteRequestPlan.refused(String this.error) : method = '', body = null, contentType = null;
  final String method;
  final String? body;
  final String? contentType;
  final String? error;
}

/// What a call's input asks to send: judged here for the consent gate and for the request.
SiteRequestPlan planSiteRequest(Object? input) {
  final method = siteMethodOf(input);
  if (method == null) {
    return const SiteRequestPlan.refused('method must be GET, POST, PUT, PATCH or DELETE');
  }
  final body = input is Map ? input['body'] : null;
  final contentType = input is Map ? input['contentType'] : null;
  // Some models fill every field: an empty string is no body for a GET.
  if (body == null || (method == 'GET' && body == '')) return SiteRequestPlan(method);
  if (method == 'GET') return const SiteRequestPlan.refused('a GET has no body');
  if (body is! String) return const SiteRequestPlan.refused('body must be a string');
  if (utf8.encode(body).length > siteBodyMaxBytes) {
    return const SiteRequestPlan.refused('body is larger than $siteBodyMaxBytes bytes');
  }
  final kind = contentType ?? 'json';
  if (kind is! String || !siteContentTypes.containsKey(kind)) {
    return const SiteRequestPlan.refused('contentType must be "json", "text" or "form"');
  }
  return SiteRequestPlan(method, body: body, contentType: siteContentTypes[kind]);
}

/// Whether a call asks a tool that only reads for more than that: a method other than GET, or a
/// body. An empty field is none (some models fill every field).
bool asksToWrite(Object? input) {
  if (input is! Map) return false;
  bool absent(Object? v) => v == null || v == '';
  final method = input['method'];
  return !absent(input['body']) || !(absent(method) || '$method'.toUpperCase() == 'GET');
}

/// The refusal of such a call.
const siteReadOnly =
    'egress denied: this tool only reads here (a GET with no body) - nothing was sent or changed';

/// What "Always" for a write is remembered under: this host's writes, and nothing else.
String siteWriteGrant(String host) => 'web_fetch\u0000write\u0000$host';

/// Added to the error of a write whose outcome cannot be known.
const siteWriteUnknown = '. The request may have taken effect: check before sending it again.';

/// What the tool's description says of the sites (run-stable: the configuration alone).
String siteDescription(List<SiteKeys> sites) {
  final written = [
    for (final s in sites)
      if (s.write) s.host,
  ];
  final read = [
    for (final s in sites)
      if (!s.write) s.host,
  ];
  return 'Access is set up (over https) for these sites, and it is added to each request to them for you: never ask for a key, and never put one in an address or a body. '
      '${written.isNotEmpty ? 'You can read and write (method POST, PUT, PATCH or DELETE, with body and contentType): ${written.join(', ')}. ' : ''}'
      '${read.isNotEmpty ? 'Reading only (GET): ${read.join(', ')}. ' : ''}'
      'A request to one of them that is redirected is not followed. ';
}

// ── masking ──────────────────────────────────────────────────────────────

/// A byte string to look for, and how much of its start is enough to hide at the very end.
class SiteSecret {
  const SiteSecret(this.bytes, this.partial);

  /// One code unit per byte.
  final String bytes;
  final int partial;
}

const _partialMin = 4;
// The words before a credential in a header value. For `Authorization` any first word is one.
final _scheme = RegExp(
  r'^(?:bearer|basic|token|key|apikey|api-key|bot|ssws|splunk|geniekey)[ \t]+',
  caseSensitive: false,
);
final _authScheme = RegExp(r'^[A-Za-z][A-Za-z0-9._-]*[ \t]+');
final _base64Padding = RegExp(r'=+$');
final _percentPair = RegExp('%[0-9A-F]{2}');

String _unpadded(List<int> bytes) => base64.encode(bytes).replaceFirst(_base64Padding, '');

// The encodings written most often, looked for as they are: reading through them alone misses one
// whose first characters an earlier "%" or "\" takes.
List<String> _written(String bytes) {
  final url = Uri.encodeComponent(bytes);
  final quoted = jsonEncode(bytes);
  final json = quoted.substring(1, quoted.length - 1);
  return [
    url,
    url.replaceAllMapped(_percentPair, (m) => m[0]!.toLowerCase()),
    url.replaceAll('%20', '+'),
    json,
    json.replaceAll('/', r'\/'),
  ];
}

/// Every form of the keys' values that is looked for: the value, the value without its
/// "Bearer "/"Basic "/"Token " (or other) word, a Basic credential decoded, and the base64 of
/// each - also as a part of a longer encoded string, at each of the three alignments - and the
/// usual URL-encoded and JSON-escaped forms; unusual ones are found by reading the answer through
/// those codings.
List<SiteSecret> siteSecrets(SiteHeaderList headers) {
  final found = <String, int>{};
  void add(String bytes, [int partial = _partialMin]) {
    if (bytes.length < siteSecretMinChars) return;
    found[bytes] = math.min(partial, found[bytes] ?? partial);
  }

  void withBase64(String bytes, [int partial = _partialMin]) {
    if (bytes.length < siteSecretMinChars) return;
    add(bytes, partial);
    for (final form in _written(bytes)) {
      add(form, partial);
    }
    final codes = latin1.encode(bytes);
    final forms = [_unpadded(codes)];
    // Inside a longer string the value starts 0, 1 or 2 bytes into a group of three: the
    // characters that depend on the value alone.
    for (var skip = 0; skip < 3; skip += 1) {
      final all = base64.encode([...Uint8List(skip), ...codes]);
      forms.add(all.substring((skip * 4 / 3).ceil(), (skip + bytes.length) * 4 ~/ 3));
    }
    for (final form in forms) {
      add(form);
      add(form.replaceAll('+', '-').replaceAll('/', '_'));
    }
  }

  for (final (name, value) in headers) {
    if (!_holdsKey(name)) continue;
    final word = (name.toLowerCase() == 'authorization' ? _authScheme : _scheme).firstMatch(
      value,
    )?[0];
    withBase64(value, word != null ? word.length + _partialMin : _partialMin);
    final rest = word != null ? value.substring(word.length).trim() : value;
    if (word != null) withBase64(rest);
    if (word != null && word.toLowerCase().startsWith('basic')) {
      String? pair;
      try {
        pair = String.fromCharCodes(base64DecodeLenient(rest));
      } on FormatException {
        pair = null;
      }
      if (pair != null) {
        final colon = pair.indexOf(':');
        withBase64(pair);
        if (colon >= 0) {
          withBase64(pair.substring(0, colon));
          withBase64(pair.substring(colon + 1));
        }
      }
    }
  }
  return [for (final e in found.entries) SiteSecret(e.key, e.value)];
}

/// The masking of one answer as it arrives.
abstract class SiteMaskStream {
  /// The bytes that are settled; the end of what was given is held until more arrives.
  Uint8List push(List<int> chunk);

  /// The rest. A value begun at the very end is hidden too.
  Uint8List end();
}

// A symbol read from the answer, with the bytes of the answer it was read from.
typedef _Sink = void Function(int byte, int start, int end);
// One way of reading the answer, byte by byte. An escape left unfinished at the very end is not
// read at all: what was begun before it is then hidden to the end.
typedef _Reading = void Function(int byte, int at);
// The longest run of bytes one symbol may be read from, "&#x0000061;" and the like.
const _symbolBytes = 12;

bool _isHex(int c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);

void _emitCodePoint(int code, int start, int end, _Sink sink) {
  if (code < 0x80) return sink(code, start, end);
  for (final byte in utf8.encode(String.fromCharCode(code))) {
    sink(byte, start, end);
  }
}

_Reading _percentReading(_Sink sink, bool plus) {
  var held = <int>[];
  var from = 0;
  void flush() {
    for (var i = 0; i < held.length; i += 1) {
      sink(held[i], from + i, from + i);
    }
    held = [];
  }

  void push(int byte, int at) {
    if (held.isEmpty) {
      if (byte == 37) {
        held = [byte];
        from = at;
      } else {
        sink(plus && byte == 43 ? 32 : byte, at, at);
      }
      return;
    }
    if (!_isHex(byte)) {
      flush();
      push(byte, at);
      return;
    }
    held.add(byte);
    if (held.length == 3) {
      sink(int.parse(String.fromCharCodes(held, 1), radix: 16), from, at);
      held = [];
    }
  }

  return push;
}

const _jsonEscapes = {
  34: 34, // "
  47: 47, // /
  92: 92, // \
  98: 8,
  102: 12,
  110: 10,
  114: 13,
  116: 9,
};

_Reading _jsonReading(_Sink sink) {
  var held = <int>[];
  var from = 0;
  void flush() {
    for (var i = 0; i < held.length; i += 1) {
      sink(held[i], from + i, from + i);
    }
    held = [];
  }

  void push(int byte, int at) {
    if (held.isEmpty) {
      if (byte == 92) {
        held = [byte];
        from = at;
      } else {
        sink(byte, at, at);
      }
      return;
    }
    if (held.length == 1) {
      final escaped = _jsonEscapes[byte];
      if (byte == 117) {
        held.add(byte);
      } else if (escaped != null) {
        held = [];
        sink(escaped, from, at);
      } else {
        flush();
        push(byte, at);
      }
      return;
    }
    if (!_isHex(byte)) {
      flush();
      push(byte, at);
      return;
    }
    held.add(byte);
    if (held.length == 6) {
      final code = int.parse(String.fromCharCodes(held, 2), radix: 16);
      held = [];
      _emitCodePoint(code, from, at, sink);
    }
  }

  return push;
}

const _namedEntities = {
  'amp': 38,
  'lt': 60,
  'gt': 62,
  'quot': 34,
  'apos': 39,
  'plus': 43,
  'sol': 47,
  'equals': 61,
  'lowbar': 95,
  'period': 46,
};
final _hexEntity = RegExp(r'^#x[0-9a-f]+$', caseSensitive: false);
final _decimalEntity = RegExp(r'^#\d+$');

_Reading _entityReading(_Sink sink) {
  var held = <int>[];
  var from = 0;
  void flush() {
    for (var i = 0; i < held.length; i += 1) {
      sink(held[i], from + i, from + i);
    }
    held = [];
  }

  void push(int byte, int at) {
    if (held.isEmpty) {
      if (byte == 38) {
        held = [byte];
        from = at;
      } else {
        sink(byte, at, at);
      }
      return;
    }
    if (byte == 59) {
      final name = String.fromCharCodes(held, 1);
      final code = _hexEntity.hasMatch(name)
          ? int.tryParse(name.substring(2), radix: 16)
          : _decimalEntity.hasMatch(name)
          ? int.tryParse(name.substring(1))
          : _namedEntities[name];
      if (code != null && code >= 0 && code < 0x110000) {
        held = [];
        _emitCodePoint(code, from, at, sink);
        return;
      }
    }
    final inName =
        byte == 35 || (byte >= 48 && byte <= 57) || ((byte | 32) >= 97 && (byte | 32) <= 122);
    if (!inName || held.length >= _symbolBytes - 1) {
      flush();
      push(byte, at);
      return;
    }
    held.add(byte);
  }

  return push;
}

// Bytes left out: the zeros of UTF-16, the backslashes of a string escaped more than once.
_Reading _skippingReading(_Sink sink, int skipped, void Function() gap) {
  var run = 0;
  return (byte, at) {
    if (byte != skipped) {
      run = 0;
      sink(byte, at, at);
    } else if ((run += 1) == 8) {
      gap();
    }
  };
}

/// Hides the secrets in an answer, as bytes or as text: the values as they are, and read through
/// percent-encoding, JSON escapes, HTML entities, UTF-16 zeros and repeated backslashes, also
/// when split across chunks. One automaton over all of them, so the time is linear in the size of
/// the answer whatever it holds.
class SiteMasker {
  SiteMasker._(List<SiteSecret> secrets) {
    _longest = secrets.fold(0, (m, s) => math.max(m, s.bytes.length));
    _spaced = secrets.any((s) => s.bytes.contains(' '));
    // Aho-Corasick over the secrets.
    for (final secret in secrets) {
      final bytes = secret.bytes;
      var state = 0;
      for (var i = 0; i < bytes.length; i += 1) {
        final c = bytes.codeUnitAt(i);
        var to = _next[state][c];
        if (to == null) {
          to = _next.length;
          _next.add({});
          _fail.add(0);
          _whole.add(0);
          _begun.add(0);
          _next[state][c] = to;
        }
        state = to;
        if (i + 1 >= secret.partial && i + 1 < bytes.length) _begun[state] = i + 1;
      }
      _whole[state] = bytes.length;
    }
    final queue = [..._next[0].values];
    for (var i = 0; i < queue.length; i += 1) {
      final state = queue[i];
      for (final e in _next[state].entries) {
        _fail[e.value] = _step(_fail[state], e.key);
        queue.add(e.value);
      }
      if (_whole[state] == 0) _whole[state] = _whole[_fail[state]];
      if (_begun[state] == 0) _begun[state] = _begun[_fail[state]];
    }
  }

  final List<Map<int, int>> _next = [{}];
  final List<int> _fail = [0];
  final List<int> _whole = [0]; // the longest secret that ends in this state
  final List<int> _begun = [0]; // the longest beginning of one worth hiding at the very end
  late final int _longest;
  late final bool _spaced;

  int _step(int from, int c) {
    var state = from;
    while (true) {
      final to = _next[state][c];
      if (to != null) return to;
      if (state == 0) return 0;
      state = _fail[state];
    }
  }

  SiteMaskStream stream() => _MaskStream(this, null);

  String text(String value) {
    var hit = false;
    final s = _MaskStream(this, () => hit = true);
    final head = s.push(utf8.encode(value));
    final tail = s.end();
    if (!hit) return value;
    return utf8.decode([...head, ...tail], allowMalformed: true);
  }
}

class _MaskStream implements SiteMaskStream {
  _MaskStream(this._masker, this._found) {
    _readings = [
      _reading(
        (sink, _) =>
            (byte, at) => sink(byte, at, at),
      ),
      _reading((sink, _) => _percentReading(sink, _masker._spaced)),
      _reading((sink, _) => _jsonReading(sink)),
      _reading((sink, _) => _entityReading(sink)),
      _reading((sink, gap) => _skippingReading(sink, 0, gap)),
      _reading((sink, gap) => _skippingReading(sink, 92, gap)),
    ];
  }

  final SiteMasker _masker;
  final void Function()? _found;
  late final List<_Reading> _readings;
  final List<void Function()> _partials = [];
  final Map<int, int> _covers = {}; // first byte -> last byte to hide
  var _buffer = Uint8List(0);
  var _size = 0;
  var _base = 0; // the position of _buffer[0] in the answer
  var _at = 0; // the position of the next byte
  var _coveredTo = -1;
  var _inside = false;

  static final _mask = utf8.encode(siteMask);
  static final _nothing = Uint8List(0);

  // Nothing before this many bytes from the end can still become part of a match.
  late final int _hold = _masker._longest * _symbolBytes + _symbolBytes;

  void _cover(int start, int end) {
    _found?.call();
    _covers[start] = math.max(end, _covers[start] ?? end);
  }

  _Reading _reading(_Reading Function(_Sink sink, void Function() gap) make) {
    var state = 0;
    var count = 0;
    final longest = _masker._longest;
    final starts = List<int>.filled(longest, 0);
    final made = make(
      (c, start, end) {
        state = _masker._step(state, c);
        starts[count % longest] = start;
        final length = _masker._whole[state];
        if (length != 0) _cover(starts[(count - length + 1) % longest], end);
        count += 1;
      },
      () {
        state = 0;
      },
    );
    _partials.add(() {
      final length = _masker._begun[state];
      if (length != 0) _cover(starts[(count - length) % longest], _at - 1);
    });
    return made;
  }

  // Everything before `limit` is settled.
  Uint8List _release(int limit) {
    final count = limit - _base;
    if (count <= 0) return _nothing;
    final out = Uint8List(count * 3 + _mask.length);
    var n = 0;
    for (var i = 0; i < count; i += 1) {
      final position = _base + i;
      final end = _covers.remove(position);
      if (end != null && end > _coveredTo) _coveredTo = end;
      if (position <= _coveredTo) {
        if (!_inside) {
          out.setAll(n, _mask);
          n += _mask.length;
          _inside = true;
        }
      } else {
        out[n] = _buffer[i];
        n += 1;
        _inside = false;
      }
    }
    _buffer.setRange(0, _size - count, _buffer, count);
    _size -= count;
    _base = limit;
    return Uint8List.sublistView(out, 0, n);
  }

  @override
  Uint8List push(List<int> chunk) {
    if (_size + chunk.length > _buffer.length) {
      final grown = Uint8List(math.max(_size + chunk.length, _buffer.length * 2));
      grown.setRange(0, _size, _buffer);
      _buffer = grown;
    }
    _buffer.setRange(_size, _size + chunk.length, chunk);
    _size += chunk.length;
    for (var i = 0; i < chunk.length; i += 1, _at += 1) {
      for (final read in _readings) {
        read(chunk[i], _at);
      }
    }
    // In large pieces: moving what is held costs as much as it is long.
    return _size >= _hold * 2 ? _release(_at - _hold) : _nothing;
  }

  @override
  Uint8List end() {
    for (final partial in _partials) {
      partial();
    }
    return _release(_at);
  }
}

/// The masker of [secrets]; null when there is nothing to look for.
SiteMasker? createSiteMasker(List<SiteSecret> secrets) =>
    secrets.isEmpty ? null : SiteMasker._(secrets);

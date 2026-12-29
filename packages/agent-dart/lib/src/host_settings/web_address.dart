// An http(s) address as a browser writes it, for the address on a consent card
// (`createHostSettings`): Dart's `Uri` percent-encodes an internationalised host where a browser
// writes punycode, so a look-alike would not be seen for what it is. A copy of `agent-flutter`'s
// `whatwgHref` (the same rules, held by agent-flutter's test/host_settings_widgets_test.dart):
// change both. STRICTER than a browser, never looser.

import 'dart:convert';

/// The href a WHATWG URL parser gives an absolute http(s) URL - lowercased scheme and host, an
/// internationalised host in punycode, the default port dropped, an empty path as `/`, what a
/// browser percent-encodes encoded - or null when it does not parse as one. STRICTER than a
/// browser, never looser: where this port cannot be sure it writes what a browser writes (an IPv4
/// address in another notation, `.` / `..` segments, a host name with characters an IDNA mapping
/// would change), it answers null - such a link is refused, never shown differently.
String? whatwgHref(String input) {
  final trimmed = input
      .replaceFirst(RegExp(r'^[\x00-\x20]+'), '')
      .replaceFirst(RegExp(r'[\x00-\x20]+$'), '');
  final noTabs = trimmed.replaceAll(RegExp('[\t\n\r]'), '');
  final m = RegExp(r'^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$', dotAll: true).firstMatch(noTabs);
  if (m == null) return null;
  final scheme = m.group(1)!.toLowerCase();
  if (scheme != 'http' && scheme != 'https') return null;
  var rest = m.group(2)!;
  // Before the query, a backslash is a slash (a special scheme).
  final q = RegExp(r'[?#]').firstMatch(rest)?.start ?? rest.length;
  rest = rest.substring(0, q).replaceAll(_bs, '/') + rest.substring(q);
  rest = rest.replaceFirst(RegExp(r'^/*'), '');
  final end = RegExp(r'[/?#]').firstMatch(rest)?.start ?? rest.length;
  var authority = rest.substring(0, end);
  final tail = rest.substring(end);
  var userinfo = '';
  final at = authority.lastIndexOf('@');
  if (at >= 0) {
    final info = authority.substring(0, at);
    authority = authority.substring(at + 1);
    if (info.isNotEmpty && info != ':') {
      if (RegExp(r'[^A-Za-z0-9\-._~!$&()*+,;=:%]').hasMatch(info)) return null;
      userinfo = '${info.endsWith(':') ? info.substring(0, info.length - 1) : info}@';
    }
  }
  final pm = RegExp(r'^(.*?)(?::([0-9]*))?$').firstMatch(authority)!;
  final host = pm.group(1)!;
  var port = pm.group(2);
  if (host.isEmpty) return null;
  final ascii = _toAsciiHost(host);
  if (ascii == null) return null;
  if (port != null && port.isNotEmpty) {
    final n = int.tryParse(port);
    if (n == null || n > 65535) return null;
    port = (scheme == 'http' && n == 80) || (scheme == 'https' && n == 443) ? null : '$n';
  } else {
    port = null;
  }
  final hash = tail.indexOf('#');
  final beforeHash = hash < 0 ? tail : tail.substring(0, hash);
  final fragment = hash < 0 ? null : tail.substring(hash + 1);
  final qi = beforeHash.indexOf('?');
  var path = qi < 0 ? beforeHash : beforeHash.substring(0, qi);
  final query = qi < 0 ? null : beforeHash.substring(qi + 1);
  if (path.isEmpty) path = '/';
  final dots = RegExp(r'^(?:\.|%2e){1,2}$', caseSensitive: false);
  if (path.split('/').any(dots.hasMatch)) return null;
  return '$scheme://$userinfo$ascii${port != null ? ':$port' : ''}'
      '${_encode(path, ' "<>`{}')}'
      '${query == null ? '' : '?${_encode(query, ' "#<>\'')}'}'
      '${fragment == null ? '' : '#${_encode(fragment, ' "<>`')}'}';
}

const _bs = '\\';

String _encode(String s, String set) {
  final out = StringBuffer();
  for (final r in s.runes) {
    final c = String.fromCharCode(r);
    if (r < 0x20 || r > 0x7e || set.contains(c)) {
      for (final b in utf8.encode(c)) {
        out.write('%${b.toRadixString(16).toUpperCase().padLeft(2, '0')}');
      }
    } else {
      out.write(c);
    }
  }
  return out.toString();
}

final _asciiHost = RegExp(r'^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?$');
final _ipv4 = RegExp(r'^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$');
final _numericLast = RegExp(r'(?:^|\.)(?:[0-9]+|0x[0-9a-f]*)$');

String? _toAsciiHost(String host) {
  if (host.startsWith('[')) {
    // An IPv6 literal: only in the compressed, lowercase form a browser writes.
    return RegExp(r'^\[[0-9a-f:]+\]$').hasMatch(host) ? host : null;
  }
  if (host.contains('%')) return null;
  // Characters IDNA maps or treats as dots, combining marks (no NFC here): not sure, refused.
  if (RegExp('[\u3002\uff0e\uff61\uff00-\uffef\u0300-\u036f\u200b-\u200f\u00ad]').hasMatch(host)) {
    return null;
  }
  final ascii = host
      .toLowerCase()
      .split('.')
      .map((label) => RegExp(r'^[\x00-\x7f]*$').hasMatch(label) ? label : 'xn--${_punycode(label)}')
      .join('.');
  if (!_asciiHost.hasMatch(ascii)) return null;
  final bare = ascii.endsWith('.') ? ascii.substring(0, ascii.length - 1) : ascii;
  if (_numericLast.hasMatch(bare)) {
    return _ipv4.hasMatch(ascii) && ascii.split('.').every((p) => int.parse(p) <= 255)
        ? ascii
        : null;
  }
  return ascii;
}

String _punycode(String input) {
  const base = 36, tMin = 1, tMax = 26, skew = 38, damp = 700, initialBias = 72;
  final cps = input.runes.toList();
  final out = StringBuffer();
  for (final c in cps) {
    if (c < 0x80) out.writeCharCode(c);
  }
  var h = out.length;
  final b = h;
  if (b > 0) out.write('-');
  var n = 128, delta = 0, bias = initialBias;
  int adapt(int delta, int numPoints, bool first) {
    delta = first ? delta ~/ damp : delta ~/ 2;
    delta += delta ~/ numPoints;
    var k = 0;
    while (delta > ((base - tMin) * tMax) ~/ 2) {
      delta ~/= base - tMin;
      k += base;
    }
    return k + (base - tMin + 1) * delta ~/ (delta + skew);
  }

  String digit(int d) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);
  while (h < cps.length) {
    var m = 0x7fffffff;
    for (final c in cps) {
      if (c >= n && c < m) m = c;
    }
    delta += (m - n) * (h + 1);
    n = m;
    for (final c in cps) {
      if (c < n) delta++;
      if (c == n) {
        var q = delta;
        for (var k = base; ; k += base) {
          final t = k <= bias ? tMin : (k >= bias + tMax ? tMax : k - bias);
          if (q < t) break;
          out.write(digit(t + (q - t) % (base - t)));
          q = (q - t) ~/ (base - t);
        }
        out.write(digit(q));
        bias = adapt(delta, h + 1, h == b);
        delta = 0;
        h++;
      }
    }
    delta++;
    n++;
  }
  return out.toString();
}

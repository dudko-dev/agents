// What a call of a tool addresses - mail addresses, hosts, long numbers - compared with a text it
// may come from however either writes it. Not seen: base64, and addresses spelled out ("user (at)
// host"). A port of agent-web-ui's `voice/addresses.ts`.

import '../../state/json.dart' show jsStringify;

typedef _Addresses = ({Set<String> mails, Set<String> hosts, Set<String> numbers});

const _letter = r'[\p{L}\p{N}]';
const _label =
    '$_letter(?:'
    r'[\p{L}\p{N}_-]*'
    '$_letter)?';
const _local = r'\p{L}\p{N}._+\-';
// (The lookbehind keeps a long run of letters from being tried at each of them.)
final _mail = RegExp(
  '(?<![$_local])[$_local]*@$_label(?:'
  r'\.'
  '$_label)*',
  unicode: true,
);
// A host after `://` needs no dot. What follows a slash alone is a path.
final _host = RegExp(
  '(//$_label(?:'
  r'\.'
  '$_label)*|'
  r'(?<![\p{L}\p{N}_./\\\-])'
  '(?:$_label'
  r'\.)+(?:xn--[a-z0-9\-]+|\p{L}{2,}))(?![\p{L}\p{N}_\-])(:\d+)?'
  r'''(/[^\s"'`<>]*)?''',
  unicode: true,
);
const _day = r'(?:0?[1-9]|[12]\d|3[01])';
const _month = '(?:0?[1-9]|1[0-2])';
final _time = RegExp(
  r'(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?(?![\d:])',
);
const _year = r'(?:19|20)\d{2}';
final _date = RegExp(
  r'(?<![\d+]|\d[ ./-])(?:'
  '$_year([./-])$_month'
  r'\1'
  '$_day|$_day([./-])$_month'
  r'\2'
  '$_year|$_month([./-])$_day'
  r'\3'
  '$_year)'
  r'(?![ ./-]?\d)',
);
final _number = RegExp('\\d(?:[ \t\u00a0().\\/-]{0,3}\\d)+');
const _numberDigits = 5;

/// Endings of files that no host has.
final _file = RegExp(
  r'\.(?:js|jsx|ts|tsx|json|csv|tsv|txt|html?|css|xml|ya?ml|pdf|docx?|xlsx?|pptx?|odt|ods|png|jpe?g|gif|svg|webp|mp3|wav|ogg|mp4)$',
);

final _escapes = RegExp('(?:%[0-9a-f]{2})+', caseSensitive: false);
final _login = RegExp(r'''//[^\s/@"']*@''');
final _leading = RegExp('^[._+-]+');
final _query = RegExp('[?&=#]');
final _slashes = RegExp('^//');
final _www = RegExp(r'^www\.');
final _beforeTime = RegExp(r'(\d)t(?=\d{1,2}:)');
final _notDigit = RegExp(r'\D');

String _decoded(String text) => text.replaceAllMapped(_escapes, (m) {
  try {
    return Uri.decodeComponent(m[0]!);
  } catch (_) {
    return m[0]!;
  }
});

/// [isFile]: a bare name that is a file, not a host.
_Addresses _addressesIn(String raw, [bool Function(String name)? isFile]) {
  final found = (mails: <String>{}, hosts: <String>{}, numbers: <String>{});
  final rest = _decoded(raw)
      .toLowerCase()
      // `https://user:key@host`.
      .replaceAll(_login, '//')
      .replaceAllMapped(_mail, (m) {
        found.mails.add(m[0]!.replaceFirst(_leading, ''));
        return '\n';
      })
      // The values of a query are texts of their own.
      .replaceAll(_query, '\n')
      .replaceAllMapped(_host, (m) {
        final host = m[1]!;
        final path = m[3];
        final bare = !host.startsWith('//') && m[2] == null && path == null;
        if (!bare || !(isFile?.call(host) ?? false)) {
          found.hosts.add(host.replaceFirst(_slashes, '').replaceFirst(_www, ''));
        }
        // A number of the path is one still.
        return '\n${path ?? ''}';
      })
      .replaceAllMapped(_beforeTime, (m) => '${m[1]}\n')
      .replaceAll(_time, '\n')
      .replaceAll(_date, '\n');
  for (final m in _number.allMatches(rest)) {
    final digits = m[0]!.replaceAll(_notDigit, '');
    if (digits.length >= _numberDigits) found.numbers.add(digits);
  }
  return found;
}

/// Every key and value of an input, a line each.
String _textsOf(Object? input) {
  final texts = <String>[];
  void add(String key, Object? value) {
    texts.add(key);
    switch (value) {
      case final Map<Object?, Object?> map:
        map.forEach((key, value) => add('$key', value));
      case final Iterable<Object?> list:
        for (final (i, value) in list.indexed) {
          add('$i', value);
        }
      case null:
        break;
      case final String text:
        texts.add(text);
      default:
        texts.add(jsStringify(value));
    }
  }

  add('', input);
  return texts.join('\n');
}

/// Whether the input has an address, a host or a long number of [others] that [said], the person's
/// own words, do not have. [files]: the names of the workspace's files, in lower case.
bool addressesOthers(Object? input, String others, String said, Set<String> files) {
  final used = _addressesIn(
    _textsOf(input),
    (name) => _file.hasMatch(name) || files.contains(name),
  );
  _Addresses of(String text) {
    final found = _addressesIn(text);
    // `{ user, domain }`: a mail address in two parts.
    for (final mail in found.mails) {
      found.hosts.add(mail.substring(mail.indexOf('@') + 1));
    }
    return found;
  }

  final from = of(others);
  final own = of(said);
  return used.mails.any((mail) => from.mails.contains(mail) && !own.mails.contains(mail)) ||
      used.hosts.any((host) => from.hosts.contains(host) && !own.hosts.contains(host)) ||
      // Also a part of one, or one with more digits beside it.
      used.numbers.any(
        (number) => from.numbers.any((other) {
          final same = other.contains(number)
              ? number
              : number.contains(other)
              ? other
              : null;
          return same != null && !own.numbers.any((n) => n.contains(same));
        }),
      );
}

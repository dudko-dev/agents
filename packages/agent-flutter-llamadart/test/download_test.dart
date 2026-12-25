// The model download's guards, against a scripted HTTP client: no network, no model file. Every
// test named "guard:" has a mutation check (break the guard in `lib/src/download.dart`, see this
// test fail) - CLAUDE.md lists them.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter_llamadart/src/download.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

typedef Handler = FutureOr<http.StreamedResponse> Function(http.BaseRequest request);

/// A client that answers from [handler] and keeps what it was asked.
class Scripted {
  Scripted(this.handler);
  Handler handler;
  final requests = <http.BaseRequest>[];
  late final http.Client client = MockClient.streaming((request, _) async {
    requests.add(request);
    return handler(request);
  });
}

http.StreamedResponse answer(
  List<int> body, {
  int status = 200,
  Map<String, String> headers = const {},
  bool announce = true,
  int? announced,
  int chunk = 7,
}) {
  final pieces = <List<int>>[
    for (var i = 0; i < body.length; i += chunk)
      body.sublist(i, i + chunk > body.length ? body.length : i + chunk),
  ];
  return http.StreamedResponse(
    Stream.fromIterable(pieces),
    status,
    headers: headers,
    contentLength: announce ? (announced ?? body.length) : null,
  );
}

http.StreamedResponse redirect(String to, [int status = 302]) =>
    http.StreamedResponse(const Stream.empty(), status, headers: {'location': to});

String hexOf(List<int> bytes) => sha256.convert(bytes).toString();

Matcher refused(String code) =>
    throwsA(isA<ModelDownloadError>().having((e) => e.code, 'code', code));

void main() {
  late Directory dir;
  final body = utf8.encode('GGUF' * 64); // 256 bytes
  final url = Uri.parse('https://models.example/owner/repo/resolve/abc/tiny.gguf');

  ModelDownloadPolicy policy({Set<String>? hosts, int maxBytes = 4096, int maxRedirects = 5}) =>
      ModelDownloadPolicy(
        directory: dir.path,
        maxBytes: maxBytes,
        allowedHosts: hosts,
        maxRedirects: maxRedirects,
        idleTimeout: const Duration(seconds: 5),
      );

  List<String> filesIn() => [for (final f in dir.listSync(recursive: true)) p.basename(f.path)];

  setUp(() => dir = Directory.systemTemp.createTempSync('llamadart-download-'));
  tearDown(() => dir.deleteSync(recursive: true));

  group('one download at a time', () {
    test('guard: two downloads of one address never write the part together', () async {
      final first = StreamController<List<int>>();
      var asked = 0;
      final s = Scripted((_) {
        asked += 1;
        return asked == 1
            ? http.StreamedResponse(first.stream, 200, contentLength: body.length)
            : answer(body);
      });
      final one = downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(body));
      final two = downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(body));
      first.add(body.sublist(0, 100));
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(s.requests, hasLength(1), reason: 'the second one waits');
      first.add(body.sublist(100));
      unawaited(first.close());
      final path = await one;
      expect(await two, path);
      expect(s.requests, hasLength(1), reason: 'and then finds the file');
      expect(File(path).readAsBytesSync(), body);
    });

    test(
      'a stop ends the wait, not the download under way; a failed one lets the next go',
      () async {
        final first = StreamController<List<int>>();
        var asked = 0;
        final s = Scripted((_) {
          asked += 1;
          return asked == 1
              ? http.StreamedResponse(first.stream, 200, contentLength: body.length)
              : answer(body);
        });
        final one = downloadModel(url, policy(), client: s.client);
        final stop = AbortController();
        final stopped = downloadModel(url, policy(), client: s.client, abortSignal: stop.signal);
        final next = downloadModel(url, policy(), client: s.client);
        stop.abort();
        await expectLater(stopped, throwsA(isA<AbortError>()));
        final failed = expectLater(one, throwsA(anything));
        first.addError(const SocketException('gone'));
        await failed;
        expect(File(await next).readAsBytesSync(), body);
        expect(s.requests, hasLength(2));
      },
    );
  });

  group('a download', () {
    test('writes the file under the directory, tells its progress, leaves no part', () async {
      final s = Scripted((_) => answer(body));
      final seen = <(int, int?)>[];
      final path = await downloadModel(
        url,
        policy(),
        client: s.client,
        onProgress: (received, total) => seen.add((received, total)),
      );
      expect(File(path).readAsBytesSync(), body);
      expect(p.isWithin(dir.path, path), isTrue);
      expect(p.basename(path), endsWith('-tiny.gguf'));
      expect(seen.last, (body.length, body.length));
      expect(seen.map((e) => e.$1), orderedEquals([...seen.map((e) => e.$1)]..sort()));
      expect(filesIn()..sort(), [p.basename(path), '${p.basename(path)}.sha256']);
      expect(File('$path.sha256').readAsStringSync(), hexOf(body));
      final request = s.requests.single as http.Request;
      expect(request.followRedirects, isFalse, reason: 'redirects are followed by hand');
      expect(request.headers['accept-encoding'], 'identity');
      expect(request.headers.containsKey('range'), isFalse);
    });

    test('a file that is already there is not downloaded again', () async {
      final s = Scripted((_) => answer(body));
      final first = await downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(body));
      final again = await downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(body));
      final plain = await downloadModel(url, policy(), client: s.client);
      expect(again, first);
      expect(plain, first);
      expect(s.requests, hasLength(1));
    });

    test('follows a redirect to an allowed host by hand', () async {
      final s = Scripted(
        (r) => r.url.host == 'models.example'
            ? redirect('https://cdn.models.example/blob/1?sig=x')
            : answer(body),
      );
      final path = await downloadModel(
        url,
        policy(hosts: {'models.example', '*.models.example'}),
        client: s.client,
      );
      expect(File(path).readAsBytesSync(), body);
      expect(s.requests.map((r) => r.url.host), ['models.example', 'cdn.models.example']);
    });

    test('a server error is an error', () async {
      final s = Scripted((_) => answer(utf8.encode('no'), status: 404));
      await expectLater(downloadModel(url, policy(), client: s.client), refused('http_error'));
      expect(filesIn(), isEmpty);
    });

    test('a body shorter than announced is an error, never a finished file', () async {
      final s = Scripted((_) => answer(body.sublist(0, 100), announced: body.length));
      await expectLater(downloadModel(url, policy(), client: s.client), refused('bad_response'));
      expect(filesIn().where((f) => f.endsWith('.gguf')), isEmpty);
    });
  });

  group('the address', () {
    test('guard: https only - a plain http address is refused before any request', () async {
      final s = Scripted((_) => answer(body));
      for (final bad in ['http://models.example/tiny.gguf', 'ftp://models.example/tiny.gguf']) {
        await expectLater(
          downloadModel(Uri.parse(bad), policy(), client: s.client),
          refused('insecure_url'),
        );
      }
      expect(s.requests, isEmpty);
      expect(filesIn(), isEmpty);
    });

    test('guard: a redirect down to http is refused, and never requested', () async {
      final s = Scripted(
        (r) => r.url.scheme == 'https' ? redirect('http://models.example/tiny.gguf') : answer(body),
      );
      await expectLater(downloadModel(url, policy(), client: s.client), refused('insecure_url'));
      expect(s.requests, hasLength(1));
      expect(filesIn(), isEmpty);
    });

    test('guard: an address with credentials is refused before any request', () async {
      final s = Scripted((_) => answer(body));
      await expectLater(
        downloadModel(
          Uri.parse('https://user:secret@models.example/tiny.gguf'),
          policy(),
          client: s.client,
        ),
        refused('credentials_in_url'),
      );
      expect(s.requests, isEmpty);
    });

    test('guard: a host that is not on the list is refused before any request', () async {
      final s = Scripted((_) => answer(body));
      await expectLater(
        downloadModel(url, policy(hosts: {'huggingface.co'}), client: s.client),
        refused('host_not_allowed'),
      );
      expect(s.requests, isEmpty);
      expect(filesIn(), isEmpty);
    });

    test(
      'guard: a redirect to a host that is not on the list is refused, never requested',
      () async {
        final s = Scripted(
          (r) => r.url.host == 'models.example'
              ? redirect('https://evil.example/x.gguf')
              : answer(body),
        );
        await expectLater(
          downloadModel(url, policy(hosts: {'models.example'}), client: s.client),
          refused('host_not_allowed'),
        );
        expect(s.requests.map((r) => r.url.host), ['models.example']);
        expect(filesIn(), isEmpty);
      },
    );

    test('guard: the allow-list matches whole host names', () {
      const list = {'huggingface.co', '*.hf.co'};
      expect(hostAllowed('huggingface.co', list), isTrue);
      expect(hostAllowed('HuggingFace.co.', list), isTrue);
      expect(hostAllowed('cdn.hf.co', list), isTrue);
      expect(hostAllowed('a.b.hf.co', list), isTrue);
      expect(hostAllowed('hf.co', list), isFalse, reason: '*.hf.co is its subdomains only');
      expect(hostAllowed('evilhf.co', list), isFalse);
      expect(hostAllowed('huggingface.co.evil.example', list), isFalse);
      expect(hostAllowed('evil-huggingface.co', list), isFalse);
      expect(hostAllowed('', list), isFalse);
      expect(hostAllowed('anything.example', null), isTrue);
      expect(hostAllowed('anything.example', const {}), isFalse);
      expect(hostAllowed('example.com', const {'*.'}), isFalse);
    });

    test('guard: the redirects are counted', () async {
      var n = 0;
      final s = Scripted((_) => redirect('https://models.example/hop/${n++}'));
      await expectLater(
        downloadModel(url, policy(maxRedirects: 3), client: s.client),
        refused('too_many_redirects'),
      );
      expect(s.requests, hasLength(4), reason: 'the address and three redirects');
    });
  });

  group('the size cap', () {
    test('guard: a file announced over the cap is refused before a byte is written', () async {
      var listened = false;
      final s = Scripted(
        (_) => http.StreamedResponse(
          Stream<List<int>>.fromIterable([body]).map((c) {
            listened = true;
            return c;
          }),
          200,
          contentLength: 5000,
        ),
      );
      await expectLater(downloadModel(url, policy(), client: s.client), refused('too_large'));
      expect(filesIn(), isEmpty);
      expect(listened, isFalse);
    });

    test('guard: a body that grows past the cap is cut, and nothing of it is kept', () async {
      // No length announced - and one announced small, with more behind it.
      for (final announced in <int?>[null, 10]) {
        final s = Scripted(
          (_) => announced == null
              ? answer(body, announce: false)
              : answer(body, announced: announced),
        );
        await expectLater(
          downloadModel(url, policy(maxBytes: 100), client: s.client),
          refused('too_large'),
        );
        expect(filesIn(), isEmpty);
      }
    });

    test('a file of exactly the cap is taken', () async {
      final s = Scripted((_) => answer(body));
      final path = await downloadModel(url, policy(maxBytes: body.length), client: s.client);
      expect(File(path).lengthSync(), body.length);
    });

    test('guard: a file already there but over the cap is not used', () async {
      final s = Scripted((_) => answer(body));
      final path = await downloadModel(url, policy(), client: s.client);
      expect(File(path).existsSync(), isTrue);
      await expectLater(
        downloadModel(url, policy(maxBytes: 100), client: s.client),
        refused('too_large'),
      );
      expect(File(path).existsSync(), isFalse);
    });
  });

  group('the directory', () {
    test('guard: no address names a file outside the directory', () async {
      final hostile = [
        'https://models.example/a/..%2F..%2F..%2Fetc%2Fpasswd',
        'https://models.example/a/%2e%2e/%2e%2e/evil.gguf',
        r'https://models.example/a/..%5C..%5Cevil.gguf',
        'https://models.example/a/...',
        'https://models.example/.hidden',
        'https://models.example/',
        'https://models.example/a/b%00c.gguf',
        'https://models.example/${'x' * 400}.gguf',
      ];
      final root = p.normalize(p.absolute(dir.path));
      final seen = <String>{};
      for (final address in hostile) {
        final path = modelFilePath(Uri.parse(address), dir.path);
        expect(p.dirname(path), root, reason: address);
        final name = p.basename(path);
        expect(
          name,
          matches(RegExp(r'^[0-9a-f]{16}-[A-Za-z0-9_-][A-Za-z0-9._-]*$')),
          reason: address,
        );
        expect(name.length, lessThan(120));
        seen.add(path);
      }
      expect(seen, hasLength(hostile.length), reason: 'an address has a file of its own');

      final s = Scripted((_) => answer(body));
      final path = await downloadModel(Uri.parse(hostile.first), policy(), client: s.client);
      expect(p.dirname(path), root);
      expect(Directory(dir.path).listSync().every((f) => p.dirname(f.path) == dir.path), isTrue);
    });

    test('two addresses with one file name do not share a file', () {
      final a = modelFilePath(Uri.parse('https://models.example/a/tiny.gguf'), dir.path);
      final b = modelFilePath(Uri.parse('https://models.example/b/tiny.gguf'), dir.path);
      expect(a, isNot(b));
    });
  });

  group('the checksum', () {
    test('guard: a file with another SHA-256 is refused and nothing of it is kept', () async {
      final s = Scripted((_) => answer(body));
      await expectLater(
        downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(utf8.encode('other'))),
        refused('checksum_mismatch'),
      );
      expect(filesIn(), isEmpty);
    });

    test('the checksum is of the whole file, in either case', () async {
      final s = Scripted((_) => answer(body));
      final path = await downloadModel(
        url,
        policy(),
        client: s.client,
        sha256Hex: hexOf(body).toUpperCase(),
      );
      expect(File(path).readAsBytesSync(), body);
    });

    test('guard: something that is not a SHA-256 is refused before any request', () async {
      final s = Scripted((_) => answer(body));
      for (final bad in ['', 'abc', 'z' * 64, hexOf(body).substring(1)]) {
        await expectLater(
          downloadModel(url, policy(), client: s.client, sha256Hex: bad),
          refused('bad_checksum'),
        );
      }
      expect(s.requests, isEmpty);
    });

    test('guard: a file already there is checked against the checksum asked for now', () async {
      final other = utf8.encode('GGUF-other' * 20);
      var serve = body;
      final s = Scripted((_) => answer(serve));
      final path = await downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(body));
      // The same address, another file expected: the one on disk is not it.
      serve = other;
      final again = await downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(other));
      expect(again, path);
      expect(File(path).readAsBytesSync(), other);
      expect(s.requests, hasLength(2));
    });

    test('guard: a file put there by hand is hashed before it is trusted', () async {
      final path = modelFilePath(url, dir.path);
      File(path).writeAsBytesSync(utf8.encode('not the model'));
      final s = Scripted((_) => answer(body));
      final got = await downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(body));
      expect(File(got).readAsBytesSync(), body);
      expect(s.requests, hasLength(1));
    });
  });

  group('a download taken up again', () {
    /// A body that breaks after [n] bytes.
    http.StreamedResponse broken(int n, {Map<String, String> headers = const {}}) {
      final c = StreamController<List<int>>();
      c.add(body.sublist(0, n));
      c.addError(const SocketException('connection reset'));
      unawaited(c.close());
      return http.StreamedResponse(c.stream, 200, headers: headers, contentLength: body.length);
    }

    test('continues from the part with a Range against the validator it was given', () async {
      var first = true;
      final s = Scripted((r) {
        if (first) {
          first = false;
          return broken(100, headers: {'etag': '"v1"'});
        }
        expect(r.headers['range'], 'bytes=100-');
        expect(r.headers['if-range'], '"v1"');
        return answer(body.sublist(100), status: 206);
      });
      await expectLater(
        downloadModel(url, policy(), client: s.client),
        throwsA(isA<SocketException>()),
      );
      expect(filesIn().where((f) => f.endsWith('.part')), hasLength(1));
      final seen = <int>[];
      final path = await downloadModel(
        url,
        policy(),
        client: s.client,
        sha256Hex: hexOf(body),
        onProgress: (received, total) {
          seen.add(received);
          expect(total, body.length);
        },
      );
      expect(File(path).readAsBytesSync(), body);
      expect(seen.first, greaterThan(100));
      expect(filesIn().where((f) => f.contains('.part')), isEmpty);
    });

    test('guard: a server that answers with the whole file starts the part from zero', () async {
      var first = true;
      final changed = utf8.encode('NEWFILE!' * 30);
      final s = Scripted((r) {
        if (first) {
          first = false;
          return broken(100, headers: {'etag': '"v1"'});
        }
        // The file changed: If-Range does not match, the answer is the whole new file.
        return answer(changed, headers: {'etag': '"v2"'});
      });
      await expectLater(downloadModel(url, policy(), client: s.client), throwsA(anything));
      final path = await downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(changed));
      expect(File(path).readAsBytesSync(), changed);
    });

    test('guard: a part without a strong validator is not continued', () async {
      for (final headers in [
        <String, String>{},
        {'etag': 'W/"weak"'},
      ]) {
        var first = true;
        final s = Scripted((r) {
          if (first) {
            first = false;
            return broken(100, headers: headers);
          }
          expect(r.headers.containsKey('range'), isFalse);
          return answer(body);
        });
        await expectLater(downloadModel(url, policy(), client: s.client), throwsA(anything));
        final path = await downloadModel(url, policy(), client: s.client, sha256Hex: hexOf(body));
        expect(File(path).readAsBytesSync(), body);
        File(path).deleteSync();
        File('$path.sha256').deleteSync();
      }
    });

    test('guard: a part with a partial answer on top is still held to the cap', () async {
      var first = true;
      final s = Scripted((r) {
        if (first) {
          first = false;
          return broken(100, headers: {'etag': '"v1"'});
        }
        // 250 more bytes: under the cap alone, over it on top of the 100 already here.
        return answer(List.filled(250, 1), status: 206, announce: false);
      });
      await expectLater(
        downloadModel(url, policy(maxBytes: 300), client: s.client),
        throwsA(anything),
      );
      await expectLater(
        downloadModel(url, policy(maxBytes: 300), client: s.client),
        refused('too_large'),
      );
      expect(filesIn(), isEmpty);
    });

    test('a stop keeps the part and reports the stop', () async {
      final abort = AbortController();
      final c = StreamController<List<int>>();
      final s = Scripted(
        (_) => http.StreamedResponse(
          c.stream,
          200,
          headers: {'etag': '"v1"'},
          contentLength: body.length,
        ),
      );
      final pending = downloadModel(
        url,
        policy(),
        client: s.client,
        abortSignal: abort.signal,
        onProgress: (received, _) {
          if (received >= 50) abort.abort();
        },
      );
      c.add(body.sublist(0, 50));
      await expectLater(pending, throwsA(isA<AbortError>()));
      expect(c.hasListener, isFalse, reason: 'the connection is let go');
      expect(filesIn().where((f) => f.endsWith('.part')), hasLength(1));
      expect(filesIn().where((f) => f.endsWith('.gguf')), isEmpty);
      await c.close();
    });

    test('a stop before the download sends nothing', () async {
      final s = Scripted((_) => answer(body));
      await expectLater(
        downloadModel(url, policy(), client: s.client, abortSignal: AbortSignal.aborted()),
        throwsA(isA<AbortError>()),
      );
      expect(s.requests, isEmpty);
    });
  });
}

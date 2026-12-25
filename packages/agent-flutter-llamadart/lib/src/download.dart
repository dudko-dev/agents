// A model file fetched from a URL: A SECURITY BOUNDARY. A model is hundreds of megabytes of
// somebody else's bytes written to the person's disk and then mapped into the app's memory, and
// the address may come from a setting or a list the app did not write. So the download is off
// until the host gives a policy, and the policy is checked at every step:
//
//   - https only: the address, and every redirect on the way (never a downgrade);
//   - no credentials in the address;
//   - the host on the allow-list when the policy has one - the first address AND every redirect;
//   - a bounded number of redirects, followed by hand (the client never follows one itself);
//   - the size cap the host set: refused by the announced length before a byte is written, and
//     cut while reading for a server that announced nothing or lied;
//   - the file written under the policy's directory and nowhere else, whatever the address says;
//   - a SHA-256 of the WHOLE file when the host gave one, checked before the file gets its final
//     name: a file under its final name was complete and, with a checksum, verified.
//
// Each guard has a test in `test/download_test.dart` and a mutation check.
//
// A download that stops half-way (a stop, a dropped connection) keeps its part file and is taken
// up again from that byte with a `Range` request - only against the validator (`ETag` /
// `Last-Modified`) the server gave for the part, sent as `If-Range`: another file at the same
// address starts from zero.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;

/// What a model download may do. There is no default policy: without one the runtime downloads
/// nothing and takes local files only.
class ModelDownloadPolicy {
  const ModelDownloadPolicy({
    required this.directory,
    required this.maxBytes,
    this.allowedHosts,
    this.maxRedirects = 5,
    this.idleTimeout = const Duration(seconds: 60),
  });

  /// Where model files are kept: the app's support directory (`getApplicationSupportDirectory()`
  /// of `path_provider` in a Flutter app), or a folder under it. Created when missing.
  final String directory;

  /// The largest file a download may write, in bytes.
  final int maxBytes;

  /// The hosts a download may talk to: the address's and every redirect's (a model hub answers
  /// with a redirect to its CDN - list that host too). An entry is a host name, or `*.example.com`
  /// for every subdomain of it (not `example.com` itself). Null: any https host.
  final Set<String>? allowedHosts;

  /// How many redirects one download follows.
  final int maxRedirects;

  /// How long the connection may stay silent before the download fails.
  final Duration idleTimeout;
}

/// A download the policy refused, or one whose bytes are not what was asked for.
class ModelDownloadError extends NamedError {
  ModelDownloadError(this.code, this.message);

  /// 'insecure_url' | 'credentials_in_url' | 'host_not_allowed' | 'too_many_redirects' |
  /// 'too_large' | 'checksum_mismatch' | 'bad_checksum' | 'http_error' | 'bad_response' |
  /// 'timeout'
  final String code;
  @override
  final String message;
  @override
  String get name => 'ModelDownloadError';
}

/// Progress of a download: bytes on disk so far, and the file's size when the server said.
typedef ModelDownloadProgress = void Function(int receivedBytes, int? totalBytes);

final _sha256Pattern = RegExp(r'^[0-9a-f]{64}$');

/// Whether [host] is on [allowed] (exact, or a `*.suffix` entry for subdomains). Hosts compare
/// without case and without a trailing dot.
bool hostAllowed(String host, Set<String>? allowed) {
  if (allowed == null) return true;
  final h = _normalHost(host);
  if (h.isEmpty) return false;
  for (final entry in allowed) {
    final e = _normalHost(entry);
    if (e.startsWith('*.')) {
      final suffix = e.substring(1); // ".example.com"
      if (suffix.length > 1 && h.length > suffix.length && h.endsWith(suffix)) return true;
    } else if (e == h) {
      return true;
    }
  }
  return false;
}

String _normalHost(String host) {
  var h = host.trim().toLowerCase();
  while (h.endsWith('.')) {
    h = h.substring(0, h.length - 1);
  }
  return h;
}

/// The checks of one address: the first one and every redirect's.
void checkModelUrl(Uri url, ModelDownloadPolicy policy) {
  if (url.scheme != 'https') {
    throw ModelDownloadError(
      'insecure_url',
      'A model is downloaded over https only: ${_shown(url)}',
    );
  }
  if (url.userInfo.isNotEmpty) {
    throw ModelDownloadError(
      'credentials_in_url',
      'A model address must not carry a user name or a password.',
    );
  }
  if (url.host.isEmpty || !hostAllowed(url.host, policy.allowedHosts)) {
    throw ModelDownloadError(
      'host_not_allowed',
      'The host "${url.host}" is not on the list of hosts models may be downloaded from.',
    );
  }
}

/// An address as an error shows it: no query (it may hold a signature) and no credentials.
String _shown(Uri url) => '${url.scheme}://${url.host}${url.path}';

/// The file a URL is kept in, under [directory]: a name made of the address's hash and the last
/// path segment reduced to `[A-Za-z0-9._-]` - never a segment the address chose as it is, so no
/// address can name a file outside the directory.
String modelFilePath(Uri url, String directory) {
  final digest = sha256.convert(utf8.encode(url.toString())).toString().substring(0, 16);
  var last = url.pathSegments.isEmpty ? '' : url.pathSegments.last;
  last = last.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
  last = last.replaceAll(RegExp(r'^\.+'), '');
  if (last.length > 80) last = last.substring(last.length - 80);
  if (last.isEmpty) last = 'model.gguf';
  final dir = p.normalize(p.absolute(directory));
  final file = p.normalize(p.join(dir, '$digest-$last'));
  // Belt and braces: the name was built from safe characters, and it is still checked.
  if (!p.isWithin(dir, file)) {
    throw ModelDownloadError('bad_response', 'The model file would be outside its directory.');
  }
  return file;
}

/// The download under way of each file, by its path.
final _underWay = <String, Completer<void>>{};

/// Download the model at [url] into the policy's directory and give the file's path. A file that
/// is already there (complete, and verified when [sha256Hex] is given) is not downloaded again.
/// Downloads of one address into one directory take turns (they would write one part file): the
/// next one finds the file, or takes the part up where the one before stopped.
///
/// [client] is closed by the caller; without one a client is made and closed here.
Future<String> downloadModel(
  Uri url,
  ModelDownloadPolicy policy, {
  String? sha256Hex,
  ModelDownloadProgress? onProgress,
  AbortSignal? abortSignal,
  http.Client? client,
}) async {
  final expected = sha256Hex?.trim().toLowerCase();
  if (expected != null && !_sha256Pattern.hasMatch(expected)) {
    throw ModelDownloadError('bad_checksum', 'A SHA-256 is 64 hexadecimal characters.');
  }
  if (policy.maxBytes <= 0) {
    throw ModelDownloadError('too_large', 'The download policy allows no bytes.');
  }
  checkModelUrl(url, policy);
  abortSignal?.throwIfAborted();

  final path = modelFilePath(url, policy.directory);
  while (_underWay.containsKey(path)) {
    await raceAbort(_underWay[path]!.future, abortSignal);
  }
  final done = _underWay[path] = Completer<void>();
  try {
    return await _download(
      url,
      path,
      policy,
      expected,
      onProgress: onProgress,
      abortSignal: abortSignal,
      client: client,
    );
  } finally {
    _underWay.remove(path);
    done.complete();
  }
}

/// [downloadModel] once the address has passed and [path] is this call's alone.
Future<String> _download(
  Uri url,
  String path,
  ModelDownloadPolicy policy,
  String? expected, {
  ModelDownloadProgress? onProgress,
  AbortSignal? abortSignal,
  http.Client? client,
}) async {
  await Directory(p.dirname(path)).create(recursive: true);
  final file = File(path);
  final mark = File('$path.sha256');
  final part = File('$path.part');
  final meta = File('$path.part.json');

  if (await file.exists()) {
    if (await _trusted(file, mark, expected, policy.maxBytes)) {
      final size = await file.length();
      onProgress?.call(size, size);
      return path;
    }
    // Not the file that was asked for (another checksum, or over the cap): fetched again.
    await _delete([file, mark]);
  }

  final own = client == null;
  final http.Client c = client ?? http.Client();
  try {
    await _fetch(c, url, policy, part, meta, onProgress, abortSignal);
    abortSignal?.throwIfAborted();
    final actual = await _hashOf(part);
    if (expected != null && actual != expected) {
      await _delete([part, meta]);
      throw ModelDownloadError(
        'checksum_mismatch',
        'The downloaded model is not the file that was asked for (its SHA-256 differs).',
      );
    }
    await mark.writeAsString(actual);
    await part.rename(path);
    await _delete([meta]);
    return path;
  } finally {
    if (own) c.close();
  }
}

ModelDownloadError _tooLarge(ModelDownloadPolicy policy) => ModelDownloadError(
  'too_large',
  'The model is larger than the ${policy.maxBytes} bytes a download may write.',
);

/// Whether the file under its final name is the one asked for. Only a finished download gets
/// that name, so without a checksum it is taken as it is; with one, the checksum recorded beside
/// it must be the expected one - or the file is hashed again.
Future<bool> _trusted(File file, File mark, String? expected, int maxBytes) async {
  if (await file.length() > maxBytes) return false;
  if (expected == null) return true;
  String? recorded;
  try {
    recorded = (await mark.readAsString()).trim();
  } catch (_) {
    recorded = null;
  }
  if (recorded == expected) return true;
  if (recorded != null && _sha256Pattern.hasMatch(recorded)) return false;
  final actual = await _hashOf(file);
  if (actual != expected) return false;
  await mark.writeAsString(actual);
  return true;
}

Future<String> _hashOf(File file) async => (await sha256.bind(file.openRead()).first).toString();

Future<void> _delete(List<File> files) async {
  for (final f in files) {
    try {
      if (await f.exists()) await f.delete();
    } catch (_) {
      /* best-effort */
    }
  }
}

/// Fill [part] with the file at [url]: redirects followed by hand and checked, the part taken up
/// where it stopped when the server still serves the same file.
Future<void> _fetch(
  http.Client client,
  Uri url,
  ModelDownloadPolicy policy,
  File part,
  File meta,
  ModelDownloadProgress? onProgress,
  AbortSignal? abortSignal,
) async {
  var offset = 0;
  String? validator;
  if (await part.exists()) {
    validator = await _readValidator(meta, url);
    offset = validator == null ? 0 : await part.length();
    if (offset >= policy.maxBytes) {
      offset = 0;
      validator = null;
    }
  }
  if (offset == 0) await _delete([part, meta]);

  var current = url;
  var redirects = 0;
  while (true) {
    abortSignal?.throwIfAborted();
    final request = http.Request('GET', current)
      ..followRedirects = false
      // The bytes on the wire are the file's: the counts and the range are true.
      ..headers['accept-encoding'] = 'identity';
    if (offset > 0 && validator != null) {
      request.headers['range'] = 'bytes=$offset-';
      request.headers['if-range'] = validator;
    }
    final http.StreamedResponse response;
    try {
      response = await raceAbort(client.send(request).timeout(policy.idleTimeout), abortSignal);
    } on TimeoutException {
      throw ModelDownloadError('timeout', 'The model server did not answer in time.');
    }
    final status = response.statusCode;

    if (status >= 300 && status < 400 && status != 304) {
      await _drain(response);
      final location = response.headers['location'];
      if (location == null || location.isEmpty) {
        throw ModelDownloadError('bad_response', 'A redirect without an address.');
      }
      redirects += 1;
      if (redirects > policy.maxRedirects) {
        throw ModelDownloadError(
          'too_many_redirects',
          'The model address redirects more than ${policy.maxRedirects} times.',
        );
      }
      final Uri next;
      try {
        next = current.resolve(location);
      } on FormatException {
        throw ModelDownloadError('bad_response', 'A redirect to an address that is not one.');
      }
      // Every hop is judged as the first address was.
      checkModelUrl(next, policy);
      current = next;
      continue;
    }

    if (status == 416 && offset > 0) {
      // The part is not a prefix of what the server has now: from zero.
      await _drain(response);
      await _delete([part, meta]);
      offset = 0;
      validator = null;
      continue;
    }

    if (status != 200 && status != 206) {
      await _drain(response);
      throw ModelDownloadError('http_error', 'The model server answered $status.');
    }
    if (status == 206 && offset == 0) {
      await _drain(response);
      throw ModelDownloadError('bad_response', 'A partial answer nobody asked for.');
    }
    // 200 to a range request: the file changed (or the server has no ranges) - from zero.
    final resumed = status == 206;
    if (!resumed) offset = 0;

    final length = response.contentLength;
    final total = length == null ? null : offset + length;
    if (total != null && total > policy.maxBytes) {
      await _drain(response);
      throw _tooLarge(policy);
    }

    if (!resumed) {
      final fresh = response.headers['etag'] ?? response.headers['last-modified'];
      await _delete([meta]);
      // A weak validator cannot vouch for a byte range.
      if (fresh != null && fresh.isNotEmpty && !fresh.startsWith('W/')) {
        await meta.writeAsString(jsonEncode({'url': url.toString(), 'validator': fresh}));
      }
    }

    await _write(response, part, offset, total, policy, onProgress, abortSignal);
    return;
  }
}

Future<String?> _readValidator(File meta, Uri url) async {
  try {
    final decoded = jsonDecode(await meta.readAsString());
    if (decoded is! Map) return null;
    final validator = decoded['validator'];
    if (decoded['url'] != url.toString() || validator is! String || validator.isEmpty) return null;
    return validator;
  } catch (_) {
    return null;
  }
}

Future<void> _drain(http.StreamedResponse response) async {
  try {
    await response.stream.listen((_) {}).cancel();
  } catch (_) {
    /* the body of a refused answer is nobody's business */
  }
}

/// Write the body after [offset] bytes of [part], counting: a body that grows past the cap is
/// cut there, whatever its headers said.
Future<void> _write(
  http.StreamedResponse response,
  File part,
  int offset,
  int? total,
  ModelDownloadPolicy policy,
  ModelDownloadProgress? onProgress,
  AbortSignal? abortSignal,
) async {
  final sink = await part.open(mode: offset > 0 ? FileMode.append : FileMode.write);
  var received = offset;
  final done = Completer<void>();
  late final StreamSubscription<List<int>> sub;
  void Function()? unlisten;
  Timer? idle;
  var writing = Future<void>.value();

  void fail(Object error, [StackTrace? stack]) {
    if (done.isCompleted) return;
    done.completeError(error, stack);
  }

  void watch() {
    idle?.cancel();
    idle = Timer(policy.idleTimeout, () {
      fail(ModelDownloadError('timeout', 'The model download stalled.'));
    });
  }

  sub = response.stream.listen(
    (chunk) {
      if (done.isCompleted) return;
      watch();
      received += chunk.length;
      if (received > policy.maxBytes) {
        fail(_tooLarge(policy));
        return;
      }
      // One write at a time, in order; the stream waits for the disk.
      sub.pause();
      final at = received;
      writing = writing.then((_) => sink.writeFrom(chunk)).then((_) {
        if (done.isCompleted) return;
        onProgress?.call(at, total);
        sub.resume();
      }, onError: (Object e, StackTrace st) => fail(e, st));
    },
    onError: (Object e, StackTrace st) => fail(e, st),
    onDone: () {
      unawaited(
        writing.then((_) {
          if (!done.isCompleted) done.complete();
        }),
      );
    },
    cancelOnError: true,
  );
  watch();
  unlisten = abortSignal?.addListener(() => fail(abortSignal.reason ?? AbortError()));

  try {
    await done.future;
    if (total != null && received != total) {
      throw ModelDownloadError('bad_response', 'The model download ended early.');
    }
  } on ModelDownloadError catch (err) {
    // Over the cap: nothing of it is kept. Anything else keeps the part for the next try.
    if (err.code == 'too_large') {
      await _close(sub, sink, idle, unlisten, writing);
      await _delete([part, File('${part.path}.json')]);
    }
    rethrow;
  } finally {
    await _close(sub, sink, idle, unlisten, writing);
  }
}

Future<void> _close(
  StreamSubscription<List<int>> sub,
  RandomAccessFile sink,
  Timer? idle,
  void Function()? unlisten,
  Future<void> writing,
) async {
  idle?.cancel();
  unlisten?.call();
  try {
    await sub.cancel();
  } catch (_) {
    /* best-effort */
  }
  try {
    await writing;
  } catch (_) {
    /* reported already */
  }
  try {
    await sink.close();
  } catch (_) {
    /* closed already */
  }
}

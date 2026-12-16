// The ONE place the on-device embedding model's files are downloaded (the app's
// `device-models/download.ts`), and its guards - a security boundary: each guard has a `guard:`
// test in `test/device_embedding_test.dart` and a mutation check.
//
// - Nothing without the person's yes. [downloadDeviceModel] needs a [DownloadConsent] naming the
//   model AND the bytes the consent showed: without it - or for another size - it throws before
//   any request. Only the consent's confirm button makes one (`device_ui.dart`).
// - Only the model's own files. Every address is checked before the first request
//   ([isModelFileUrl]: https, huggingface.co, the repository, `resolve` at a 40-digit commit, a
//   plain path), every redirect is judged before it is followed ([landedOnHub]: Hugging Face or
//   its CDN, `*.hf.co`, over https; at most [maxRedirects]) - on the web, where the browser
//   follows them, the address the answer came from. No cookie, no referrer, no credential.
// - Exactly the file listed. The bytes are counted as they arrive and refused the moment they
//   pass the listed size; at the end they must be EXACTLY that many, with exactly the pinned
//   SHA-256 (hashed as they arrive). `content-length` is not read.
// - Nothing half-kept. A file is kept only once whole and checked: Stop or a refusal leaves only
//   whole, checked files (downloading again goes on from there) - and what is kept of another
//   revision is deleted first.

import 'dart:async';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;

import 'catalog.dart';

/// The person's yes to one model at the size the consent showed.
class DownloadConsent {
  const DownloadConsent(this.model, this.bytes);
  final String model;
  final int bytes;
}

/// Why a download was refused (the app's `DownloadRefused`).
class DownloadRefused implements Exception {
  const DownloadRefused(this.reason);

  /// 'consent' | 'address' | 'landed' | 'status' | 'size' | 'hash'
  final String reason;
  @override
  String toString() => 'DownloadRefused($reason)';
}

/// A download stopped by the person (or the app leaving).
class DownloadStopped implements Exception {
  const DownloadStopped();
}

/// Whether a consent is the person's yes to exactly this model at the size shown.
bool consentHolds(DeviceEmbeddingModel model, DownloadConsent? consent) =>
    consent != null && consent.model == model.id && consent.bytes == model.bytes;

final _repo = RegExp(r'^[A-Za-z0-9][\w.-]*/[A-Za-z0-9][\w.-]*$');
final _commit = RegExp(r'^[0-9a-f]{40}$');
final _segment = RegExp(r'^[\w-][\w.-]*$');

/// Whether an address is one of the model's files, exactly as the catalogue makes it AND of the
/// one shape a pinned Hugging Face file has: https, huggingface.co, no user, port, query or
/// fragment, `/<owner>/<name>/resolve/<40-digit commit>/<path>`, every segment of the path plain.
bool isModelFileUrl(DeviceEmbeddingModel model, String url) {
  final file = model.files.where((f) => modelFileUrl(model, f.path) == url).firstOrNull;
  if (file == null ||
      !file.path.split('/').every((s) => _segment.hasMatch(s) && s != '.' && s != '..')) {
    return false;
  }
  if (!_repo.hasMatch(model.repo) ||
      model.repo.contains('..') ||
      !_commit.hasMatch(model.revision)) {
    return false;
  }
  final Uri u;
  try {
    u = Uri.parse(url);
  } on FormatException {
    return false;
  }
  return u.scheme == 'https' &&
      u.host == Uri.parse(modelHost).host &&
      u.userInfo.isEmpty &&
      !u.hasPort &&
      !u.hasQuery &&
      !u.hasFragment &&
      u.toString() == url &&
      u.path == '/${model.repo}/resolve/${model.revision}/${file.path}';
}

/// Whether an address is Hugging Face itself or its CDN (`*.hf.co`), over https.
bool landedOnHub(Uri u) {
  if (u.scheme != 'https' || u.userInfo.isNotEmpty || u.hasPort) return false;
  final host = u.host.toLowerCase();
  return host == Uri.parse(modelHost).host || host == 'hf.co' || host.endsWith('.hf.co');
}

/// The redirects one file may take (Hugging Face answers a file with one, to its CDN).
const maxRedirects = 5;

/// One answer of the transport: its status, where it came from, a redirect's `location`, and its
/// bytes (read only when it is the file).
class FetchAnswer {
  FetchAnswer({
    required this.status,
    required this.url,
    this.location,
    required this.body,
    this.cancel,
  });
  final int status;

  /// The address this answer came from (on the web after the browser's redirects).
  final Uri url;
  final String? location;
  final Stream<List<int>> body;

  /// Let the connection go without reading the body.
  final Future<void> Function()? cancel;
}

/// The transport: one GET of [url], no cookie, no referrer, no credential, redirects NOT followed
/// where the platform lets that be chosen (off the web) - the guard follows them, judging each.
typedef ModelFetch = Future<FetchAnswer> Function(Uri url, AbortSignal signal);

/// Where the model's files are kept: by their address (`modelFileUrl`), each whole and checked.
abstract class ModelFileStore {
  /// The bytes of the file kept at [url], or null (none, or not whole).
  Future<int?> sizeOf(String url);

  /// A file being written; [ModelFileSink.commit] keeps it, [ModelFileSink.discard] drops it.
  Future<ModelFileSink> create(String url);

  /// The addresses kept.
  Future<List<String>> keys();
  Future<void> delete(String url);
}

abstract class ModelFileSink {
  Future<void> add(Uint8List bytes);
  Future<void> commit();
  Future<void> discard();
}

/// Delete what the store keeps of the model's repository at any revision but the pinned one.
Future<void> clearOtherRevisions(DeviceEmbeddingModel model, ModelFileStore store) async {
  final prefix = '$modelHost/${model.repo}/resolve/';
  final own = '$prefix${model.revision}/';
  for (final key in await store.keys()) {
    if (key.startsWith(prefix) && !key.startsWith(own)) await store.delete(key);
  }
}

/// Whether every file of the model is kept whole (its exact size; the runtime checks the hashes
/// when it loads them).
Future<bool> modelKept(DeviceEmbeddingModel model, ModelFileStore store) async {
  for (final f in model.files) {
    if (await store.sizeOf(modelFileUrl(model, f.path)) != f.bytes) return false;
  }
  return true;
}

/// Delete every file of the model, whatever its revision.
Future<void> deleteModel(DeviceEmbeddingModel model, ModelFileStore store) async {
  final prefix = '$modelHost/${model.repo}/resolve/';
  for (final key in await store.keys()) {
    if (key.startsWith(prefix)) await store.delete(key);
  }
}

/// Download every file of the model not kept yet. Throws [DownloadRefused] on any refusal and
/// [DownloadStopped] when [signal] stops it; either way only whole, checked files are kept.
Future<void> downloadDeviceModel(
  DeviceEmbeddingModel model, {
  required DownloadConsent? consent,
  required ModelFetch fetch,
  required ModelFileStore store,
  required AbortSignal signal,
  void Function(int loaded, int total)? onProgress,
}) async {
  // The gate: the person's yes to this model at this size, before any request.
  if (!consentHolds(model, consent)) throw const DownloadRefused('consent');
  final files = [for (final f in model.files) (file: f, url: modelFileUrl(model, f.path))];
  // Every address before the first request: one that is not a model file stops it all.
  if (!files.every((f) => isModelFileUrl(model, f.url))) throw const DownloadRefused('address');
  await clearOtherRevisions(model, store);
  final total = model.bytes;
  var done = 0;
  final todo = <({DeviceModelFile file, String url})>[];
  for (final f in files) {
    if (await store.sizeOf(f.url) == f.file.bytes) {
      done += f.file.bytes;
    } else {
      todo.add(f);
    }
  }
  onProgress?.call(done, total);
  for (final f in todo) {
    if (signal.aborted) throw const DownloadStopped();
    final answer = await _follow(Uri.parse(f.url), fetch, signal);
    final sink = await store.create(f.url);
    var kept = false;
    try {
      final digest = _Digest();
      final hash = sha256.startChunkedConversion(digest);
      var got = 0;
      await for (final chunk in answer.body) {
        if (signal.aborted) throw const DownloadStopped();
        got += chunk.length;
        if (got > f.file.bytes) throw const DownloadRefused('size');
        final bytes = chunk is Uint8List ? chunk : Uint8List.fromList(chunk);
        hash.add(bytes);
        await sink.add(bytes);
        onProgress?.call(done + got, total);
      }
      hash.close();
      if (got != f.file.bytes) throw const DownloadRefused('size');
      if (digest.value.toString() != f.file.sha256) throw const DownloadRefused('hash');
      await sink.commit();
      kept = true;
    } catch (_) {
      await answer.cancel?.call().catchError((Object _) {});
      if (signal.aborted) throw const DownloadStopped();
      rethrow;
    } finally {
      if (!kept) await sink.discard();
    }
    done += f.file.bytes;
    onProgress?.call(done, total);
  }
}

/// The file's answer: each redirect judged before it is followed, and the answer itself from Hugging
/// Face with a 200.
Future<FetchAnswer> _follow(Uri url, ModelFetch fetch, AbortSignal signal) async {
  var at = url;
  for (var hop = 0; ; hop++) {
    final FetchAnswer answer;
    try {
      answer = await fetch(at, signal);
    } catch (_) {
      if (signal.aborted) throw const DownloadStopped();
      rethrow;
    }
    if (!landedOnHub(answer.url)) {
      await answer.cancel?.call();
      throw const DownloadRefused('landed');
    }
    final status = answer.status;
    if (status >= 300 && status < 400 && status != 304) {
      await answer.cancel?.call();
      final location = answer.location;
      if (location == null || hop >= maxRedirects) throw const DownloadRefused('status');
      final Uri next;
      try {
        next = answer.url.resolve(location);
      } on FormatException {
        throw const DownloadRefused('landed');
      }
      if (!landedOnHub(next)) throw const DownloadRefused('landed');
      at = next;
      continue;
    }
    if (status != 200) {
      await answer.cancel?.call();
      throw const DownloadRefused('status');
    }
    return answer;
  }
}

class _Digest implements Sink<Digest> {
  late Digest value;
  @override
  void add(Digest data) => value = data;
  @override
  void close() {}
}

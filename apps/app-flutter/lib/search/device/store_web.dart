// On the web: the model's files in the Cache API (the cache [deviceModelCache]), by their address,
// each put only once whole and checked (`download.dart`); the transport is the browser's `fetch`
// with no credentials, no referrer and no cache, redirects followed by the browser and the address
// the answer came from judged (`landedOnHub`).

import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortSignal;
import 'package:web/web.dart' as web;

import 'download.dart';

/// The Cache API's cache the model's files are kept in (the demo's own name).
const deviceModelCache = 'dudko-agent-demo-device-models';

class CacheModelStore implements ModelFileStore {
  CacheModelStore([this.name = deviceModelCache]);
  final String name;

  Future<web.Cache> _open() => web.window.caches.open(name).toDart;

  @override
  Future<int?> sizeOf(String url) async {
    final res = await (await _open()).match(url.toJS).toDart;
    if (res == null) return null;
    final length = int.tryParse(res.headers.get('content-length') ?? '');
    return length ?? (await res.blob().toDart).size;
  }

  @override
  Future<ModelFileSink> create(String url) async => _CacheSink(this, url);

  @override
  Future<List<String>> keys() async {
    final requests = await (await _open()).keys().toDart;
    return [for (final r in requests.toDart) r.url];
  }

  @override
  Future<void> delete(String url) async {
    await (await _open()).delete(url.toJS).toDart;
  }
}

class _CacheSink implements ModelFileSink {
  _CacheSink(this.store, this.url);
  final CacheModelStore store;
  final String url;
  final _parts = <JSUint8Array>[];
  var _bytes = 0;

  @override
  Future<void> add(Uint8List bytes) async {
    _parts.add(bytes.toJS);
    _bytes += bytes.length;
  }

  @override
  Future<void> commit() async {
    final blob = web.Blob(_parts.toJS);
    _parts.clear();
    final headers = web.Headers()
      ..set('content-type', 'application/octet-stream')
      ..set('content-length', '$_bytes');
    final res = web.Response(blob, web.ResponseInit(status: 200, headers: headers));
    await (await store._open()).put(url.toJS, res).toDart;
  }

  @override
  Future<void> discard() async => _parts.clear();
}

/// One GET by the browser: no cookie or credential, no referrer, not from the HTTP cache.
ModelFetch browserModelFetch() => (Uri url, AbortSignal signal) async {
  final abort = web.AbortController();
  final off = signal.addListener(() => abort.abort());
  try {
    final res = await web.window
        .fetch(
          url.toString().toJS,
          web.RequestInit(
            method: 'GET',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'follow',
            cache: 'no-store',
            signal: abort.signal,
          ),
        )
        .toDart;
    final from = res.url.isEmpty ? url : Uri.parse(res.url);
    final body = res.body;
    final reader = body?.getReader() as web.ReadableStreamDefaultReader?;
    Stream<List<int>> chunks() async* {
      if (reader == null) return;
      try {
        while (true) {
          final r = await reader.read().toDart;
          if (r.done) break;
          final v = r.value;
          if (v != null) yield (v as JSUint8Array).toDart;
        }
      } finally {
        off();
      }
    }

    return FetchAnswer(
      status: res.status,
      url: from,
      body: chunks(),
      cancel: () async {
        off();
        try {
          await reader?.cancel().toDart;
        } catch (_) {}
      },
    );
  } catch (_) {
    off();
    rethrow;
  }
};

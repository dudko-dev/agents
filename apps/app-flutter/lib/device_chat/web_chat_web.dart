// The web build's WebLLM: the page module (`device-chat/device-chat-page.js`, the web app's WebGPU
// probe and Cache Storage records) imported when the connect screen of "Chat on this device"
// first opens, and the worker (`device-chat/device-chat-worker.js`, WebLLM's 6 MB) started only at
// a download or a chat. Both bundled by tool/device_chat_worker.mjs into web/device-chat/
// (git-ignored), from this site - nothing loaded from anywhere else. `dart:js_interop` only.

import 'dart:async';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:web/web.dart' as web;

import 'catalogue.dart';
import 'web_chat.dart';

/// Where the two files are, under the page's base (`/app-flutter/`).
const webChatPageUrl = 'device-chat/device-chat-page.js';
const webChatWorkerUrl = 'device-chat/device-chat-worker.js';

WebChatPlatform? webChatPlatform() =>
    WebChatPlatform(openHost: _openHost, openPort: () => _WorkerPort(webChatWorkerUrl));

Future<WebChatHost> _openHost() async {
  final url = Uri.parse(web.document.baseURI).resolve(webChatPageUrl).toString();
  final module = await importModule(url.toJS).toDart;
  return _PageHost(module);
}

Future<Object?> _call(JSObject module, String name, [List<JSAny?> args = const []]) async {
  final r = module.callMethodVarArgs<JSAny?>(name.toJS, args);
  final v = r.isA<JSPromise>() ? await (r as JSPromise<JSAny?>).toDart : r;
  return v.dartify();
}

int? _int(Object? v) => v is num ? v.round() : null;

class _PageHost implements WebChatHost {
  _PageHost(this._m);
  final JSObject _m;

  @override
  Future<WebGpuProbe> probe() async {
    final p = await _call(_m, 'probe');
    if (p is! Map) return const WebGpuProbe(WebGpuProbeKind.noWebgpu);
    switch (p['kind']) {
      case 'ok':
        final g = p['gpu'];
        if (g is! Map) return const WebGpuProbe(WebGpuProbeKind.noAdapter);
        return WebGpuProbe(
          WebGpuProbeKind.ok,
          WebGpuInfo(
            f16: g['f16'] == true,
            maxBufferSize: _int(g['maxBufferSize']) ?? 0,
            memoryMB: g['memoryMB'] is num ? g['memoryMB'] as num : null,
          ),
        );
      case 'no-adapter':
        return const WebGpuProbe(WebGpuProbeKind.noAdapter);
      case 'limits':
        return const WebGpuProbe(WebGpuProbeKind.limits);
      default:
        return const WebGpuProbe(WebGpuProbeKind.noWebgpu);
    }
  }

  @override
  Future<Map<String, String>> states() async {
    final s = await _call(_m, 'states');
    return {
      if (s is Map)
        for (final e in s.entries)
          if (e.value == 'downloaded' || e.value == 'partial') '${e.key}': '${e.value}',
    };
  }

  @override
  Future<void> mark(String id, int? window) => _call(_m, 'mark', [id.toJS, window?.toJS]);

  @override
  Future<void> remove(String id) => _call(_m, 'remove', [id.toJS]);

  @override
  Future<String> persist() async => '${await _call(_m, 'persist') ?? 'unknown'}';
}

class _WorkerPort implements WebChatPort {
  _WorkerPort(String url) : _worker = web.Worker(url.toJS, web.WorkerOptions(type: 'module')) {
    _worker.onmessage = ((web.MessageEvent e) {
      final m = e.data.dartify();
      if (m is Map) _out.add(m.cast<String, Object?>());
    }).toJS;
    // A worker that dies (its script failed to load, a crash) ends every request as failed.
    _worker.onerror = ((web.Event _) {
      for (final id in _open) {
        _out.add({'t': 'error', 'id': id, 'message': 'worker', 'failure': 'other'});
      }
    }).toJS;
  }

  final web.Worker _worker;
  final _out = StreamController<Map<String, Object?>>.broadcast(sync: true);
  final _open = <int>{};

  @override
  Stream<Map<String, Object?>> get messages => _out.stream.map((m) {
    final id = _int(m['id']);
    final t = m['t'];
    if (id != null && (t == 'loaded' || t == 'end' || t == 'error')) _open.remove(id);
    return m;
  });

  @override
  void post(Map<String, Object?> message) {
    final id = _int(message['id']);
    if (id != null && message['t'] != 'abort') _open.add(id);
    _worker.postMessage(message.jsify());
  }

  @override
  void terminate() {
    _worker.terminate();
    unawaited(_out.close());
  }
}

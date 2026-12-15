// The web's worker: a Web Worker running the browser core's own sandbox worker script
// (`@dudko.dev/agent-web/sandbox-worker`: QuickJS compiled to WebAssembly, the engine and its
// .wasm in the worker's chunk), which the host page serves at [url]. The same messages as the
// browser core's `runInWorker`; terminated at the run's limit.

import 'dart:js_interop';

import 'engine.dart';

@JS('Worker')
extension type _Worker._(JSObject _) implements JSObject {
  external factory _Worker(String url, [JSAny? options]);
  external void postMessage(JSAny? message);
  external void terminate();
  external void addEventListener(String type, JSFunction listener);
}

extension type _Event._(JSObject _) implements JSObject {
  external JSAny? get data;
  external String? get message;
}

/// A fresh Web Worker per run, loading the browser core's sandbox worker from [url] (as a module
/// unless [module] is false).
SandboxPort Function() sandboxWebWorker(String url, {bool module = true}) =>
    () => _WebPort(_Worker(url, module ? {'type': 'module'}.jsify() : null));

SandboxPort Function() sandboxIsolateWorker(Future<SandboxGuest> Function() loadEngine) =>
    throw UnsupportedError('sandboxIsolateWorker: isolates exist only on the VM');

class _WebPort extends SandboxPort {
  _WebPort(this._worker);
  final _Worker _worker;

  @override
  void post(Object? message) => _worker.postMessage(message.jsify());

  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) {
    _worker.addEventListener('message', ((_Event e) => onMessage(e.data.dartify())).toJS);
    _worker.addEventListener(
      'error',
      ((_Event e) => onClose?.call(e.message ?? 'the worker failed')).toJS,
    );
  }

  @override
  void terminate() => _worker.terminate();
}

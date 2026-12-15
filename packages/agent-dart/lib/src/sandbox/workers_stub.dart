import 'engine.dart';

/// A Web Worker running the browser core's sandbox worker script (the web only).
SandboxPort Function() sandboxWebWorker(String url, {bool module = true}) =>
    throw UnsupportedError('sandboxWebWorker: Web Workers exist only on the web');

/// An isolate serving the sandbox protocol with [loadEngine] (the VM only).
SandboxPort Function() sandboxIsolateWorker(Future<SandboxGuest> Function() loadEngine) =>
    throw UnsupportedError('sandboxIsolateWorker: isolates exist only on the VM');

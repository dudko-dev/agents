// run_js's engine: one JavaScript run per worker. Off the web: QuickJS (quickjs-ng) compiled from
// source by dudko_agent_quickjs' build hook, in an isolate per run. On the web: the browser app's
// own sandbox worker (QuickJS on WebAssembly, web/sandbox/, built by tool/sandbox_worker.mjs).
// Both speak the core's sandbox protocol (`SandboxPort`).
export 'js_web.dart' if (dart.library.io) 'js_native.dart';

// On the web: the browser app's own sandbox worker (apps/app/src/sandbox.worker.ts, the browser
// core's `@dudko.dev/agent-web/sandbox-worker` on quickjs-emscripten), bundled into web/sandbox/
// by tool/sandbox_worker.mjs and started as a module Web Worker per run.
import 'package:dudko_agent/dudko_agent.dart';

import 'js_licences.dart';

/// Where the build puts the worker, relative to the page (the base href).
const jsWorkerUrl = 'sandbox/sandbox-worker.js';

/// A worker per run.
SandboxPort Function() jsWorker() => sandboxWebWorker(jsWorkerUrl);

/// QuickJS's notice and quickjs-emscripten's licence in the app's licences.
void registerJsEngineLicences() =>
    registerJsLicences(wasmLicenceUrl: 'sandbox/quickjs-emscripten-LICENSE.txt');

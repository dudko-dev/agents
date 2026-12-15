// Off the web: QuickJS by FFI, a fresh isolate and runtime per run, killed by the agent if it
// outlives its own limit.
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_quickjs/dudko_agent_quickjs.dart';

import 'js_licences.dart';

/// A worker per run.
SandboxPort Function() jsWorker() => quickJsSandboxWorker();

/// QuickJS's notice in the app's licences.
void registerJsEngineLicences() => registerJsLicences();

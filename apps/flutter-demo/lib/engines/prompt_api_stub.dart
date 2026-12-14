// Off the web this demo ships NO on-device model engine: a native one (llama.cpp through
// `llamadart`, say) downloads its runtime at build time and is the app owner's choice - see the
// README, "A model on this device". The seam it would implement is the core's `OnDeviceRuntime`.

import 'package:dudko_agent/dudko_agent.dart';

/// The on-device runtime this build has, or null.
OnDeviceRuntime? deviceRuntime() => null;

/// The model the runtime runs (it has one).
const deviceModelId = '';

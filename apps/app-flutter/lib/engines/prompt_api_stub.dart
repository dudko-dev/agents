// Off the web there is no browser, so no built-in model of one: the model on the device is
// llama.cpp there (`llama.dart`, with a picker of its own - `device_models.dart`).

import 'package:dudko_agent/dudko_agent.dart';

import '../device_chat/built_in.dart';

/// The on-device runtime this build has, or null.
OnDeviceRuntime? deviceRuntime() => null;

/// The model the runtime runs (it has one).
const deviceModelId = '';

/// No browser, no built-in model to ask about.
BuiltInProbe? builtInProbe() => null;

// The web: no native engine (the browser's built-in model is the web's, `prompt_api_web.dart`),
// and nothing of llamadart in the build.

import '../device_models.dart';

/// The native engine's host, or null.
DeviceModelHost? nativeDeviceHost() => null;

/// No memory to read: the web has no model of this picker.
DeviceMemory? nativeDeviceMemory() => null;

/// No self-check: the web has no model of this picker.
DeviceModelCheck? nativeModelCheck() => null;

/// Nothing to register: the web build ships no native engine.
void registerEngineLicences() {}

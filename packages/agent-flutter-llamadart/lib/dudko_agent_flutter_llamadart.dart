/// A native on-device model for the `dudko_agent` agent: llama.cpp through llamadart as the
/// core's `OnDeviceRuntime`, with a guarded model download.
library;

export 'src/binding.dart';
export 'src/download.dart'
    show ModelDownloadPolicy, ModelDownloadError, ModelDownloadProgress, downloadModel, hostAllowed;
export 'src/llamadart_binding.dart';
export 'src/llamadart_runtime.dart';
export 'src/runtime.dart';

// The runtime an app uses: `LlamaOnDeviceRuntime` with llamadart as its engine.

import 'llamadart_binding.dart';
import 'runtime.dart';

/// A model on the device through llama.cpp (llamadart), as the Dart core's `OnDeviceRuntime`.
///
/// ```dart
/// final runtime = LlamadartRuntime(
///   models: {
///     'smollm2': LlamaModelSource.url(
///       Uri.parse('https://huggingface.co/<owner>/<repo>/resolve/<commit>/<file>.gguf'),
///       sha256: '<the file's SHA-256>',
///     ),
///   },
///   download: ModelDownloadPolicy(
///     directory: modelsDirectory, // under the app's support directory
///     maxBytes: 2 * 1024 * 1024 * 1024,
///     allowedHosts: {'huggingface.co', '*.huggingface.co', '*.hf.co'},
///   ),
/// );
/// final model = await createOnDeviceModel(runtime, 'smollm2', onProgress: (p) => print(p.text));
/// final agent = await createAgent(AgentConfig(model: model));
/// ```
class LlamadartRuntime extends LlamaOnDeviceRuntime {
  LlamadartRuntime({
    super.models,
    super.download,
    super.settings,
    super.httpClient,
    super.binding = const LlamadartBinding(),
  });
}

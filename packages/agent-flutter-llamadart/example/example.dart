// A model on this device (llama.cpp through llamadart) as the agent's model.
//
//   dart run example/example.dart /path/to/model.gguf "Say hello in three languages."
//
// No key and no server. The first `dart run` lets llamadart's build hook download its native
// libraries (the README's "Read this first"). The model is a GGUF file you already have; to fetch
// one by its https address, give the runtime a `ModelDownloadPolicy` (the README's "Use").

import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter_llamadart/dudko_agent_flutter_llamadart.dart';

Future<void> main(List<String> args) async {
  if (args.isEmpty) {
    stderr.writeln('Usage: dart run example/example.dart <model.gguf> [request]');
    exitCode = 64;
    return;
  }

  final runtime = LlamadartRuntime(models: {'local': LlamaModelSource.file(args.first)});
  final model = await createOnDeviceModel(
    runtime,
    'local',
    onProgress: (report) => stderr.writeln('${(report.progress * 100).round()}% ${report.text}'),
  );
  try {
    final agent = await createAgent(AgentConfig(model: model));
    final result = await agent.run(
      args.length > 1 ? args.skip(1).join(' ') : 'Say hello in three languages.',
    );
    stdout.writeln(result.finalText);
  } finally {
    // The model's memory back.
    await unloadOnDeviceModel(model);
  }
}

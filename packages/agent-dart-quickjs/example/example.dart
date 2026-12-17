// QuickJS as the engine of the agent's `run_js` tool.
//
//   dart run example/example.dart                       # one run of the engine, no model
//   ANTHROPIC_API_KEY=... dart run example/example.dart "What is the 30th Fibonacci number?"
//
// The first `dart run` compiles QuickJS with the machine's C compiler (the package's build hook).

import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_quickjs/dudko_agent_quickjs.dart';

Future<void> main(List<String> args) async {
  final key = Platform.environment['ANTHROPIC_API_KEY'];
  if (key == null || key.isEmpty) {
    // The engine alone: one run in an isolate of its own, with the default limits.
    final result = await runInWorker(
      quickJsSandboxWorker()(),
      SandboxRequest(
        code:
            'const fib = (n) => n < 2 ? n : fib(n - 1) + fib(n - 2);\n'
            'console.log("fib(20) =", fib(20));\n'
            '[1, 2, 3].map((x) => x * x)',
        limits: resolveSandboxLimits(),
      ),
    );
    stdout.writeln('ok: ${result.ok}');
    stdout.write(result.stdout);
    stdout.writeln('result: ${result.result}');
    return;
  }

  // The agent: the model may write JavaScript and run it through `run_js`.
  final agent = await createAgent(
    AgentConfig(
      model: const ProviderModelSpec(
        providerType: 'anthropic',
        model: 'claude-haiku-4-5',
        credentialRef: 'anthropic',
      ),
      credentials: MapCredentialStore({'anthropic': key}),
      sandbox: SandboxConfig(worker: quickJsSandboxWorker()),
    ),
  );
  final result = await agent.run(
    args.isEmpty ? 'What is the 30th Fibonacci number? Compute it.' : args.join(' '),
  );
  stdout.writeln(result.finalText);
}

// An agent with one tool, run once from the command line:
//
//   ANTHROPIC_API_KEY=... dart run example/example.dart "Where is order 42?"

import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';

Future<void> main(List<String> args) async {
  final key = Platform.environment['ANTHROPIC_API_KEY'];
  if (key == null || key.isEmpty) {
    stderr.writeln('Set ANTHROPIC_API_KEY.');
    exitCode = 64;
    return;
  }

  final agent = await createAgent(
    AgentConfig(
      model: const ProviderModelSpec(
        providerType: 'anthropic',
        model: 'claude-haiku-4-5',
        // The key is read from `credentials` by this name; it is never kept in the config.
        credentialRef: 'anthropic',
      ),
      credentials: MapCredentialStore({'anthropic': key}),
      tools: {
        'lookup_order': defineTool(
          description: 'Look up an order by id.',
          readOnly: true,
          inputSchema: const {
            'type': 'object',
            'properties': {
              'id': {'type': 'string'},
            },
            'required': ['id'],
          },
          execute: (input, options) async => {'id': (input as Map)['id'], 'status': 'shipped'},
        ),
      },
    ),
  );

  final result = await agent.run(
    args.isEmpty ? 'Where is order 42?' : args.join(' '),
    RunOptions(onEvent: (event) => stderr.writeln(event.type)),
  );
  stdout.writeln(result.finalText);
}

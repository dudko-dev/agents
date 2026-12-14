// The chat's own slash commands.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

/// `/orchestrate` for an agent on this device - but not on a model that runs ON the device: a
/// graph of agents asks for several answers at once, and an on-device engine writes one at a
/// time. [onDevice] is the agent's model.
List<SlashCommand> chatCommands(AgentController controller, {Object? onDevice}) => [
  if (controller is LocalAgentController && onDevice is! OnDeviceLanguageModel)
    SlashCommand(
      name: 'orchestrate',
      description: 'Run this message as a graph of agents',
      args: 'required',
      argsHint: 'Describe the task for the graph of agents.',
      examples: const ['Compare three laptops for a student:\nprice, weight, battery life'],
      run: (task) async => controller.run(task, mode: 'orchestrator'),
    ),
];

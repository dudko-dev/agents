// The chat's own slash commands.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'app/i18n.dart';

/// `/orchestrate` for an agent on this device - but not on a model that runs ON the device: a
/// graph of agents asks for several answers at once, and an on-device engine writes one at a
/// time. [onDevice] is the agent's model.
List<SlashCommand> chatCommands(AgentController controller, {Object? onDevice}) => [
  if (controller is LocalAgentController && onDevice is! OnDeviceLanguageModel)
    SlashCommand(
      name: 'orchestrate',
      description: tr('fl.cmd.orchestrate'),
      args: 'required',
      argsHint: tr('chat.orchestrateHint'),
      examples: [tr('fl.cmd.example')],
      // It sends a message: refused where one is (too many chats answering), the words kept.
      startsRun: true,
      run: (task) async => controller.run(task, mode: 'orchestrator'),
    ),
];

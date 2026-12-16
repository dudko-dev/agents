// The chat on an agent on this device, with the person's own provider key kept in the platform's
// secure storage. The whole Flutter app (a server's agent, saved chats, MCP servers, presets and
// languages) is in the repository: apps/app-flutter.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Keys at rest: the platform's secure storage (on the web, a WebCrypto vault in IndexedDB).
  final keys = ProviderCredentialStore(defaultVault());
  await keys.saveKey(
    ref: 'anthropic',
    providerType: 'anthropic',
    apiKey: const String.fromEnvironment('ANTHROPIC_API_KEY'),
  );

  final controller = LocalAgentController(
    AgentConfig(
      model: const ProviderModelSpec(
        providerType: 'anthropic',
        model: 'claude-haiku-4-5',
        credentialRef: 'anthropic',
      ),
      credentials: keys,
      toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.askWrites),
      askUser: true,
    ),
  );

  runApp(
    MaterialApp(
      home: Scaffold(
        body: SafeArea(
          child: AgentChat(controller: controller, title: 'Assistant', theme: 'auto'),
        ),
      ),
    ),
  );
}

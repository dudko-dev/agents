// Each provider's family table and its rule for a chat model - what the app's `ProviderDef`s hand
// the registry (`classify`, `isChat`), and `models/classify.ts`.

import '../providers/model_info.dart';
import 'data.g.dart' as data;
import 'families.dart';

/// The model's family in its provider's table, or null (`ProviderDef.classify`).
Found? classOf(String provider, ModelInfo model) => switch (kindOf(provider)) {
  'google' => googleClass(model.id),
  'anthropic' => anthropicClass(model.id),
  'openai' => openaiClass(model.id),
  'openrouter' => openrouterClass(model.id),
  'deepseek' => deepseekDirectClass(model.id),
  'qwen' => qwenClass(model.id),
  'kimi' => kimiClass(model.id),
  'local' => localClass(model.id),
  'cloudflare-gateway' => gatewayClass(model.id),
  'device' => onDeviceClass(model.id),
  _ => throw ArgumentError.value(provider, 'provider', 'unknown'),
};

/// Whether a model is a chat model a tier may be picked from (`ProviderDef.isChat`).
bool isChat(String provider, ModelInfo m) => switch (kindOf(provider)) {
  'google' => m.tools && !data.googleNonChat.hasMatch(m.id),
  'anthropic' || 'openrouter' || 'qwen' => m.tools,
  'openai' => m.tools && !data.openaiNonChat.hasMatch(m.id),
  'deepseek' => m.tools && !data.deepseekRetired.contains(m.id),
  'kimi' => m.tools && !data.kimiRetired.hasMatch(m.id),
  // Every listed model but the ones that do not chat; whether its tool calls are native is the
  // person's word (`ServerSpec.tools`).
  'local' => !m.image && !m.speech && !data.localNonChat.hasMatch(m.id),
  'cloudflare-gateway' =>
    !m.image && !m.speech && !m.audio && !m.embedding && !data.localNonChat.hasMatch(m.id),
  'device' => true,
  _ => throw ArgumentError.value(provider, 'provider', 'unknown'),
};

/// A model in its provider's family table (`classify`).
Classified classify(String provider, ModelInfo model) {
  final found = classOf(provider, model);
  return found != null ? Classified(model, found) : unclassified(model);
}

// Which models the chat lists offer - the port of the app's `models/fitness.ts`: only the ones
// that can run the agent; a model the app KNOWS cannot (`not-chat`, `no-tools`, `too-small`) is
// left out, and shown with the reason only when asked for.

import '../providers/model_info.dart';
import 'classify.dart';
import 'data.g.dart' as data;

/// The smallest model that runs the agent, in billions of parameters (measured).
const int agentFloorB = data.agentFloorB;

final _size = RegExp(r'(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)([bm])(?![a-z0-9])', caseSensitive: false);

/// The size an id names, in billions of parameters (`parameterSizeOf`): the largest `<n>b` /
/// `<n>m` that stands on its own; null when it names none.
num? parameterSizeOf(String id) {
  final name = id.split('/').last;
  num? size;
  for (final m in _size.allMatches(name)) {
    final n = num.parse(m[1]!) / (m[2]!.toLowerCase() == 'm' ? 1000 : 1);
    if (n.isFinite && n > 0) size = size == null || n > size ? n : size;
  }
  return size == null || size != size.truncate() ? size : size.toInt();
}

/// Why a model cannot run the agent, as the app knows it (`unfitReason`): `not-chat`,
/// `no-tools`, `too-small`; null - it can (or nothing says not).
String? unfitReason(String provider, ModelInfo model) {
  if (isOnDeviceProvider(provider)) return null;
  if (model.image || model.speech || model.embedding || model.listedNonChat) return 'not-chat';
  if (data.nonChatId.hasMatch(model.id)) return 'not-chat';
  if (model.listedNoTools) return 'no-tools';
  if (!isChat(provider, model)) return model.tools ? 'not-chat' : 'no-tools';
  final size = parameterSizeOf(model.id);
  if (size != null && size < agentFloorB) return 'too-small';
  return null;
}

/// The chat lists: the models that can run the agent.
List<ModelInfo> agentModels(String provider, Iterable<ModelInfo> models) => [
  for (final m in models)
    if (unfitReason(provider, m) == null) m,
];

/// Whether a person may still choose a hidden model for a role (`choosable`): one too small, or
/// one whose listing says it takes no tools - never one that is no chat model at all.
bool choosable(String provider, ModelInfo model) {
  final reason = unfitReason(provider, model);
  return reason == null || reason == 'too-small' || (reason == 'no-tools' && model.listedNoTools);
}

/// What "Show all models" adds: the hidden models a person may still choose, each with why.
List<({ModelInfo model, String reason})> hiddenModels(
  String provider,
  Iterable<ModelInfo> models,
) => [
  for (final model in models)
    if (unfitReason(provider, model) case final reason? when choosable(provider, model))
      (model: model, reason: reason),
];

/// The models a choice of the person's may name.
List<ModelInfo> choosableModels(String provider, Iterable<ModelInfo> models) => [
  for (final m in models)
    if (choosable(provider, m)) m,
];

/// A row of a chat list: a model, and why it cannot run the agent when it is a hidden one.
typedef ListedModel = ({ModelInfo model, String? reason});

/// A provider's chat list (`chatList`): the models that run the agent; with [showAll] the hidden
/// ones too; a model the person chose ([keep]) always, with its reason.
List<ListedModel> chatList(
  String provider,
  Iterable<ModelInfo> models, {
  bool showAll = false,
  Iterable<String> keep = const [],
}) => [
  for (final model in choosableModels(provider, models))
    if (unfitReason(provider, model) case final reason)
      if (reason == null || showAll || keep.contains(model.id)) (model: model, reason: reason),
];

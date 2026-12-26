// The core's lists of a listing's models, made once per listing: a gateway lists thousands of
// models, and the screens ask for these each time they are drawn. Kept with the list itself, so a
// listing read again (a new list) is made again and an old one is let go with it.

import 'package:dudko_agent/dudko_agent.dart';

final _chat = Expando<Map<String, List<ListedModel>>>();
final _hidden = Expando<Map<String, int>>();
final _agents = Expando<Map<String, int>>();
final _picks = Expando<Map<String, (TierPicks?,)>>();

/// `chatList`, kept.
List<ListedModel> chatListOf(
  String provider,
  List<ModelInfo> models, {
  bool showAll = false,
  Iterable<String> keep = const [],
}) => (_chat[models] ??= {}).putIfAbsent(
  '$provider|$showAll|${keep.join('|')}',
  () => chatList(provider, models, showAll: showAll, keep: keep),
);

/// How many models `hiddenModels` leaves for "Show all models".
int hiddenCountOf(String provider, List<ModelInfo> models) =>
    (_hidden[models] ??= {}).putIfAbsent(provider, () => hiddenModels(provider, models).length);

/// How many models can run the agent (`agentModels`).
int agentCountOf(String provider, List<ModelInfo> models) =>
    (_agents[models] ??= {}).putIfAbsent(provider, () => agentModels(provider, models).length);

/// The provider's own picks (`pickTiers`).
TierPicks? tierPicksOf(String provider, List<ModelInfo> models) =>
    (_picks[models] ??= {}).putIfAbsent(provider, () => (pickTiers(provider, models),)).$1;

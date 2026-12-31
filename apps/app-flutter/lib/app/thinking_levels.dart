// The thinking levels the app offers for the chat (the web app's `agent/thinking-levels.ts`), one
// rule: none where no role's model can be told to think (a chat model on this device); else the
// default, off, low, medium, high, and Extra high / Maximum where a role's model takes them. A
// stored level the roles' models do not offer is not sent: the run is on the default, and the
// chip says so. Pure.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ThinkingChoice, thinkingChoices;

import 'tuning.dart' show levelsAbove;

/// The levels offered for [picks], in menu order (none: no chip).
List<ThinkingChoice> chatThinkingLevels(RolePicks picks) {
  final thinking = [
    for (final tier in tiers)
      if (!isOnDeviceProvider(picks[tier].provider)) picks[tier],
  ];
  if (thinking.isEmpty) return const [];
  final above = {for (final r in thinking) ...levelsAbove(r.provider, r.model.id)};
  return [
    for (final level in thinkingChoices)
      if ((level != 'xhigh' && level != 'max') || above.contains(level)) level,
  ];
}

/// The chat's thinking for the next run: what the chip offers and what the run is given;
/// [fellBack] is the stored level when the models do not offer it (the run is on the default).
typedef ChatThinking = ({
  List<ThinkingChoice> offered,
  ThinkingChoice level,
  ThinkingChoice? fellBack,
});

/// The run's level from the [stored] one and the levels [offered].
ChatThinking chatThinkingOf(List<ThinkingChoice> offered, ThinkingChoice stored) =>
    stored == 'auto' || offered.contains(stored)
    ? (offered: offered, level: stored, fellBack: null)
    : (offered: offered, level: 'auto', fellBack: stored);

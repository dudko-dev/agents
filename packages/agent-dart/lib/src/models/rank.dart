// Auto across providers - the port of the app's `models/rank.ts`: each role picked from ALL the
// connected providers. A quality and a cost class per family (`data.rankFamilies`, generated),
// then the window, images, a vendor's own API before a reseller, the providers' order. Pure.

import '../providers/model_info.dart';
import 'classify.dart';
import 'data.g.dart' as data;
import 'families.dart';
import 'order.dart';
import 'tiers.dart';

/// A provider whose models are the person's own (a server, or this device): never cloud.
bool ownModels(String provider) =>
    data.rankOwnKinds.contains(kindOf(provider)) || data.rankOnDeviceProviders.contains(provider);

/// One provider's pick for a role: a candidate of Auto across providers.
typedef Candidate = ({String provider, TierPick pick});

/// A model's classes (`classesOf`): the family's, else from its kind and its listed price.
({int quality, int cost}) classesOf(String provider, ModelInfo model) {
  if (data.rankOwnKinds.contains(kindOf(provider))) {
    return (quality: data.rankOwnQuality, cost: data.rankOwnCost);
  }
  if (data.rankOnDeviceProviders.contains(provider)) {
    return (quality: data.rankOnDeviceQuality, cost: data.rankOnDeviceCost);
  }
  final c = classify(provider, model);
  final known = data.rankFamilies[c.key];
  if (known != null) return (quality: known.$1, cost: known.$2);
  final quality = c.kind == 'smart' ? 4 : (c.kind == 'medium' ? 3 : 2);
  final p = model.price;
  final price = p == null ? null : p.input + p.output;
  final cost = price == null
      ? 3
      : price < 1
      ? 1
      : price < 5
      ? 2
      : price < 15
      ? 3
      : price < 40
      ? 4
      : 5;
  return (quality: quality, cost: cost);
}

Map<String, num> _factsOf(Candidate c) {
  final classes = classesOf(c.provider, c.pick.model);
  final m = c.pick.model;
  final window = m.contextWindow ?? defaultWindow;
  return {
    'cloud': ownModels(c.provider) ? 0 : 1,
    'native': m.tools ? 1 : 0,
    'fits': window >= data.rankMinWindow ? 1 : 0,
    'quality': classes.quality,
    'cheap': -classes.cost,
    'vision': m.vision == true ? 2 : (m.vision == false ? 0 : 1),
    'window': window,
    'direct': data.rankResellers.contains(c.provider) ? 0 : 1,
    'order': -providerKinds.indexOf(kindOf(c.provider)),
  };
}

/// What each role is ranked by, left to right (higher first).
const Map<String, List<String>> rankKeys = {
  'smart': ['cloud', 'native', 'fits', 'quality', 'direct', 'vision', 'cheap', 'window', 'order'],
  'medium': ['native', 'fits', 'quality', 'cheap', 'direct', 'vision', 'window', 'order'],
  'cheap': ['native', 'fits', 'cheap', 'quality', 'direct', 'vision', 'window', 'order'],
};

/// The candidates of a role, best first (`rankAcross`). Pure.
List<Candidate> rankAcross(String tier, Iterable<Candidate> candidates) {
  final list = candidates.toList();
  final facts = [for (final c in list) _factsOf(c)];
  final indexed = [for (var i = 0; i < list.length; i++) i];
  final order = sortedStable(indexed, (a, b) {
    for (final key in rankKeys[tier]!) {
      if (facts[a][key] != facts[b][key]) return facts[b][key]! - facts[a][key]!;
    }
    return localeCompare(list[a].pick.model.id, list[b].pick.model.id);
  });
  return [for (final i in order) list[i]];
}

/// One role's model with the provider it runs on (`RolePick`).
class RolePick extends TierPick {
  const RolePick(super.model, super.reason, this.provider);
  final String provider;

  /// `provider|id`: a model's identity across providers (`roleKey`).
  String get key => '$provider|${model.id}';
}

/// The three roles, each any connected provider's model (`RolePicks`).
class RolePicks {
  const RolePicks(this.smart, this.medium, this.cheap);
  final RolePick smart;
  final RolePick medium;
  final RolePick cheap;

  RolePick operator [](String tier) => switch (tier) {
    'smart' => smart,
    'medium' => medium,
    'cheap' => cheap,
    _ => throw ArgumentError.value(tier, 'tier'),
  };

  /// How many different models the three are (by provider and id).
  int get distinct => {smart.key, medium.key, cheap.key}.length;

  static RolePicks of(Map<String, RolePick> by) =>
      RolePicks(by['smart']!, by['medium']!, by['cheap']!);
}

/// A provider's listing, as the picks are made from it.
typedef ProviderListing = ({String provider, List<ModelInfo> models});

/// One provider's own three picks, each marked with the provider (`providerPicks`).
RolePicks? providerPicks(String provider, List<ModelInfo> models) {
  final picks = pickTiers(provider, models);
  if (picks == null) return null;
  RolePick of(String t) => RolePick(picks[t].model, picks[t].reason, provider);
  return RolePicks(of('smart'), of('medium'), of('cheap'));
}

/// Auto across providers (`acrossPicks`): each provider's own pick for a role competes with the
/// others' for it; Smart first, then Balanced, then Fast, each a model not playing another role
/// when there is one left - of the same kind of tool calls as the best. Null when no listing can
/// drive the agent. Pure.
RolePicks? acrossPicks(Iterable<ProviderListing> listings) {
  final own = [
    for (final l in listings)
      if (pickTiers(l.provider, l.models) case final picks?) (provider: l.provider, picks: picks),
  ];
  if (own.isEmpty) return null;
  final used = <String>{};
  final out = <String, RolePick>{};
  for (final tier in tiers) {
    final ranked = rankAcross(tier, [
      for (final p in own) (provider: p.provider, pick: p.picks[tier]),
    ]);
    final top = ranked.first;
    final best =
        ranked
            .where(
              (c) =>
                  !used.contains('${c.provider}|${c.pick.model.id}') &&
                  c.pick.model.tools == top.pick.model.tools,
            )
            .firstOrNull ??
        top;
    // "The same as Balanced" is about that provider's own three, not these: the reason of the pick
    // it repeats says why the model is there.
    final three = own.firstWhere((p) => p.provider == best.provider).picks;
    var of = best.pick.reason;
    for (var n = 0; of.code == 'reused' && n < tiers.length; n++) {
      of = three[of.of!].reason;
    }
    out[tier] = RolePick(
      best.pick.model,
      PickReason('across', across: of.code == 'reused' ? const PickReason('nearest') : of),
      best.provider,
    );
    used.add(out[tier]!.key);
  }
  return RolePicks.of(out);
}

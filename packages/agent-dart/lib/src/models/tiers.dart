// A provider's three roles from its own listing - the port of the app's `models/tiers.ts`. Pure:
// the same listing gives the same picks (and the same as the app's: `test/models_golden_test.dart`).

import '../providers/model_info.dart';
import 'classify.dart';
import 'data.g.dart' as data;
import 'families.dart';
import 'fitness.dart';
import 'order.dart';

/// Why a model got its role (`PickReason`): `newest` (with [family], [preview]), `cheapest`,
/// `priciest`, `middle`, `nearest`, `reused` (with [of], a tier), `only`, `override`, `across`
/// (with [across]: this provider's own reason).
class PickReason {
  const PickReason(this.code, {this.family, this.preview, this.of, this.across});
  final String code;
  final String? family;
  final bool? preview;
  final String? of;
  final PickReason? across;

  Map<String, Object?> toJson() => {
    'code': code,
    if (family != null) 'family': family,
    if (preview != null) 'preview': preview,
    if (of != null) 'of': of,
    if (across != null) 'of': across!.toJson(),
  };

  @override
  bool operator ==(Object other) =>
      other is PickReason &&
      other.code == code &&
      other.family == family &&
      other.preview == preview &&
      other.of == of &&
      other.across == across;

  @override
  int get hashCode => Object.hash(code, family, preview, of, across);

  @override
  String toString() => 'PickReason(${toJson()})';
}

/// A model for a role, and why.
class TierPick {
  const TierPick(this.model, this.reason);
  final ModelInfo model;
  final PickReason reason;
}

/// A provider's three picks (`TierPicks`): by tier (`smart`, `medium`, `cheap`).
class TierPicks {
  const TierPicks(this.smart, this.medium, this.cheap);
  final TierPick smart;
  final TierPick medium;
  final TierPick cheap;

  TierPick operator [](String tier) => switch (tier) {
    'smart' => smart,
    'medium' => medium,
    'cheap' => cheap,
    _ => throw ArgumentError.value(tier, 'tier'),
  };

  /// How many different models the three are.
  int get distinct => {smart.model.id, medium.model.id, cheap.model.id}.length;
}

num _priceOf(ModelInfo m) => m.price != null ? m.price!.input + m.price!.output : double.infinity;

/// Newer first: version, a stable release over a preview, an alias first, the date, `created`.
num _newerFirst(Classified a, Classified b) => or(
  compareVersions(b.version, a.version),
  () => or(
    (a.preview ? 1 : 0) - (b.preview ? 1 : 0),
    () => or(
      (a.date == 0 ? -1 : 0) - (b.date == 0 ? -1 : 0),
      () => or(b.date - a.date, () => (b.model.created ?? 0) - (a.model.created ?? 0)),
    ),
  ),
);

/// The newest of each family; a preview passed over when a stable at least as new exists.
List<Classified> _newestPerFamily(List<Classified> list) {
  final byFamily = <String, List<Classified>>{};
  for (final c in list) {
    (byFamily[c.key] ??= []).add(c);
  }
  return [
    for (final members in byFamily.values)
      sortedStable(
        members.where(
          (c) =>
              !c.preview ||
              !members.any((s) => !s.preview && compareVersions(s.version, c.version) >= 0),
        ),
        _newerFirst,
      ).first,
  ];
}

num Function(Classified, Classified) _acrossFamilies(String provider, String tier) {
  if (kindOf(provider) == 'openrouter') {
    return tier == 'cheap'
        ? (a, b) => _priceOf(a.model) - _priceOf(b.model)
        : (a, b) => or((b.model.created ?? 0) - (a.model.created ?? 0), () => _newerFirst(a, b));
  }
  if (kindOf(provider) == 'google') {
    return (a, b) => or(_newerFirst(a, b), () => a.priority - b.priority);
  }
  return (a, b) => or(a.priority - b.priority, () => _newerFirst(a, b));
}

PickReason _reasonOf(String provider, String tier, Classified c) =>
    tier == 'cheap' && kindOf(provider) == 'openrouter'
    ? const PickReason('cheapest')
    : PickReason('newest', family: c.family, preview: c.preview);

num _roughRank(Classified c) =>
    switch (c.kind) {
      'smart' => 3,
      'medium' => 2,
      'cheap' => 1,
      _ => 1.5,
    } +
    (c.version.isEmpty ? 0 : c.version[0]) / 100;

/// The models the tiers may be picked from - and a person may choose for one (`eligibleModels`).
List<ModelInfo> eligibleModels(String provider, Iterable<ModelInfo> models) =>
    agentModels(provider, models);

/// Pick the smart, medium and cheap model from a provider's listing (`pickTiers`): the family
/// tables first, unknown families by price, then the nearest model left, and only then one that
/// already has a role (`reused`). Null when nothing can drive the agent.
TierPicks? pickTiers(String provider, List<ModelInfo> models) {
  // A model a run found gone is not picked while another can drive the agent (with none, the
  // listing is picked from as it stands).
  final live = [
    for (final m in models)
      if (!m.gone) m,
  ];
  if (live.length < models.length) {
    final picks = pickTiers(provider, live);
    if (picks != null) return picks;
  }
  final fit = eligibleModels(provider, models);
  final pool = [
    for (final m in fit.isNotEmpty ? fit : choosableModels(provider, models))
      if (classify(provider, m) case final c when c.kind != 'premium') c,
  ];
  if (pool.isEmpty) return null;
  final known = [
    for (final c in pool)
      if (c.kind != null) c,
  ];
  final families = {
    for (final tier in tiers)
      tier: sortedStable(
        _newestPerFamily([
          for (final c in known)
            if (c.kind == tier) c,
        ]),
        _acrossFamilies(provider, tier),
      ),
  };
  final priced = sortedStable(
    pool.where(
      (c) =>
          c.kind == null &&
          !c.model.id.contains(':') &&
          c.model.price != null &&
          _priceOf(c.model) > 0 &&
          (c.model.contextWindow ?? 32000) >= 32000,
    ),
    (a, b) => _priceOf(a.model) - _priceOf(b.model),
  );
  final byPrice = <String, List<(Classified, PickReason)>>{
    'smart': [if (priced.isNotEmpty) (priced.last, const PickReason('priciest'))],
    'medium': [
      if (priced.isNotEmpty) (priced[(priced.length - 1) ~/ 2], const PickReason('middle')),
    ],
    'cheap': [if (priced.isNotEmpty) (priced.first, const PickReason('cheapest'))],
  };
  final used = <String>{};
  final picks = <String, TierPick>{};
  for (final tier in tiers) {
    final fromFamily = families[tier]!.where((c) => !used.contains(c.model.id)).firstOrNull;
    final fromPrice = known.isNotEmpty
        ? null
        : byPrice[tier]!.where((p) => !used.contains(p.$1.model.id)).firstOrNull;
    if (fromFamily != null) {
      picks[tier] = TierPick(fromFamily.model, _reasonOf(provider, tier, fromFamily));
    } else if (fromPrice != null) {
      picks[tier] = TierPick(fromPrice.$1.model, fromPrice.$2);
    }
    if (picks[tier] != null) used.add(picks[tier]!.model.id);
  }
  for (final tier in tiers) {
    if (picks[tier] != null) continue;
    final rest = sortedStable(
      pool.where((c) => !used.contains(c.model.id)),
      (a, b) => _roughRank(b) - _roughRank(a),
    );
    if (rest.isEmpty) continue;
    final nearest = switch (tier) {
      'smart' => rest.first,
      'cheap' => rest.last,
      _ => rest[(rest.length - 1) ~/ 2],
    };
    picks[tier] = TierPick(nearest.model, const PickReason('nearest'));
    used.add(nearest.model.id);
  }
  const reuse = {
    'smart': ['medium', 'cheap'],
    'medium': ['smart', 'cheap'],
    'cheap': ['medium', 'smart'],
  };
  for (final tier in tiers) {
    if (picks[tier] != null) continue;
    final of = reuse[tier]!.firstWhere((t) => picks[t] != null);
    picks[tier] = TierPick(picks[of]!.model, PickReason('reused', of: of));
  }
  if (pool.length == 1) picks['smart'] = TierPick(picks['smart']!.model, const PickReason('only'));
  // On this device ONE model plays every role: the device holds one engine.
  if (isOnDeviceProvider(provider)) {
    for (final tier in ['medium', 'cheap']) {
      picks[tier] = TierPick(picks['smart']!.model, const PickReason('reused', of: 'smart'));
    }
  }
  return TierPicks(picks['smart']!, picks['medium']!, picks['cheap']!);
}

/// The window a run must fit: the smallest of the three models' (`runWindow`).
int windowOfModels(Iterable<ModelInfo> models) =>
    models.map((m) => m.contextWindow ?? defaultWindow).reduce((a, b) => a < b ? a : b);

int runWindow(TierPicks picks) =>
    windowOfModels([picks.smart.model, picks.medium.model, picks.cheap.model]);

/// A listing older than this is read again (`LISTING_MAX_AGE_MS`).
const int listingMaxAgeMs = data.listingMaxAgeMs;

bool isStale(int fetchedAt, int now) => !(now - fetchedAt < listingMaxAgeMs);

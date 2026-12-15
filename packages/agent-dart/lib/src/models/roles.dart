// The three roles of a run, each a model of ANY connected provider - the port of the app's
// `models/roles.ts`: Auto (the chat provider's own three, or with Auto across providers each role
// across all of them), the person's choice per role on top (a choice that cannot be used falls
// back to Auto for that role, and says why). Pure.

import '../providers/model_info.dart';
import 'families.dart';
import 'fitness.dart';
import 'rank.dart';
import 'tiers.dart';

/// The person's model for one role.
typedef RoleModel = ({String provider, String id});

/// A choice that could not be used: the role runs on Auto (`why`: `disconnected` or `gone`).
typedef RoleFallback = ({String tier, RoleModel choice, String why});

/// Whether Auto picks across providers (`acrossOn`): the setting - by default on - and only with
/// more than one provider. A HOST's default is its own: `ModelChoiceConfig.autoAcross` is off
/// unless the host turns it on.
bool acrossOn(bool? setting, int connected) => connected > 1 && (setting ?? true);

ModelInfo? _find(Iterable<ProviderListing> listings, RoleModel choice) {
  final listing = listings.where((l) => l.provider == choice.provider).firstOrNull;
  if (listing == null) return null;
  return choosableModels(
    listing.provider,
    listing.models,
  ).where((m) => m.id == choice.id).firstOrNull;
}

/// Auto (`autoPicks`): the chat provider's own three ([operator]), or each role across all the
/// listings when [across].
RolePicks? autoPicks({
  required String? operator,
  required List<ProviderListing> listings,
  required bool across,
}) {
  if (across && listings.length > 1) return acrossPicks(listings);
  final own = listings.where((l) => l.provider == operator).firstOrNull;
  return own == null ? null : providerPicks(own.provider, own.models);
}

/// The roles of a run (`resolveRoles`): Auto with the person's [choices] on top. [connected]: the
/// providers with a key (and, for a host, enabled); a listing of another is not used.
({RolePicks? picks, List<RoleFallback> fallbacks}) resolveRoles({
  required String? operator,
  required List<String> connected,
  required List<ProviderListing> listings,
  Map<String, RoleModel> choices = const {},
  bool across = false,
}) {
  final usable = [
    for (final l in listings)
      if (connected.contains(l.provider)) l,
  ];
  final auto = autoPicks(operator: operator, listings: usable, across: across);
  final fallbacks = <RoleFallback>[];
  final out = <String, RolePick>{};
  for (final tier in tiers) {
    final choice = choices[tier];
    if (choice != null) {
      if (!connected.contains(choice.provider)) {
        fallbacks.add((tier: tier, choice: choice, why: 'disconnected'));
      } else {
        final model = _find(usable, choice);
        if (model != null) {
          out[tier] = RolePick(model, const PickReason('override'), choice.provider);
          continue;
        }
        fallbacks.add((tier: tier, choice: choice, why: 'gone'));
      }
    }
    if (auto != null) out[tier] = auto[tier];
  }
  if (!tiers.every(out.containsKey)) return (picks: null, fallbacks: fallbacks);
  return (picks: RolePicks.of(out), fallbacks: fallbacks);
}

/// ONE model in every role (`singleRolePicks`), or null when it cannot run the agent (any more).
RolePicks? singleRolePicks(List<ProviderListing> listings, RoleModel? chosen) {
  if (chosen == null) return null;
  final model = _find(listings, chosen);
  if (model == null) return null;
  final pick = RolePick(model, const PickReason('override'), chosen.provider);
  return RolePicks(pick, pick, pick);
}

/// The providers a run's roles go to, each once, in the order of the roles.
List<String> providersOf(RolePicks picks) => {for (final t in tiers) picks[t].provider}.toList();

/// Whether the models read an attached picture (`readsImages`): false when any is known not to,
/// true when all are known to, else null (the core decides).
bool? readsImages(Iterable<ModelInfo> models) {
  if (models.any((m) => m.vision == false)) return false;
  return models.isNotEmpty && models.every((m) => m.vision == true) ? true : null;
}

/// What a run of these roles can do, as the core is told (`runFacts`): the window every step must
/// fit, whether a picture can be read, and whether the run's tools must be prompted (a model
/// without native tool calls: the core's tool mode is one per run - `AgentConfig.toolMode`).
({int window, bool? images, bool prompted}) runFacts(RolePicks picks) {
  final models = [for (final t in tiers) picks[t].model];
  return (
    window: windowOfModels(models),
    images: readsImages(models),
    prompted: models.any((m) => !m.tools),
  );
}

/// What a role's list on a provider's screen shows as selected (`ProviderSelect`): `model` (with
/// [id]), `auto`, or `elsewhere`.
typedef ProviderSelect = ({String kind, String? id});

/// A role as a provider's own screen shows it (`ProviderRole`).
typedef ProviderRole = ({String tier, TierPick? model, RolePick? elsewhere, ProviderSelect select});

/// The models a provider's screen offers for a role (`offeredModels`).
List<ModelInfo> offeredModels(String provider, List<ProviderListing> listings) {
  final listing = listings.where((l) => l.provider == provider).firstOrNull;
  return listing == null ? const [] : eligibleModels(provider, listing.models);
}

/// Each role as a provider's screen shows it (`providerRoles`). Pure.
List<ProviderRole> providerRoles({
  required String provider,
  required RolePicks picks,
  Map<String, RoleModel> choices = const {},
  TierPicks? own,
}) => [
  for (final tier in tiers)
    () {
      final pick = picks[tier];
      if (pick.provider != provider) {
        return (
          tier: tier,
          model: own?[tier],
          elsewhere: pick,
          select: (kind: 'elsewhere', id: null),
        );
      }
      final choice = choices[tier];
      final chosen = choice?.provider == provider && choice?.id == pick.model.id;
      return (
        tier: tier,
        model: pick as TierPick,
        elsewhere: null,
        select: chosen ? (kind: 'model', id: pick.model.id) : (kind: 'auto', id: null),
      );
    }(),
];

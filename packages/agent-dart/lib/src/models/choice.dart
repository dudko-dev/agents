// What a host turns on of the model choice: which providers take part, and whether Auto may pick
// across providers. Nothing is on by default - the host enables each provider, and Auto across
// providers is opt-in (the app's switch defaults to on with two providers; a host's does not).

import '../providers/model_info.dart';
import 'rank.dart';
import 'roles.dart';

class ModelChoiceConfig {
  const ModelChoiceConfig({this.providers = const {}, this.autoAcross = false});

  /// The providers the roles may be picked from (`google`, ..., `device`; `local` for every one
  /// of the person's servers, or `local:<id>` for one). A provider not here is never picked, its
  /// listing is not used, and a choice of its model falls back to Auto (`disconnected`).
  final Set<String> providers;

  /// Whether Auto may pick each role across all the enabled providers.
  final bool autoAcross;

  bool isEnabled(String provider) =>
      providers.contains(provider) || (isServerProvider(provider) && providers.contains('local'));

  /// The roles of a run (`resolveRoles`) over the enabled providers of [connected]; across
  /// providers only when [autoAcross] and the person's [acrossSetting] (default on) allow it.
  ({RolePicks? picks, List<RoleFallback> fallbacks}) resolve({
    required String? operator,
    required List<String> connected,
    required List<ProviderListing> listings,
    Map<String, RoleModel> choices = const {},
    bool? acrossSetting,
  }) {
    final enabled = [
      for (final p in connected)
        if (isEnabled(p)) p,
    ];
    return resolveRoles(
      operator: operator,
      connected: enabled,
      listings: listings,
      choices: choices,
      across: autoAcross && acrossOn(acrossSetting, enabled.length),
    );
  }
}

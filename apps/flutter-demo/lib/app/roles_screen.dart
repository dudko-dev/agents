// The roles and a provider's models, as the app shows them (`apps/app`'s `ui/TiersScreen.tsx`
// under `app.css`'s `.tiers` / `.tierlist` / `.tier` / `.across`): each role's model with its
// provider, why it was picked and its window, a choice per role from every connected provider's
// listing (Automatic first), "Auto across providers" with more than one provider, "Show all
// models", the listing's line with "Refresh the list", and "Start chatting". The picks are the
// Dart core's (`resolveRoles`, `providerRoles`): nothing is decided here.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'words.dart';

/// What both screens read: the connected providers' listings and the person's choices.
class RolesInput {
  const RolesInput({
    required this.connected,
    required this.listings,
    required this.picks,
    required this.fallbacks,
    required this.choices,
    required this.across,
    required this.nameOf,
  });

  /// The connected providers that have a listing, in the start screen's order.
  final List<String> connected;
  final List<ProviderListing> listings;
  final RolePicks picks;
  final List<RoleFallback> fallbacks;
  final Map<String, RoleModel> choices;

  /// "Auto across providers" as in effect.
  final bool across;
  final String Function(String provider) nameOf;

  bool get several => connected.length > 1;
}

String _value(RoleModel? c) => c == null ? '' : '${c.provider}|${c.id}';

RoleModel? _choiceOf(String value) {
  final bar = value.indexOf('|');
  if (bar <= 0) return null;
  return (provider: value.substring(0, bar), id: value.substring(bar + 1));
}

String _reasonLine(TierPick pick) {
  final window = pick.model.contextWindow;
  final reason = reasonText(pick.reason);
  return window == null ? reason : '$reason · ${compactTokens(window)} tokens of context';
}

/// `.tier__head`: the role (accent-strong, 650), what it does, and a badge at its end.
class _TierHead extends StatelessWidget {
  const _TierHead({required this.tier, this.badge, this.accent = false});
  final String tier;
  final String? badge;
  final bool accent;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(
          child: Wrap(
            spacing: 10,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.end,
            children: [
              Semantics(
                header: true,
                child: Text(
                  tierName(tier),
                  style: look.text(weight: FontWeight.w700, color: look.accentStrong),
                ),
              ),
              Text(tierHint(tier), style: look.text(size: 14, color: look.muted)),
            ],
          ),
        ),
        if (badge != null) ...[const SizedBox(width: 10), AppBadge(badge!, accent: accent)],
      ],
    );
  }
}

/// `.card.across`: a switch row (min-height 44, the name 650) and its sentence.
class AcrossCard extends StatelessWidget {
  const AcrossCard({
    super.key,
    required this.label,
    required this.value,
    required this.onChanged,
    required this.hint,
  });
  final String label;
  final bool value;
  final ValueChanged<bool> onChanged;
  final String hint;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return AppCard(
      child: Gapped(
        gap: 4,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              children: [
                Expanded(
                  child: Text(label, style: look.text(weight: FontWeight.w700)),
                ),
                const SizedBox(width: 12),
                AppSwitch(value: value, onChanged: onChanged, semanticLabel: label),
              ],
            ),
          ),
          Text(hint, style: look.text(size: 14, color: look.muted)),
        ],
      ),
    );
  }
}

/// `.listing`: "{n} suitable models · List from {date} Refresh the list" (and an error under it).
class ListingLine extends StatelessWidget {
  const ListingLine({
    super.key,
    required this.provider,
    required this.listing,
    required this.named,
    required this.name,
    required this.refreshing,
    required this.onRefresh,
    this.error,
  });
  final String provider;
  final Listing listing;
  final bool named;
  final String name;
  final bool refreshing;
  final VoidCallback onRefresh;
  final String? error;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final count = agentModels(provider, listing.models).length;
    final style = look.text(size: 14, color: look.muted);
    return Gapped(
      gap: 6,
      children: [
        Wrap(
          key: ValueKey('listing-$provider'),
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              '${named ? '$name: ' : ''}$count suitable model${count == 1 ? '' : 's'} · '
              'List from ${listingDate(listing.fetchedAt)} ',
              style: style,
            ),
            // `.listing .linkbtn`: a control of its own size (min-height 40).
            Semantics(
              button: true,
              enabled: !refreshing,
              child: InkWell(
                key: ValueKey('refresh-$provider'),
                onTap: refreshing ? null : onRefresh,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 40),
                  child: Align(
                    widthFactor: 1,
                    child: Text(
                      'Refresh the list',
                      style: look
                          .text(size: 14, color: look.accentStrong)
                          .copyWith(
                            decoration: TextDecoration.underline,
                            decorationColor: look.accentStrong,
                          ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        if (error != null) Text(error!, style: look.text(color: look.danger)),
      ],
    );
  }
}

/// The roles across every connected provider (the app's `tiers` screen).
List<Widget> rolesScreen(
  BuildContext context, {
  required RolesInput input,
  required bool showAll,
  required ValueChanged<bool> onShowAll,
  required void Function(String tier, RoleModel? choice) onChoice,
  required ValueChanged<bool> onAcross,
  required List<Widget> listingLines,
  required VoidCallback onContinue,
  TuneModel? onTune,
}) {
  final look = DemoLook.read(context);
  final several = input.several;
  final keep = {for (final c in input.choices.values) c.id};
  var hidden = 0;
  for (final l in input.listings) {
    hidden += hiddenModels(l.provider, l.models).length;
  }
  return [
    Text(
      several
          ? 'Picked for you from what your providers offer. Each role can be any model of any of '
                'them.'
          : 'Picked for you from what ${input.nameOf(input.connected.first)} offers. You can '
                'change each one.',
      style: look.text(size: 17, color: look.muted),
    ),
    if (several)
      AcrossCard(
        key: const ValueKey('across'),
        label: 'Auto across providers',
        value: input.across,
        onChanged: onAcross,
        hint:
            'Each role is picked from all your providers: the strongest for Smart, the best value '
            'for Balanced, the lowest cost for Fast. Every call goes to its own provider, with its '
            'own key.',
      ),
    for (final tier in tiers)
      Builder(
        builder: (context) {
          final pick = input.picks[tier];
          final fallback = input.fallbacks.where((f) => f.tier == tier).firstOrNull;
          final value = fallback != null ? '' : _value(input.choices[tier]);
          return AppCard(
            key: ValueKey('tier-$tier'),
            child: Gapped(
              gap: 6,
              children: [
                _TierHead(tier: tier, badge: several ? input.nameOf(pick.provider) : null),
                Text(
                  pick.model.label,
                  key: ValueKey('tier-model-$tier'),
                  style: look.text(size: 18, weight: FontWeight.w600),
                ),
                Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Text(_reasonLine(pick), style: look.text(size: 14, color: look.muted)),
                ),
                if (fallback != null)
                  AppNote(
                    'Your choice, ${fallback.choice.id} '
                    '(${input.nameOf(fallback.choice.provider)}), is not available now, so Auto '
                    'is used for this role.',
                  ),
                SelectBox<String>(
                  key: ValueKey('tier-select-$tier'),
                  app: true,
                  semanticLabel: tierName(tier),
                  value: value,
                  options: [
                    const SelectOption('', 'Automatic'),
                    for (final l in input.listings)
                      for (final row in chatList(
                        l.provider,
                        l.models,
                        showAll: showAll,
                        keep: keep,
                      ))
                        SelectOption(
                          '${l.provider}|${row.model.id}',
                          row.reason == null
                              ? row.model.label
                              : '${row.model.label} (${_whyText(row.reason!)})',
                          group: several ? input.nameOf(l.provider) : null,
                        ),
                  ],
                  onChanged: (v) => onChoice(tier, _choiceOf(v)),
                ),
                if (onTune != null) _tuneButton(tier, pick.provider, pick.model, onTune),
              ],
            ),
          );
        },
      ),
    if (hidden > 0)
      AcrossCard(
        key: const ValueKey('show-all-models'),
        label: 'Show all models',
        value: showAll,
        onChanged: onShowAll,
        hint:
            'Models that cannot run the agent are hidden: $hidden. Switch this on to list them '
            'with the reason; you can still pick one.',
      ),
    if (input.picks.distinct < 3)
      const AppNote(
        'This provider has fewer than three suitable models, so one model takes more than one '
        'role.',
      ),
    ...listingLines,
    SizedBox(
      width: double.infinity,
      child: AppButton(
        key: const ValueKey('roles-continue'),
        label: 'Start chatting',
        primary: true,
        onPressed: onContinue,
      ),
    ),
  ];
}

String _whyText(String reason) => switch (reason) {
  'not-chat' => 'not a chat model',
  'no-tools' => 'no tool calling',
  _ => 'too small for the agent',
};

/// One provider's models (the app's `models` screen): what THIS provider gives each role, a
/// list of its models only; a role that runs on another provider says which.
List<Widget> providerModelsScreen(
  BuildContext context, {
  required String provider,
  required RolesInput input,
  required bool showAll,
  required void Function(String tier, RoleModel? choice) onChoice,
  required VoidCallback onRoles,
  required List<Widget> listingLines,
  required VoidCallback onContinue,
  TuneModel? onTune,
}) {
  final look = DemoLook.read(context);
  final name = input.nameOf(provider);
  final listing = input.listings.where((l) => l.provider == provider).firstOrNull;
  final own = listing == null ? null : pickTiers(provider, listing.models);
  final roles = providerRoles(
    provider: provider,
    picks: input.picks,
    choices: input.choices,
    own: own,
  );
  final keep = {for (final c in input.choices.values) c.id};
  return [
    Text(
      'The model $name gives each role. Choose one of its models to use it for that role.',
      style: look.text(size: 17, color: look.muted),
    ),
    Align(
      alignment: AlignmentDirectional.centerStart,
      child: AppButton(
        key: const ValueKey('roles-all'),
        label: 'Roles across all providers',
        onPressed: onRoles,
      ),
    ),
    for (final r in roles)
      AppCard(
        key: ValueKey('provider-tier-${r.tier}'),
        child: Gapped(
          gap: 6,
          children: [
            _TierHead(tier: r.tier, badge: r.elsewhere == null ? 'In use' : null, accent: true),
            if (r.model case final m?) ...[
              Text(m.model.label, style: look.text(size: 18, weight: FontWeight.w600)),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(_reasonLine(m), style: look.text(size: 14, color: look.muted)),
              ),
            ],
            if (r.elsewhere case final e?)
              AppNote(
                'In use: ${e.model.label} · ${input.nameOf(e.provider)}\n${reasonText(e.reason)}',
              ),
            SelectBox<String>(
              key: ValueKey('provider-select-${r.tier}'),
              app: true,
              semanticLabel: tierName(r.tier),
              value: switch (r.select.kind) {
                'model' => '$provider|${r.select.id}',
                'auto' => '',
                _ => '\u0000',
              },
              placeholder: 'Choose a model…',
              options: [
                const SelectOption('', 'Automatic'),
                if (listing != null)
                  for (final row in chatList(
                    provider,
                    listing.models,
                    showAll: showAll,
                    keep: keep,
                  ))
                    SelectOption(
                      '$provider|${row.model.id}',
                      row.reason == null
                          ? row.model.label
                          : '${row.model.label} (${_whyText(row.reason!)})',
                    ),
              ],
              onChanged: (v) => onChoice(r.tier, _choiceOf(v)),
            ),
            if (onTune != null)
              if (r.model case final m?) _tuneButton(r.tier, provider, m.model, onTune),
          ],
        ),
      ),
    if (own != null && own.distinct < 3)
      const AppNote(
        'This provider has fewer than three suitable models, so one model takes more than one '
        'role.',
      ),
    ...listingLines,
    SizedBox(
      width: double.infinity,
      child: AppButton(
        key: const ValueKey('roles-continue'),
        label: 'Start chatting',
        primary: true,
        onPressed: onContinue,
      ),
    ),
  ];
}

/// Opens a model's fine settings (the app's `tune` screen).
typedef TuneModel = void Function(String provider, ModelInfo model);

/// "Fine-tune {model}" under a role's select (`.btn--small.btn--ghost.tier__tune`, 40 px).
Widget _tuneButton(String tier, String provider, ModelInfo model, TuneModel onTune) => SizedBox(
  width: double.infinity,
  child: AppButton(
    key: ValueKey('tune-$tier'),
    label: 'Fine-tune ${model.label}',
    small: true,
    ghost: true,
    onPressed: () => onTune(provider, model),
  ),
);

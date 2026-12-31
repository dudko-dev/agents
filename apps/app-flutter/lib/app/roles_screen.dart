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
import 'model_lists.dart';
import 'tuning.dart';
import 'words.dart';
import 'i18n.dart';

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
    this.single,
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

  /// The one model the chat is set to, if it is: the roles wait for Auto.
  final RoleModel? single;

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
  return window == null
      ? reason
      : '$reason · ${tr('tiers.window', {'tokens': compactTokens(window)})}';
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
    final count = agentCountOf(provider, listing.models);
    final style = look.text(size: 14, color: look.muted);
    return Gapped(
      gap: 6,
      children: [
        Wrap(
          key: ValueKey('listing-$provider'),
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              '${named ? '$name: ' : ''}${trn('tiers.count', count)}'
              '${listing.fetchedAt > 0 ? ' · ${tr('tiers.updated', {'date': listingDate(listing.fetchedAt)})}' : ''} ',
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
                      tr('tiers.refresh'),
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

/// The chat is set to one model: the roles wait for Auto, and the screen says so.
List<Widget> _singleNote(RolesInput input) => [
  if (input.single case final one?)
    AppNote(
      tr('tiers.single', {
        'model':
            input.listings
                .where((l) => l.provider == one.provider)
                .expand((l) => l.models)
                .where((m) => m.id == one.id)
                .firstOrNull
                ?.label ??
            one.id,
      }),
      key: const ValueKey('tiers-single'),
    ),
];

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
  List<Widget> inUse = const [],
  TuneModel? onTune,
  void Function(String tier)? onSearch,
  Map<String, String> roleTuning = const {},
  void Function(String role, String? level)? onThinking,
}) {
  final look = DemoLook.read(context);
  final several = input.several;
  final keep = {for (final c in input.choices.values) c.id};
  var hidden = 0;
  var offered = 0;
  for (final l in input.listings) {
    hidden += hiddenCountOf(l.provider, l.models);
    offered += chatListOf(l.provider, l.models, showAll: showAll, keep: keep).length;
  }
  return [
    Text(
      several
          ? tr('tiers.leadAll')
          : tr('tiers.lead', {'provider': input.nameOf(input.connected.first)}),
      style: look.text(size: 17, color: look.muted),
    ),
    ..._singleNote(input),
    ...inUse,
    if (several)
      AcrossCard(
        key: const ValueKey('across'),
        label: tr('chat.autoAcross'),
        value: input.across,
        onChanged: onAcross,
        hint: tr('tiers.acrossHint'),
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
                    tr('tiers.fallback', {
                      'model': fallback.choice.id,
                      'provider': input.nameOf(fallback.choice.provider),
                    }),
                  ),
                SelectBox<String>(
                  key: ValueKey('tier-select-$tier'),
                  app: true,
                  semanticLabel: tierName(tier),
                  value: value,
                  options: [
                    SelectOption('', tr('tiers.auto')),
                    for (final l in input.listings)
                      for (final row in chatListOf(
                        l.provider,
                        l.models,
                        showAll: showAll,
                        keep: keep,
                      ))
                        SelectOption(
                          '${l.provider}|${row.model.id}',
                          row.reason == null
                              ? row.model.label
                              : '${row.model.label} (${whyText(row.reason!)})',
                          group: several ? input.nameOf(l.provider) : null,
                        ),
                  ],
                  onChanged: (v) => onChoice(tier, _choiceOf(v)),
                ),
                if (onSearch != null && offered > pickerFrom) _searchButton(tier, onSearch),
                if (onTune != null) _tuneButton(tier, pick.provider, pick.model, onTune),
                if (onThinking != null && thinkingRoles.contains(tier))
                  _RoleThinking(
                    tier: tier,
                    provider: pick.provider,
                    model: pick.model.id,
                    level: roleTuning[tier],
                    onChanged: (level) => onThinking(tier, level),
                  ),
              ],
            ),
          );
        },
      ),
    if (hidden > 0)
      AcrossCard(
        key: const ValueKey('show-all-models'),
        label: tr('models.showAll'),
        value: showAll,
        onChanged: onShowAll,
        hint: tr('models.hiddenNote', {'count': hidden}),
      ),
    if (input.picks.distinct < 3) AppNote(tr('tiers.reused')),
    ...listingLines,
    SizedBox(
      width: double.infinity,
      child: AppButton(
        key: const ValueKey('roles-continue'),
        label: tr('tiers.continue'),
        primary: true,
        onPressed: onContinue,
      ),
    ),
  ];
}

/// A role's thinking level on the Smart and the Balanced card (the app's `RoleThinking`): over its
/// model's fine setting, under the chat's chip. Every model a role takes here can think (the
/// providers with a key, the gateway, the person's own servers), so it is never disabled. A level
/// stored before that the model does not take is kept, and says what the run uses instead.
class _RoleThinking extends StatelessWidget {
  const _RoleThinking({
    required this.tier,
    required this.provider,
    required this.model,
    required this.level,
    required this.onChanged,
  });
  final String tier;
  final String provider;
  final String model;
  final String? level;

  /// The level chosen, or null for Auto.
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final above = levelsAbove(provider, model);
    bool beyond(String l) => l == 'xhigh' || l == 'max';
    // `tuneConfig`'s clamp: High on a model without the level.
    String option(String l) => beyond(l) && !above.contains(l)
        ? '${thinkingWords[l]} → ${thinkingWords['high']}'
        : thinkingWords[l]!;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Gapped(
        gap: 6,
        children: [
          Text(tr('tune.thinking'), style: look.text(weight: FontWeight.w500)),
          SelectBox<String>(
            key: ValueKey('thinking-$tier'),
            app: true,
            semanticLabel: '${tierName(tier)} ${tr('tune.thinking')}',
            value: level ?? '',
            options: [
              SelectOption('', tr('chat.auto')),
              for (final l in thinkingLevels)
                if (!beyond(l) || above.contains(l) || l == level) SelectOption(l, option(l)),
            ],
            onChanged: (v) => onChanged(v.isEmpty ? null : v),
          ),
          Text(tr('tiers.thinkingHint'), style: look.text(size: 14, color: look.muted)),
        ],
      ),
    );
  }
}

String whyText(String reason) => switch (reason) {
  'not-chat' => tr('models.whyNotChat'),
  'no-tools' => tr('models.whyNoTools'),
  _ => tr('models.whyTooSmall'),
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
  List<Widget> inUse = const [],
  TuneModel? onTune,
  void Function(String tier)? onSearch,
}) {
  final look = DemoLook.read(context);
  final name = input.nameOf(provider);
  final listing = input.listings.where((l) => l.provider == provider).firstOrNull;
  final own = listing == null ? null : tierPicksOf(provider, listing.models);
  final roles = providerRoles(
    provider: provider,
    picks: input.picks,
    choices: input.choices,
    own: own,
  );
  final keep = {for (final c in input.choices.values) c.id};
  final offered = listing == null
      ? 0
      : chatListOf(provider, listing.models, showAll: showAll, keep: keep).length;
  return [
    Text(
      tr('tiers.providerLead', {'provider': name}),
      style: look.text(size: 17, color: look.muted),
    ),
    ..._singleNote(input),
    ...inUse,
    Align(
      alignment: AlignmentDirectional.centerStart,
      child: AppButton(
        key: const ValueKey('roles-all'),
        label: tr('tiers.allRoles'),
        onPressed: onRoles,
      ),
    ),
    for (final r in roles)
      AppCard(
        key: ValueKey('provider-tier-${r.tier}'),
        child: Gapped(
          gap: 6,
          children: [
            _TierHead(
              tier: r.tier,
              badge: r.elsewhere == null && input.single == null ? tr('tiers.inUse') : null,
              accent: true,
            ),
            if (r.model case final m?) ...[
              Text(m.model.label, style: look.text(size: 18, weight: FontWeight.w600)),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(_reasonLine(m), style: look.text(size: 14, color: look.muted)),
              ),
            ],
            if (r.elsewhere case final e?)
              AppNote(
                '${tr('tiers.inUseElsewhere', {'model': e.model.label, 'provider': input.nameOf(e.provider)})}'
                '\n${reasonText(e.reason)}',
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
              placeholder: tr('tiers.chooseHere'),
              options: [
                SelectOption('', tr('tiers.auto')),
                if (listing != null)
                  for (final row in chatListOf(
                    provider,
                    listing.models,
                    showAll: showAll,
                    keep: keep,
                  ))
                    SelectOption(
                      '$provider|${row.model.id}',
                      row.reason == null
                          ? row.model.label
                          : '${row.model.label} (${whyText(row.reason!)})',
                    ),
              ],
              onChanged: (v) => onChoice(r.tier, _choiceOf(v)),
            ),
            if (onSearch != null && offered > pickerFrom) _searchButton(r.tier, onSearch),
            if (onTune != null)
              if (r.model case final m?) _tuneButton(r.tier, provider, m.model, onTune),
          ],
        ),
      ),
    if (own != null && own.distinct < 3) AppNote(tr('tiers.reused')),
    ...listingLines,
    SizedBox(
      width: double.infinity,
      child: AppButton(
        key: const ValueKey('roles-continue'),
        label: tr('tiers.continue'),
        primary: true,
        onPressed: onContinue,
      ),
    ),
  ];
}

/// Opens a model's fine settings (the app's `tune` screen).
typedef TuneModel = void Function(String provider, ModelInfo model);

/// A role's choice among more models than this has "Search…" too (the app's `PICKER_FROM`).
const pickerFrom = 20;

/// "Search…" under a role's choice: the picker, with the pinned and recent models on top.
Widget _searchButton(String tier, void Function(String tier) onSearch) => Align(
  alignment: AlignmentDirectional.centerStart,
  child: AppButton(
    key: ValueKey('search-$tier'),
    label: tr('picker.open'),
    small: true,
    onPressed: () => onSearch(tier),
  ),
);

/// "Fine-tune {model}" under a role's select (`.btn--small.btn--ghost.tier__tune`, 40 px).
Widget _tuneButton(String tier, String provider, ModelInfo model, TuneModel onTune) => SizedBox(
  width: double.infinity,
  child: AppButton(
    key: ValueKey('tune-$tier'),
    label: tr('tune.openFor', {'model': model.label}),
    small: true,
    ghost: true,
    onPressed: () => onTune(provider, model),
  ),
);

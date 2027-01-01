// The screens of the app outside the chat (apps/app/src/ui/Onboarding.tsx, Settings.tsx,
// ScreenHead.tsx): the start screen - what this is and the provider to connect -, a screen above
// the chat with its sticky head (Back, the title, Close), and Settings with its pill tabs. They
// draw; what each part does is the shell's (demo_app.dart).

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'providers.dart';
import 'i18n.dart';

/// `.page`: the bar on top (`.page__bar`: the brand, the language), then the screen's column.
class AppPage extends StatelessWidget {
  const AppPage({super.key, required this.children, this.tools = const []});
  final List<Widget> children;
  final List<Widget> tools;

  @override
  Widget build(BuildContext context) {
    final narrow = MediaQuery.sizeOf(context).width < 430;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AppBar62(
          children: [
            AppBrand(size: 22, compact: narrow),
            const Spacer(),
            ...tools,
          ],
        ),
        Expanded(child: AppMain(children: children)),
      ],
    );
  }
}

/// The start screen (`Onboarding`): the intro, then a card per provider.
class StartScreen extends StatelessWidget {
  const StartScreen({
    super.key,
    required this.providers,
    required this.connected,
    required this.onPick,
    this.tools = const [],
    this.restore,
    this.legal,
  });
  final List<DemoProvider> providers;
  final Set<String> connected;
  final ValueChanged<DemoProvider> onPick;
  final List<Widget> tools;

  /// "Restore from a backup", under the providers (a new copy of the app).
  final Widget? restore;

  /// The terms of use and support, at the foot.
  final Widget? legal;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final width = MediaQuery.sizeOf(context).width;
    return AppPage(
      key: const ValueKey('start-screen'),
      tools: tools,
      children: [
        // `.intro`: h1 (clamp(1.5rem, 6vw, 2.25rem)) and the lead (1.0625rem, muted).
        Gapped(
          gap: 12,
          children: [
            Semantics(
              header: true,
              child: Text(
                kIsWeb ? tr('onb.title') : tr('fl.onbTitle'),
                style: bodyText(
                  look,
                  size: (width * 0.06).clamp(24, 36),
                  weight: FontWeight.w700,
                ).copyWith(height: 1.15),
              ),
            ),
            Lead(tr('onb.lead'), size: 17),
          ],
        ),
        Gapped(
          gap: 12,
          children: [
            SectionTitle(tr('onb.pick')),
            ProviderGrid(providers: providers, connected: connected, onPick: onPick),
          ],
        ),
        Lead(tr('onb.more')),
        ?restore,
        ?legal,
      ],
    );
  }
}

/// `.providers`: one column, two from 36rem, an odd last card across both.
class ProviderGrid extends StatelessWidget {
  const ProviderGrid({
    super.key,
    required this.providers,
    required this.connected,
    required this.onPick,
  });
  final List<DemoProvider> providers;
  final Set<String> connected;
  final ValueChanged<DemoProvider> onPick;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final two = box.maxWidth >= 512;
      final cards = [
        for (final p in providers)
          ProviderCard(provider: p, connected: connected.contains(p.id), onPick: () => onPick(p)),
      ];
      if (!two) return Gapped(gap: 10, children: cards);
      final rows = <Widget>[];
      for (var i = 0; i < cards.length; i += 2) {
        rows.add(
          i + 1 < cards.length
              ? IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Expanded(child: cards[i]),
                      const SizedBox(width: 10),
                      Expanded(child: cards[i + 1]),
                    ],
                  ),
                )
              : cards[i],
        );
      }
      return Gapped(gap: 10, children: rows);
    },
  );
}

/// `.provider`: a card that is a button - the name, the blurb, "Connected" when it is.
class ProviderCard extends StatelessWidget {
  const ProviderCard({
    super.key,
    required this.provider,
    required this.connected,
    required this.onPick,
  });
  final DemoProvider provider;
  final bool connected;
  final VoidCallback onPick;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ControlSemantics(
      button: true,
      label: provider.name,
      onTap: onPick,
      child: ChatPressable(
        key: ValueKey('provider-${provider.id}'),
        onPressed: onPick,
        builder: (context, st) => AnimatedContainer(
          duration: const Duration(milliseconds: 120),
          constraints: const BoxConstraints(minHeight: 72),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          decoration: BoxDecoration(
            color: look.card,
            border: Border.all(
              color: st.hovered || st.focused ? look.accent : look.border,
              width: st.focused ? 2 : 1,
            ),
            borderRadius: BorderRadius.circular(look.radius),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(provider.name, style: bodyText(look, weight: FontWeight.w700)),
              const SizedBox(height: 4),
              Text(provider.blurb, style: bodyText(look, size: 14, color: look.muted)),
              if (connected) ...[const SizedBox(height: 4), AppBadge(tr('set.connected'))],
            ],
          ),
        ),
      ),
    );
  }
}

/// `.page--screen`: a screen above the chat - its sticky head, then its column. Esc closes it as
/// Close does (a dialog above it takes Esc first: it has the focus).
class AppScreen extends StatelessWidget {
  const AppScreen({
    super.key,
    required this.title,
    required this.onBack,
    this.onClose,
    required this.children,
    this.top = const [],
    this.wide = false,
    this.fill,
  });
  final String title;
  final VoidCallback onBack;

  /// Close (back to the chat at once, and Esc); null where there is no chat to go back to yet -
  /// the app shows Close only once a provider is connected.
  final VoidCallback? onClose;

  /// What stays under the head while the column scrolls (Settings' tabs).
  final List<Widget> top;
  final List<Widget> children;
  final bool wide;

  /// A part that takes the rest of the screen's height and scrolls on its own (the MCP
  /// servers' list): the column above it does not scroll then.
  final Widget? fill;

  @override
  Widget build(BuildContext context) => CallbackShortcuts(
    bindings: {const SingleActivator(LogicalKeyboardKey.escape): onClose ?? onBack},
    child: FocusScope(
      autofocus: true,
      // The screen itself takes the focus as it opens: the shortcut above hears a key only from
      // something focused under it.
      child: Focus(
        autofocus: true,
        skipTraversal: true,
        includeSemantics: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ScreenHead(title: title, onBack: onBack, onClose: onClose, maxWidth: wide ? 704 : 544),
            Expanded(
              child: fill == null
                  ? AppMain(wide: wide, children: [...top, ...children])
                  : Center(
                      child: ConstrainedBox(
                        constraints: BoxConstraints(maxWidth: wide ? 704 : 544),
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(16, 28, 16, 0),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Gapped(gap: 20, children: [...top, ...children]),
                              const SizedBox(height: 20),
                              Expanded(child: fill!),
                            ],
                          ),
                        ),
                      ),
                    ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// Settings' tabs, in the app's order. Web search shows only when a connected provider can
/// search.
List<({String id, String label})> get settingsTabs => [
  (id: 'providers', label: tr('set.providers')),
  (id: 'models', label: tr('set.models')),
  (id: 'images', label: tr('img.title')),
  (id: 'search', label: tr('search.title')),
  (id: 'voice', label: tr('voice.title')),
  (id: 'tools', label: tr('set.tools')),
  (id: 'memory', label: tr('mem.title')),
  (id: 'skills', label: tr('sk.title')),
  (id: 'mcp', label: tr('mcp.title')),
  (id: 'app', label: tr('set.tabApp')),
];

/// One provider in Settings → Providers (`.prow`): its name and state, its blurb, its actions.
class ProviderRow extends StatelessWidget {
  const ProviderRow({
    super.key,
    required this.provider,
    required this.connected,
    required this.inUse,
    required this.actions,
    this.note,
  });
  final DemoProvider provider;
  final bool connected;
  final bool inUse;
  final List<Widget> actions;

  /// What this provider waits for (a server whose models have to be chosen).
  final Widget? note;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return AppCard(
      key: ValueKey('prow-${provider.id}'),
      child: Gapped(
        gap: 8,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(provider.name, style: bodyText(look, weight: FontWeight.w700)),
              if (connected) AppBadge(tr('set.connected')),
              if (inUse) AppBadge(tr('set.operator'), accent: true),
            ],
          ),
          Lead(provider.blurb),
          ?note,
          if (actions.isNotEmpty) Wrap(spacing: 8, runSpacing: 8, children: actions),
        ],
      ),
    );
  }
}

/// The page's background under every screen.
class AppBackground extends StatelessWidget {
  const AppBackground({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: DemoLook.read(context).bg,
    child: SafeArea(child: child),
  );
}

/// The language select of the bar and of App and data: automatic (the device's, [detected]) or
/// one of the app's, each in its own name.
class LanguageSelect extends StatelessWidget {
  const LanguageSelect({
    super.key,
    required this.value,
    required this.detected,
    required this.names,
    required this.onChanged,
  });

  /// The language chosen; null: automatic.
  final String? value;
  final String detected;
  final Map<String, String> names;
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) => SelectBox<String>(
    semanticLabel: tr('set.language'),
    value: value ?? '',
    options: [
      SelectOption('', tr('set.languageAuto', {'language': names[detected] ?? detected})),
      for (final tag in agentLabelLocales) SelectOption(tag, names[tag] ?? tag),
    ],
    onChanged: (v) => onChanged(v.isEmpty ? null : v),
  );
}

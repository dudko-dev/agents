// The app's controls (`apps/app/src/app.css`): its switch, cards, buttons, badges, pill tabs,
// the screens' sticky header and the looks' radio cards - each drawn from its CSS rule in the
// app's palette ([DemoLook] built by `appLookOf`). Nothing of Material's own look is shown.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../distribution.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'i18n.dart';

/// The app's icons (`ui/Mark.tsx`), in the package's 24 × 24 path format.
abstract final class AppIcons {
  static const gear = AwrIconData([
    'M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0',
    'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 '
        '1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33'
        'l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 '
        '1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06'
        'A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 '
        '1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 '
        '1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  ]);
  static const back = AwrIconData(['M15 18l-6-6 6-6']);
  static const close = AwrIconData(['M6 6l12 12M18 6L6 18']);
}

/// The project's mark (the site's `mark.svg`), drawn from its path data.
class AppMark extends StatelessWidget {
  const AppMark({super.key, this.size = 24, this.color});
  final double size;
  final Color? color;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: CustomPaint(
      size: Size.square(size),
      painter: _MarkPainter(color ?? DemoLook.read(context).accent),
    ),
  );
}

class _MarkPainter extends CustomPainter {
  _MarkPainter(this.color);
  final Color color;
  static const _strokes = [
    'M28.5 17.5L18.9 12.2Q13 9 13.0 15.4L13.0 26.0',
    'M13.0 38.0L13.0 48.6Q13 55 18.9 51.8L28.5 46.5',
    'M39.5 40.5L49.1 35.2Q55 32 49.1 28.8L39.5 23.5',
  ];
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 64);
    final stroke = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 5.5
      ..strokeJoin = StrokeJoin.round;
    for (final d in _strokes) {
      canvas.drawPath(svgPath(d), stroke);
    }
    canvas.drawCircle(const Offset(27, 32), 5, Paint()..color = color);
  }

  @override
  bool shouldRepaint(_MarkPainter old) => old.color != color;
}

/// The app's name for the bars below it (`distribution.dart`: "AI Agent" in the apps on a device,
/// "Agent Flutter" on the site); none, this build's own.
class AppNameScope extends InheritedWidget {
  const AppNameScope({super.key, required this.name, required super.child});
  final AppName name;

  static AppName of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AppNameScope>()?.name ?? Distribution.current.name;

  @override
  bool updateShouldNotify(AppNameScope old) => old.name != name;
}

/// The brand in a bar: the mark and the app's name ([AppNameScope]), its second word in the
/// accent - "AI Agent" in the apps on a device, "Agent Flutter" on the web.
class AppBrand extends StatelessWidget {
  const AppBrand({super.key, this.size = 24, this.compact = false});
  final double size;

  /// Under 430 px the web's longer name is its first word alone; the apps' stays whole, and
  /// under 360 px the apps' bar shows the mark alone (its buttons keep their room).
  final bool compact;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final name = AppNameScope.of(context);
    final whole = !compact || name.wholeWhenNarrow;
    if (compact && name.wholeWhenNarrow && MediaQuery.sizeOf(context).width < 360) {
      return AppMark(size: size);
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        AppMark(size: size),
        // The gap gives way with the name: a crowded bar (a conversation's) leaves them no room.
        Flexible(
          child: Padding(
            padding: const EdgeInsetsDirectional.only(start: 10),
            child: Semantics(
              header: true,
              child: Text.rich(
                key: const ValueKey('app-name'),
                TextSpan(
                  children: [
                    TextSpan(text: whole ? '${name.lead} ' : name.lead),
                    if (whole)
                      TextSpan(
                        text: name.accent,
                        style: TextStyle(color: look.accentStrong, fontWeight: FontWeight.w600),
                      ),
                  ],
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: look.text(size: 17, weight: FontWeight.w500),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// `.page__bar`: the service bar's pill (62 px, 12 px from the top, 12 / 20 px from the sides).
class AppBar62 extends StatelessWidget {
  const AppBar62({super.key, required this.children, this.paddingStart = 16});
  final List<Widget> children;
  final double paddingStart;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final inset = MediaQuery.sizeOf(context).width >= 641 ? 20.0 : 12.0;
    return Container(
      height: 62,
      margin: EdgeInsets.fromLTRB(inset, 12, inset, 0),
      padding: EdgeInsetsDirectional.only(start: paddingStart, end: 8),
      decoration: BoxDecoration(
        color: look.panel.withValues(alpha: look.chat.brightness == Brightness.dark ? 0.72 : 1),
        border: Border.all(color: look.borderStrong),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(children: children),
    );
  }
}

/// Text of the app's body: 16 px.
TextStyle bodyText(DemoLook look, {double size = 16, FontWeight? weight, Color? color}) =>
    look.text(size: size, weight: weight, color: color);

/// `.switch`: a 52 × 44 target, a 40 × 24 track, an 18 px knob that moves 16 px when on.
class AppSwitch extends StatelessWidget {
  const AppSwitch({
    super.key,
    required this.value,
    required this.onChanged,
    required this.semanticLabel,
  });
  final bool value;
  final ValueChanged<bool>? onChanged;
  final String semanticLabel;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final enabled = onChanged != null;
    final rtl = Directionality.of(context) == TextDirection.rtl;
    // A node of its own, the switch's size: merged into the row around it, a click on the node's
    // centre would land on what else the row holds.
    return ControlSemantics(
      toggled: value,
      label: semanticLabel,
      // The action a screen reader's activation (and the web's semantics click) takes.
      onTap: enabled ? () => onChanged!(!value) : null,
      child: FocusableActionDetector(
        enabled: enabled,
        mouseCursor: enabled ? SystemMouseCursors.click : MouseCursor.defer,
        actions: {
          ActivateIntent: CallbackAction<ActivateIntent>(onInvoke: (_) => onChanged?.call(!value)),
        },
        child: Builder(
          builder: (context) {
            final focused = Focus.of(context).hasFocus;
            return GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: enabled ? () => onChanged!(!value) : null,
              child: SizedBox(
                width: 52,
                height: 44,
                child: Center(
                  child: Opacity(
                    opacity: enabled ? 1 : 0.5,
                    child: Container(
                      width: 40,
                      height: 24,
                      foregroundDecoration: focused
                          ? BoxDecoration(
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(color: look.chat.focus, width: 2),
                            )
                          : null,
                      decoration: BoxDecoration(
                        color: value ? look.soft : look.panel2,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: value ? look.accent : look.borderStrong),
                      ),
                      child: Align(
                        alignment: (value != rtl)
                            ? AlignmentDirectional.centerEnd
                            : AlignmentDirectional.centerStart,
                        child: Container(
                          width: 18,
                          height: 18,
                          margin: const EdgeInsets.all(2),
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: value ? look.accentStrong : look.muted,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

/// `.across__row`: a name and its switch on one line (at least 44 px), what it does under it.
class SwitchRow extends StatelessWidget {
  const SwitchRow({
    super.key,
    required this.label,
    required this.value,
    required this.onChanged,
    this.lead,
    this.state,
    this.stateOn = false,
    this.tooltip,
  });
  final String label;
  final bool value;
  final ValueChanged<bool>? onChanged;

  /// The sentence under it (`.tier__reason`: muted, 14 px).
  final String? lead;

  /// What is in effect, when it differs from the switch ("off: needs a Google key").
  final String? state;
  final bool stateOn;
  final String? tooltip;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final name = Text(label, style: bodyText(look, weight: FontWeight.w600));
    // The whole row is the switch's label (`<label class="switch-row">`): a tap anywhere on it.
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onChanged == null ? null : () => onChanged!(!value),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              children: [
                Expanded(
                  child: tooltip == null
                      ? name
                      : Tooltip(
                          message: tooltip,
                          waitDuration: const Duration(milliseconds: 600),
                          child: name,
                        ),
                ),
                const SizedBox(width: 12),
                AppSwitch(value: value, onChanged: onChanged, semanticLabel: label),
              ],
            ),
          ),
          if (state != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 2),
              child: Text(state!, style: stateStyle(look, state!, on: stateOn)),
            ),
          if (lead != null) Text(lead!, style: bodyText(look, size: 14, color: look.muted)),
        ],
      ),
    );
  }
}

/// `.card`: the surface, a line, 12 px corners, 16 px inside.
class AppCard extends StatelessWidget {
  const AppCard({super.key, required this.child, this.padding = const EdgeInsets.all(16)});
  final Widget child;
  final EdgeInsetsGeometry padding;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: look.card,
        border: Border.all(color: look.border),
        borderRadius: BorderRadius.circular(look.radius),
      ),
      child: child,
    );
  }
}

/// `.btn` (`--primary`, `--danger`, `--ghost`, `--small`; 40 px in Settings).
class AppButton extends StatelessWidget {
  const AppButton({
    super.key,
    required this.label,
    this.semanticLabel,
    required this.onPressed,
    this.primary = false,
    this.danger = false,
    this.ghost = false,
    this.small = false,
    this.muted = false,
  });
  final String label;

  /// What a screen reader hears, where [label] alone does not say enough.
  final String? semanticLabel;
  final VoidCallback? onPressed;
  final bool primary;
  final bool danger;
  final bool ghost;
  final bool small;

  /// The words in the muted colour (the memory's quiet "Tell the assistant…").
  final bool muted;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final enabled = onPressed != null;
    return ControlSemantics(
      button: true,
      label: semanticLabel ?? label,
      onTap: onPressed,
      child: ChatPressable(
        onPressed: onPressed,
        builder: (context, st) => _with(
          st,
          (hovered, focused) => Opacity(
            opacity: enabled ? 1 : 0.6,
            child: Container(
              constraints: BoxConstraints(minHeight: small ? 40 : 44),
              padding: small
                  ? const EdgeInsets.symmetric(horizontal: 12, vertical: 6)
                  : const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              decoration: BoxDecoration(
                color: primary
                    ? (hovered && enabled ? look.accentStrong : look.accent)
                    : ghost
                    ? const Color(0x00000000)
                    : (hovered && enabled ? Color.lerp(look.panel2, look.fg, 0.07) : look.panel2),
                border: Border.all(
                  color: focused
                      ? look.chat.focus
                      : primary
                      ? look.accent
                      : look.borderStrong,
                ),
                borderRadius: BorderRadius.circular(look.radius),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Flexible(
                    child: Text(
                      label,
                      textAlign: TextAlign.center,
                      // `.btn`: 550, the body's 1.55 lines (46.8 px tall, 35.7 small).
                      style: bodyText(
                        look,
                        size: small ? 14 : 16,
                        weight: const FontWeight(550),
                        color: primary
                            ? look.onAccent
                            : danger
                            ? look.danger
                            : muted
                            ? look.muted
                            : look.fg,
                      ).copyWith(height: 1.55),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// `.badge` (`--accent`): 12 px in a pill.
class AppBadge extends StatelessWidget {
  const AppBadge(this.text, {super.key, this.accent = false});
  final String text;
  final bool accent;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: accent ? look.accent : look.borderStrong),
      ),
      child: Text(
        text,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: look.text(size: 12, color: accent ? look.accentStrong : look.muted),
      ),
    );
  }
}

/// `.section-title`: 13 px, 600, upper case, spaced, faint.
class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      header: true,
      child: Text(
        text.toUpperCase(),
        style: look
            .text(size: 13, weight: FontWeight.w600, color: look.faintText)
            .copyWith(letterSpacing: 13 * 0.06),
      ),
    );
  }
}

/// `.lead` / `.tier__reason`: a muted paragraph.
class Lead extends StatelessWidget {
  const Lead(this.text, {super.key, this.size = 14});
  final String text;
  final double size;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Text(
      text,
      // The app's body text: 1.55 lines.
      style: bodyText(look, size: size, color: look.muted).copyWith(height: 1.55),
    );
  }
}

/// `.settings__section`: a section title, then its parts 12 px apart.
class AppSection extends StatelessWidget {
  const AppSection({super.key, required this.title, required this.children});
  final String title;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) =>
      Gapped(gap: 12, children: [SectionTitle(title), ...children]);
}

/// `.tabs`: pill tabs that wrap, 6 px apart; the chosen one in the accent.
class PillTabs extends StatelessWidget {
  const PillTabs({super.key, required this.tabs, required this.selected, required this.onSelect});
  final List<({String id, String label})> tabs;
  final String selected;
  final ValueChanged<String> onSelect;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      container: true,
      explicitChildNodes: true,
      child: Wrap(
        spacing: 6,
        runSpacing: 6,
        children: [
          for (final t in tabs)
            ControlSemantics(
              key: ValueKey('tab-${t.id}'),
              selected: t.id == selected,
              button: true,
              label: t.label,
              onTap: () => onSelect(t.id),
              child: ChatPressable(
                onPressed: () => onSelect(t.id),
                builder: (context, st) {
                  final hovered = st.hovered;
                  final focused = st.focused;
                  final on = t.id == selected;
                  return Container(
                    constraints: const BoxConstraints(minHeight: 40),
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                    decoration: BoxDecoration(
                      color: on ? look.soft : null,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: focused
                            ? look.chat.focus
                            : on
                            ? look.accent
                            : look.borderStrong,
                      ),
                    ),
                    // The words in the middle of the 40 px pill (the web's flex box centres
                    // them): a bare Text would sit at the top, its extra room all below.
                    child: Align(
                      widthFactor: 1,
                      child: Text(
                        t.label,
                        // The body's 1.55 lines: the pill is 41.25 px, as the web's.
                        style: bodyText(
                          look,
                          size: 15,
                          color: on || hovered ? look.fg : look.muted,
                        ).copyWith(height: 1.55),
                      ),
                    ),
                  );
                },
              ),
            ),
        ],
      ),
    );
  }
}

/// `.iconbtn`: a 40 px round target with a 20 px icon.
class AppIconButton extends StatelessWidget {
  const AppIconButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onPressed,
  });
  final AwrIconData icon;
  final String label;
  final VoidCallback? onPressed;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ControlSemantics(
      button: true,
      label: label,
      onTap: onPressed,
      child: Tooltip(
        message: label,
        waitDuration: const Duration(milliseconds: 600),
        child: ChatPressable(
          onPressed: onPressed,
          builder: (context, st) => _with(
            st,
            (hovered, focused) => Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: hovered ? Color.lerp(look.bg, look.fg, 0.07) : null,
                border: focused ? Border.all(color: look.chat.focus, width: 2) : null,
              ),
              alignment: Alignment.center,
              child: AwrIcon(icon, size: 20, color: look.fg),
            ),
          ),
        ),
      ),
    );
  }
}

/// `ui/ScreenHead.tsx`: the sticky header of a screen above the chat - Back, the title, Close
/// (only where there is a chat to close to), a line under it; the row 56 px, at most [maxWidth].
class ScreenHead extends StatelessWidget {
  const ScreenHead({
    super.key,
    required this.title,
    required this.onBack,
    this.onClose,
    this.maxWidth = 544,
  });
  final String title;
  final VoidCallback onBack;
  final VoidCallback? onClose;
  final double maxWidth;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: look.bg,
        border: Border(bottom: BorderSide(color: look.border)),
      ),
      child: Center(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: maxWidth, minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            child: Row(
              children: [
                AppIconButton(
                  key: const ValueKey('screen-back'),
                  icon: AppIcons.back,
                  label: tr('key.back'),
                  onPressed: onBack,
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(
                      title,
                      // A long name of several words takes a second line before it is cut; a
                      // single word is never split over two.
                      maxLines: title.contains(' ') ? 2 : 1,
                      overflow: TextOverflow.ellipsis,
                      style: bodyText(look, size: 20, weight: FontWeight.w600),
                    ),
                  ),
                ),
                if (onClose != null)
                  AppIconButton(
                    key: const ValueKey('screen-close'),
                    icon: AppIcons.close,
                    label: tr('set.back'),
                    onPressed: onClose,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// `.page__main`: the column of a screen - at most 34rem (44rem wide), 28 16 40 around, its
/// parts [gap] apart; the page scrolls, never sideways.
class AppMain extends StatelessWidget {
  const AppMain({
    super.key,
    required this.children,
    this.gap = 20,
    this.wide = false,
    this.controller,
  });
  final List<Widget> children;
  final double gap;
  final bool wide;
  final ScrollController? controller;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    controller: controller,
    child: Center(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: wide ? 704 : 544),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 28, 16, 40),
          child: Gapped(gap: gap, children: children),
        ),
      ),
    ),
  );
}

/// `.note`: a 3 px accent line on the start side over the soft accent.
class AppNote extends StatelessWidget {
  const AppNote(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: look.soft,
        borderRadius: BorderRadius.circular(look.radiusSm),
        border: BorderDirectional(start: BorderSide(color: look.accent, width: 3)),
      ),
      child: Text(text, style: bodyText(look, size: 15).copyWith(height: 1.55)),
    );
  }
}

/// `.look`: a radio card - the look's picture (bar, answer, a line of text, the accent), a
/// radio and its name; chosen, the accent's line around it.
class LookCard extends StatelessWidget {
  const LookCard({
    super.key,
    required this.name,
    required this.selected,
    required this.onSelect,
    required this.chip,
    this.glass = false,
    this.contrast = false,
  });
  final String name;
  final bool selected;
  final VoidCallback onSelect;
  final ({Color bg, Color bar, Color text, Color accent, Color bubble}) chip;
  final bool glass;
  final bool contrast;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ControlSemantics(
      radio: true,
      checked: selected,
      label: name,
      onTap: onSelect,
      child: ChatPressable(
        onPressed: onSelect,
        builder: (context, st) => _with(
          st,
          (hovered, focused) => Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: look.card,
              borderRadius: BorderRadius.circular(look.radius),
              border: Border.all(
                color: focused
                    ? look.chat.focus
                    : selected
                    ? look.accent
                    : look.borderStrong,
                width: selected ? 2 : 1,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _LookChip(chip: chip, glass: glass, contrast: contrast),
                const SizedBox(height: 8),
                Row(
                  children: [
                    AppRadio(on: selected),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(name, style: bodyText(look, weight: FontWeight.w600)),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A radio as the app's `accent-color` draws it: a ring, filled with the accent and a dot when on.
class AppRadio extends StatelessWidget {
  const AppRadio({super.key, required this.on});
  final bool on;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Container(
      width: 18,
      height: 18,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: on ? look.accent : look.bg,
        border: Border.all(color: on ? look.accent : look.muted, width: on ? 1 : 1.5),
      ),
      alignment: Alignment.center,
      child: on
          ? Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(shape: BoxShape.circle, color: look.onAccent),
            )
          : null,
    );
  }
}

/// `.choice__option`: a radio and its words, 44 high.
class RadioOption extends StatelessWidget {
  const RadioOption({
    super.key,
    required this.label,
    required this.selected,
    required this.onSelect,
  });
  final String label;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return ControlSemantics(
      radio: true,
      checked: selected,
      button: true,
      label: label,
      onTap: onSelect,
      child: GestureDetector(
        onTap: onSelect,
        behavior: HitTestBehavior.opaque,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AppRadio(on: selected),
                const SizedBox(width: 10),
                Flexible(child: Text(label, style: look.text())),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _LookChip extends StatelessWidget {
  const _LookChip({required this.chip, required this.glass, required this.contrast});
  final ({Color bg, Color bar, Color text, Color accent, Color bubble}) chip;
  final bool glass;
  final bool contrast;
  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(8),
    child: Container(
      height: 56,
      foregroundDecoration: BoxDecoration(
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0x597f7f7f)),
      ),
      decoration: BoxDecoration(
        color: chip.bg,
        gradient: glass
            ? const RadialGradient(
                center: Alignment(-1, -1),
                radius: 1.4,
                colors: [Color(0x8c2f9fe0), Color(0x00000000)],
              )
            : null,
      ),
      child: Stack(
        children: [
          Positioned(
            left: 6,
            right: 6,
            top: 6,
            height: 10,
            child: Container(
              decoration: BoxDecoration(
                color: chip.bar,
                borderRadius: BorderRadius.circular(999),
                border: contrast
                    ? Border.all(color: chip.text)
                    : glass
                    ? Border.all(color: const Color(0x2effffff))
                    : null,
              ),
            ),
          ),
          Positioned(
            left: 6,
            right: 18,
            top: 22,
            bottom: 8,
            child: Container(
              decoration: BoxDecoration(color: chip.bubble, borderRadius: BorderRadius.circular(6)),
            ),
          ),
          Positioned(
            left: 12,
            right: 36,
            top: 29,
            height: 4,
            child: Container(
              decoration: BoxDecoration(
                color: chip.text.withValues(alpha: 0.85),
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          Positioned(
            right: 6,
            bottom: 8,
            width: 12,
            height: 12,
            child: Container(
              decoration: BoxDecoration(shape: BoxShape.circle, color: chip.accent),
            ),
          ),
        ],
      ),
    ),
  );
}

/// The app's confirm dialog (`.dialog`): a title, a sentence, its buttons on the end.
Future<bool> confirmDialog(
  BuildContext context, {
  required String title,
  required String text,
  required String confirm,
  bool danger = false,
  String? cancel,
  ({String label, VoidCallback onPressed})? first,
  List<Widget> Function(BuildContext dialogContext)? extra,
}) async {
  final cancelLabel = cancel ?? tr('common.cancel');
  final look = DemoLook.read(context);
  final answer = await showGeneralDialog<bool>(
    context: context,
    barrierDismissible: true,
    barrierLabel: cancelLabel,
    barrierColor: const Color(0xb8020409),
    pageBuilder: (dialogContext, _, _) => DemoLookScope(
      look: look,
      child: SafeArea(
        // Taller than the screen (large text, a phone on its side), it scrolls, so that its
        // buttons can be reached.
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Shortcuts(
                shortcuts: const {SingleActivator(LogicalKeyboardKey.escape): DismissIntent()},
                child: Actions(
                  actions: {
                    DismissIntent: CallbackAction<DismissIntent>(
                      onInvoke: (_) => Navigator.of(dialogContext).pop(false),
                    ),
                  },
                  child: Semantics(
                    scopesRoute: true,
                    namesRoute: true,
                    explicitChildNodes: true,
                    label: title,
                    child: Container(
                      key: const ValueKey('confirm-dialog'),
                      padding: const EdgeInsets.all(20),
                      decoration: BoxDecoration(
                        color: look.panel,
                        border: Border.all(color: look.borderStrong),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Gapped(
                        gap: 14,
                        children: [
                          Text(title, style: bodyText(look, size: 18, weight: FontWeight.w600)),
                          Text(text, style: bodyText(look, size: 15, color: look.muted)),
                          // More than a sentence (a licence and its link): under it.
                          ...?extra?.call(dialogContext),
                          Wrap(
                            alignment: WrapAlignment.end,
                            spacing: 10,
                            runSpacing: 10,
                            children: [
                              // A way out before the answer ("Back up first"): the dialog closes,
                              // then it runs.
                              if (first case final f?)
                                AppButton(
                                  key: const ValueKey('confirm-first'),
                                  label: f.label,
                                  small: true,
                                  primary: true,
                                  onPressed: () {
                                    Navigator.of(dialogContext).pop(false);
                                    f.onPressed();
                                  },
                                ),
                              AppButton(
                                label: cancelLabel,
                                small: true,
                                onPressed: () => Navigator.of(dialogContext).pop(false),
                              ),
                              AppButton(
                                key: const ValueKey('confirm-yes'),
                                label: confirm,
                                small: true,
                                primary: !danger,
                                danger: danger,
                                onPressed: () => Navigator.of(dialogContext).pop(true),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  return answer ?? false;
}

Widget _with(ChatPressState st, Widget Function(bool hovered, bool focused) face) =>
    face(st.hovered, st.focused);

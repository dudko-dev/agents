// The chat's small parts, drawn to the web chat's stylesheet (agent-web-ui's styles.css): the
// controls the others share (`.awr-btn`, `.awr-iconbtn`, `.awr-tchip`, `.awr-menu`), the usage
// badge, the context meter, the plan, the status dot. Every string through `AgentLabels`, every
// colour from `AgentChatTheme`. No Material buttons, ink or elevation here: a control is a box
// with the stylesheet's padding, corner and hover fill.

import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../state/json.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'header_row.dart';
import 'icons.dart';

/// The smallest a row of a list or a card's choice is drawn on a touch screen (the stylesheet's
/// 44 px rows of a narrow panel and of a question's options).
const double minTarget = 44;

/// Says how the person points: a finger (the stylesheet's `@media (pointer: coarse)`: 38 px icon
/// buttons, 34 px chips, a 16 px input) or a mouse (30 / 28 px). Without one in scope the
/// platform decides - Android and iOS are touch, the rest are not.
class ChatPointerScope extends InheritedWidget {
  const ChatPointerScope({super.key, required this.coarse, required super.child});
  final bool coarse;

  /// Whether the pointer here is a finger.
  static bool coarseOf(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<ChatPointerScope>();
    if (scope != null) return scope.coarse;
    return switch (defaultTargetPlatform) {
      TargetPlatform.android || TargetPlatform.iOS || TargetPlatform.fuchsia => true,
      _ => false,
    };
  }

  @override
  bool updateShouldNotify(ChatPointerScope oldWidget) => oldWidget.coarse != coarse;
}

/// What a control looks like under the pointer and the keyboard.
typedef ChatPressState = ({bool hovered, bool focused, bool pressed});

/// A control without Material's ink: a tap target that tells its builder when it is hovered,
/// focused by the keyboard or pressed, takes Enter / Space, and is announced as a button.
class ChatPressable extends StatefulWidget {
  const ChatPressable({
    super.key,
    required this.onPressed,
    required this.builder,
    this.tooltip,
    this.semanticLabel,
    this.selected,
    this.toggled,
    this.expanded,
    this.focusNode,
    this.excludeSemantics = false,
    this.autofocus = false,
  });
  final VoidCallback? onPressed;
  final Widget Function(BuildContext context, ChatPressState state) builder;
  final String? tooltip;
  final String? semanticLabel;
  final bool? selected;
  final bool? toggled;
  final bool? expanded;
  final FocusNode? focusNode;
  final bool excludeSemantics;
  final bool autofocus;

  @override
  State<ChatPressable> createState() => _ChatPressableState();
}

class _ChatPressableState extends State<ChatPressable> {
  var _hovered = false;
  var _focused = false;
  var _pressed = false;
  var _hasFocus = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null;
    Widget child = widget.builder(context, (
      hovered: enabled && _hovered,
      focused: enabled && _focused,
      pressed: enabled && _pressed,
    ));
    child = FocusableActionDetector(
      enabled: enabled,
      focusNode: widget.focusNode,
      autofocus: widget.autofocus,
      includeFocusSemantics: false,
      mouseCursor: enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
      onShowHoverHighlight: (v) => setState(() => _hovered = v),
      onShowFocusHighlight: (v) => setState(() => _focused = v),
      onFocusChange: (v) => setState(() => _hasFocus = v),
      actions: {
        ActivateIntent: CallbackAction<ActivateIntent>(onInvoke: (_) => widget.onPressed?.call()),
        ButtonActivateIntent: CallbackAction<ButtonActivateIntent>(
          onInvoke: (_) => widget.onPressed?.call(),
        ),
      },
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        excludeFromSemantics: true,
        onTap: enabled ? widget.onPressed : null,
        onTapDown: enabled ? (_) => setState(() => _pressed = true) : null,
        onTapUp: enabled ? (_) => setState(() => _pressed = false) : null,
        onTapCancel: enabled ? () => setState(() => _pressed = false) : null,
        child: child,
      ),
    );
    final tip = widget.tooltip;
    if (tip != null && tip.isNotEmpty) {
      child = Tooltip(message: tip, child: child);
    }
    // One node for the whole control, the outermost: its name, its tooltip, its state.
    return Semantics(
      button: true,
      enabled: enabled,
      focusable: enabled,
      focused: enabled && _hasFocus,
      label: widget.semanticLabel,
      tooltip: tip == null || tip.isEmpty || tip == widget.semanticLabel ? null : tip,
      selected: widget.selected,
      toggled: widget.toggled,
      expanded: widget.expanded,
      excludeSemantics: widget.excludeSemantics,
      onTap: enabled ? widget.onPressed : null,
      child: child,
    );
  }
}

/// The stylesheet's focus ring (`outline: 2px solid var(--awr-focus)`), drawn over [child].
/// Never null: a decoration that comes and goes would rebuild the control's subtree (and a text
/// field in it would lose the keyboard) each time the focus moves.
BoxDecoration chatFocusRing(AgentChatTheme t, bool focused, double radius) => focused
    ? BoxDecoration(
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: t.focus, width: 2),
      )
    : const BoxDecoration();

/// The colour of a side panel's row under the pointer: half the fill of the one in view.
Color chatRowHover(AgentChatTheme t) => t.bg.withValues(alpha: t.bg.a * 0.5);

/// A row of a side panel (a saved chat, a file), drawn as the web draws it: half the chat's
/// background under the pointer; all of it for the one in view, with a bar of the accent at its
/// start - so that never two rows look chosen.
class ChatRowFill extends StatelessWidget {
  const ChatRowFill({super.key, required this.active, required this.hovered, required this.child});
  final bool active;
  final bool hovered;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: active ? t.bg : (hovered ? chatRowHover(t) : null),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Stack(
        fit: StackFit.passthrough,
        children: [
          child,
          if (active)
            PositionedDirectional(
              key: const ValueKey('row-active-bar'),
              start: 0,
              top: 8,
              bottom: 8,
              width: 3,
              child: DecoratedBox(
                decoration: BoxDecoration(color: t.accent, borderRadius: BorderRadius.circular(2)),
              ),
            ),
        ],
      ),
    );
  }
}

/// A card of the chat (an approval, a question, a notice).
class ChatCard extends StatelessWidget {
  const ChatCard({super.key, required this.child, this.accent, this.padding, this.color});
  final Widget child;
  final Color? accent;
  final EdgeInsetsGeometry? padding;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      padding: padding ?? EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(10)),
      decoration: BoxDecoration(
        color: color ?? t.cardBg,
        borderRadius: BorderRadius.circular(t.radiusCard),
        border: Border.all(color: accent ?? t.cardBorder),
        boxShadow: t.shadow,
      ),
      child: child,
    );
  }
}

/// An icon for a control: the web's ([AwrIconData]) or a glyph of an icon font ([IconData]).
Widget chatIcon(Object icon, {required double size, Color? color}) => switch (icon) {
  AwrIconData i => AwrIcon(i, size: size, color: color),
  IconData i => Icon(i, size: size, color: color),
  Widget w => w,
  _ => SizedBox(width: size, height: size),
};

/// A button of the chat (`.awr-btn`): 13 px words in a bordered box with the control's corner;
/// [filled] is the action (`--primary`), [danger] the refusal (`--danger`), [ghost] a quiet one.
class ChatButton extends StatelessWidget {
  const ChatButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.filled = false,
    this.danger = false,
    this.ghost = false,
    this.icon,
    this.tooltip,
    this.selected,
    this.minHeight,
    this.padding,
    this.fontSize = 13,
    this.autofocus = false,
    this.maxLines,
  });
  final String label;
  final VoidCallback? onPressed;
  final bool autofocus;

  /// The lines the words may take; null is one, cut with an ellipsis.
  final int? maxLines;
  final bool filled;
  final bool danger;
  final bool ghost;

  /// An [AwrIconData] or an [IconData] before the words.
  final Object? icon;
  final String? tooltip;

  /// A toggle's state (announced as such).
  final bool? selected;

  /// A taller box (a card's 40 px actions).
  final double? minHeight;
  final EdgeInsetsGeometry? padding;
  final double fontSize;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final on = filled || selected == true;
    final bg = on
        ? (danger ? AgentChatTheme.readableFill(t.danger, t.dangerFg) : t.accentFill)
        : null;
    final fg = on
        ? (danger ? t.dangerFg : t.accentFg)
        : danger
        ? t.danger
        : ghost
        ? t.muted
        : t.fg;
    final border = on
        ? bg!
        : danger
        ? t.danger.withValues(alpha: t.danger.a * 0.5)
        : t.border;
    return ChatPressable(
      onPressed: onPressed,
      tooltip: tooltip,
      toggled: selected,
      autofocus: autofocus,
      builder: (context, state) => Opacity(
        opacity: onPressed == null ? 0.5 : 1,
        child: Container(
          constraints: BoxConstraints(minHeight: minHeight ?? 0),
          foregroundDecoration: chatFocusRing(t, state.focused, t.radiusControl),
          decoration: BoxDecoration(
            color: bg ?? (ghost ? (state.hovered ? t.subtle : null) : t.bg),
            borderRadius: BorderRadius.circular(t.radiusControl),
            border: Border.all(color: border),
          ),
          padding: padding ?? const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[chatIcon(icon!, size: 14, color: fg), const SizedBox(width: 4)],
              Flexible(
                child: Text(
                  label,
                  maxLines: maxLines,
                  textAlign: maxLines == null ? null : TextAlign.center,
                  overflow: TextOverflow.ellipsis,
                  style: t.text(size: fontSize, color: fg),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// An icon button (`.awr-iconbtn`): a 30 px box (38 px under a finger) with the control's corner,
/// the icon in the icon colour; hovered or [on], the subtle fill and the text colour. Its
/// tooltip is its accessible name.
class ChatIconButton extends StatelessWidget {
  const ChatIconButton({
    super.key,
    required this.icon,
    required this.tooltip,
    required this.onPressed,
    this.color,
    this.on = false,
    this.size,
    this.iconSize = 16,
    this.radius,
    this.expanded,
    this.toggled,
  });

  /// An [AwrIconData] (the web's own shape) or an [IconData].
  final Object icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final Color? color;

  /// Drawn as switched on (`.is-on`).
  final bool on;

  /// The box (default: 30 px, 38 px under a finger).
  final double? size;
  final double iconSize;

  /// The fill's and the focus ring's corner (default: the control's).
  final double? radius;
  final bool? expanded;
  final bool? toggled;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final box = size ?? (ChatPointerScope.coarseOf(context) ? 38.0 : 30.0);
    final corner = radius ?? t.radiusControl;
    return ChatPressable(
      onPressed: onPressed,
      tooltip: tooltip,
      semanticLabel: tooltip,
      excludeSemantics: true,
      expanded: expanded,
      toggled: toggled,
      builder: (context, state) {
        final lit = on || state.hovered;
        return Opacity(
          opacity: onPressed == null ? 0.45 : 1,
          child: Container(
            width: box,
            height: box,
            alignment: Alignment.center,
            foregroundDecoration: chatFocusRing(t, state.focused, corner),
            decoration: BoxDecoration(
              color: lit ? t.subtle : null,
              borderRadius: BorderRadius.circular(corner),
            ),
            child: chatIcon(icon, size: iconSize, color: color ?? (lit ? t.fg : t.icon)),
          ),
        );
      },
    );
  }
}

/// Words that are a button (`.awr-linkbtn`): the link's colour, underlined, the size of the text
/// around them.
class ChatLinkButton extends StatelessWidget {
  const ChatLinkButton({super.key, required this.label, required this.onPressed, this.fontSize});
  final String label;
  final VoidCallback? onPressed;
  final double? fontSize;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final size = fontSize ?? DefaultTextStyle.of(context).style.fontSize ?? 12;
    return ChatPressable(
      onPressed: onPressed,
      builder: (context, state) => Container(
        // A line of words is a small target: a finger gets 24 px of it at least.
        constraints: const BoxConstraints(minHeight: 24),
        alignment: AlignmentDirectional.centerStart,
        foregroundDecoration: chatFocusRing(t, state.focused, 2),
        child: Text(
          label,
          style: t
              .text(size: size, color: t.link)
              .copyWith(decoration: TextDecoration.underline, decorationColor: t.link),
        ),
      ),
    );
  }
}

/// A dashed 1 px border around a rounded box (CSS `border-style: dashed`), painted over it.
class ChatDashedBorder extends CustomPainter {
  const ChatDashedBorder({required this.color, required this.radius, this.width = 1});
  final Color color;
  final double radius;

  /// The line's width (`.awr-dropnote`: 2 px).
  final double width;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = (Offset.zero & size).deflate(width / 2);
    final path = Path()..addRRect(RRect.fromRectAndRadius(rect, Radius.circular(radius)));
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = width;
    for (final metric in path.computeMetrics()) {
      var at = 0.0;
      while (at < metric.length) {
        canvas.drawPath(metric.extractPath(at, math.min(at + 3, metric.length)), paint);
        at += 6;
      }
    }
  }

  @override
  bool shouldRepaint(ChatDashedBorder old) =>
      old.color != color || old.radius != radius || old.width != width;
}

/// A tool's name in its code box (`.awr-tool__name`).
class ChatToolName extends StatelessWidget {
  const ChatToolName(this.name, {super.key, this.failed = false, this.inline = false});
  final String name;
  final bool failed;

  /// Inside a line of text (the web's inline `<code>`): the box is the font's own height (17 px),
  /// so the line it sits in keeps its height.
  final bool inline;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 5),
      decoration: BoxDecoration(
        color: t.bg,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: failed ? t.danger : t.border),
      ),
      child: Text(
        name,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: t
            .text(size: 13, mono: true, color: failed ? t.danger : t.fg)
            .copyWith(height: inline ? 15 / 13 : null),
      ),
    );
  }
}

/// A one-line field of a card (`.awr-question__input`): 40 px high, a 1 px border and an 8 px
/// corner on the background; focused, the accent border and the focus ring. [minHeight] and
/// [fontSize] draw a settings form's `.input` (44 px, 16 px words); the padding is the field's own,
/// so the whole box is its tap target.
class ChatTextField extends StatefulWidget {
  const ChatTextField({
    super.key,
    required this.controller,
    this.autofocus = false,
    this.semanticLabel,
    this.hintText,
    this.onChanged,
    this.onSubmitted,
    this.obscureText = false,
    this.focusNode,
    this.minHeight = 40,
    this.fontSize = 14,
  });
  final double minHeight;
  final double fontSize;
  final TextEditingController controller;
  final bool autofocus;
  final String? semanticLabel;
  final String? hintText;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  final bool obscureText;
  final FocusNode? focusNode;

  @override
  State<ChatTextField> createState() => _ChatTextFieldState();
}

class _ChatTextFieldState extends State<ChatTextField> {
  FocusNode? _own;
  FocusNode get _focus => widget.focusNode ?? (_own ??= FocusNode());

  @override
  void initState() {
    super.initState();
    _focus.addListener(_changed);
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _focus.removeListener(_changed);
    _own?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final on = _focus.hasFocus;
    return Container(
      constraints: BoxConstraints(minHeight: widget.minHeight),
      alignment: AlignmentDirectional.centerStart,
      foregroundDecoration: chatFocusRing(t, on, 8),
      decoration: BoxDecoration(
        color: t.bg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: on ? t.accent : t.border),
      ),
      child: Semantics(
        label: widget.semanticLabel,
        child: TextField(
          controller: widget.controller,
          focusNode: _focus,
          autofocus: widget.autofocus,
          obscureText: widget.obscureText,
          style: t.text(size: widget.fontSize),
          cursorColor: t.accent,
          onChanged: widget.onChanged,
          onSubmitted: widget.onSubmitted,
          decoration: InputDecoration(
            isDense: true,
            border: InputBorder.none,
            enabledBorder: InputBorder.none,
            focusedBorder: InputBorder.none,
            filled: false,
            contentPadding: EdgeInsets.symmetric(
              horizontal: 10,
              vertical: math.max(8, (widget.minHeight - 2 - widget.fontSize * 1.5) / 2),
            ),
            hintText: widget.hintText,
            hintStyle: t.text(size: widget.fontSize, color: t.muted),
          ),
        ),
      ),
    );
  }
}

/// A chip of the composer's toolbar (`.awr-tchip`): 28 px high (34 px under a finger), 12 px
/// muted words; with [onPressed] a button that lights up when hovered or [open].
class ToolbarChip extends StatelessWidget {
  const ToolbarChip({
    super.key,
    required this.children,
    this.onPressed,
    this.open,
    this.tooltip,
    this.semanticLabel,
    this.compact = false,
    this.color,
  });
  final List<Widget> children;
  final VoidCallback? onPressed;

  /// Its menu is open (announced; drawn lit).
  final bool? open;
  final String? tooltip;
  final String? semanticLabel;

  /// A narrow bar's tighter padding.
  final bool compact;

  /// The chip's own colour (the consent mode's).
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final coarse = ChatPointerScope.coarseOf(context);
    final height = coarse ? 34.0 : 28.0;
    Widget face(ChatPressState state) {
      final lit = onPressed != null && (state.hovered || open == true);
      final fg = color ?? (lit ? t.fg : t.muted);
      return Container(
        height: height,
        // The web's padding plus its 1 px transparent border.
        padding: EdgeInsets.symmetric(horizontal: compact ? 7 : 9),
        foregroundDecoration: chatFocusRing(t, state.focused, 8),
        decoration: BoxDecoration(
          color: lit ? t.subtle : null,
          borderRadius: BorderRadius.circular(8),
        ),
        child: IconTheme.merge(
          data: IconThemeData(color: fg),
          child: DefaultTextStyle.merge(
            // `font-variant-numeric: tabular-nums`: a running clock does not shift the bar.
            style: t
                .text(size: 12, color: fg)
                .copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (var i = 0; i < children.length; i++) ...[
                  if (i > 0 && children[i] is! ChipWords) const SizedBox(width: 4),
                  children[i],
                ],
              ],
            ),
          ),
        ),
      );
    }

    if (onPressed == null) {
      final plain = Semantics(
        label: semanticLabel,
        excludeSemantics: semanticLabel != null,
        child: face((hovered: false, focused: false, pressed: false)),
      );
      return tooltip == null ? plain : Tooltip(message: tooltip!, child: plain);
    }
    return ChatPressable(
      onPressed: onPressed,
      tooltip: tooltip,
      semanticLabel: semanticLabel,
      excludeSemantics: semanticLabel != null,
      expanded: open,
      // Under a finger the chip takes a press on [minTarget] each way.
      builder: (context, state) => coarse
          ? ConstrainedBox(
              constraints: const BoxConstraints(minWidth: minTarget, minHeight: minTarget),
              child: Center(widthFactor: 1, heightFactor: 1, child: face(state)),
            )
          : face(state),
    );
  }
}

/// A chip's words after its icon: all of them, or none where the chip has no room for them.
class ChipWords extends StatelessWidget {
  const ChipWords(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Flexible(
    child: _Whole(
      gap: 4,
      rtl: Directionality.of(context) == TextDirection.rtl,
      child: Text(text, softWrap: false, overflow: TextOverflow.visible),
    ),
  );
}

/// [gap] and the child at its own width, or nothing where that does not fit.
class _Whole extends SingleChildRenderObjectWidget {
  const _Whole({required this.gap, required this.rtl, required super.child});
  final double gap;
  final bool rtl;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderWhole(gap, rtl);

  @override
  void updateRenderObject(BuildContext context, _RenderWhole renderObject) => renderObject
    ..gap = gap
    ..rtl = rtl;
}

class _RenderWhole extends RenderShiftedBox {
  _RenderWhole(this._gap, this._rtl) : super(null);
  double _gap;
  set gap(double v) {
    if (v == _gap) return;
    _gap = v;
    markNeedsLayout();
  }

  bool _rtl;
  set rtl(bool v) {
    if (v == _rtl) return;
    _rtl = v;
    markNeedsLayout();
  }

  @override
  void performLayout() {
    final c = child!;
    c.layout(BoxConstraints(maxHeight: constraints.maxHeight), parentUsesSize: true);
    final width = c.size.width + _gap;
    if (width > constraints.maxWidth + 0.5) {
      size = constraints.constrain(Size.zero);
      return;
    }
    (c.parentData! as BoxParentData).offset = Offset(_rtl ? 0 : _gap, 0);
    size = constraints.constrain(Size(width, c.size.height));
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    if (size.width > 0) super.paint(context, offset);
  }

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      size.width > 0 && super.hitTestChildren(result, position: position);
}

/// Which edge of its anchor a menu keeps (`useMenuPlacement`'s `align`).
enum ChatMenuAlign { left, right, stretch }

/// Closes the menu it is given to.
typedef ChatMenuClose = void Function();

/// A menu next to its anchor (`.awr-menu`), placed as the web places it: above the anchor when
/// there is room (the composer sits at the bottom of a panel), below otherwise, never off the
/// screen; 4 px inside, a 1 px border, a 10 px corner, the menu's own shadow. It closes on a tap
/// outside and on Escape.
class ChatMenuAnchor extends StatefulWidget {
  const ChatMenuAnchor({
    super.key,
    required this.builder,
    required this.menu,
    this.align = ChatMenuAlign.left,
    this.menuKey,
    this.minWidth = 220,
    this.maxWidth,
    this.maxHeight = 280,
    this.takeFocus = true,
    this.controller,
    this.semanticLabel,
    this.onDismiss,
  });

  /// The menu was closed from outside its rows: a press elsewhere, Escape.
  final VoidCallback? onDismiss;

  /// The anchor: it gets whether the menu is open and a function that opens or closes it.
  final Widget Function(BuildContext context, bool open, VoidCallback toggle) builder;

  /// The menu's rows.
  final List<Widget> Function(BuildContext context, ChatMenuClose close) menu;
  final ChatMenuAlign align;
  final Key? menuKey;
  final double minWidth;
  final double? maxWidth;
  final double maxHeight;

  /// Move the keyboard's focus into the menu when it opens (not for the command list: the
  /// message box keeps it).
  final bool takeFocus;
  final OverlayPortalController? controller;
  final String? semanticLabel;

  @override
  State<ChatMenuAnchor> createState() => _ChatMenuAnchorState();
}

class _ChatMenuAnchorState extends State<ChatMenuAnchor> {
  OverlayPortalController? _own;
  OverlayPortalController get _c => widget.controller ?? (_own ??= OverlayPortalController());
  final _scope = FocusScopeNode(debugLabel: 'chat menu');

  void _close() {
    if (_c.isShowing) {
      _c.hide();
      if (mounted) setState(() {});
    }
  }

  void _dismiss() {
    _close();
    widget.onDismiss?.call();
  }

  // A press outside closes the menu and still reaches what is under it (as a click does on the
  // web): when that is the anchor itself, its own tap must not open the menu again.
  DateTime? _closedOutside;

  void _toggle() {
    final at = _closedOutside;
    _closedOutside = null;
    if (at != null && DateTime.now().difference(at) < const Duration(milliseconds: 400)) return;
    _c.isShowing ? _c.hide() : _c.show();
    setState(() {});
  }

  @override
  void dispose() {
    _scope.dispose();
    super.dispose();
  }

  // A menu sized by its rows: not one as wide as its anchor (`stretch`) or of a set width.
  bool get _shrinks => widget.align != ChatMenuAlign.stretch && widget.maxWidth != widget.minWidth;

  // Where the anchor is in the overlay. Read while building or after a frame, never while the
  // overlay is laid out: a render object may read only its own children's sizes then.
  Rect? _rect;

  Rect? _measure() {
    final box = context.findRenderObject();
    final overlay = Overlay.maybeOf(context)?.context.findRenderObject();
    if (box is! RenderBox || !box.attached || !box.hasSize) return null;
    if (overlay is! RenderBox || !overlay.hasSize) return null;
    return box.localToGlobal(Offset.zero, ancestor: overlay) & box.size;
  }

  // The anchor may move in the frame that is being drawn (the message box grows): look again
  // after it, and draw the menu again when it did.
  void _follow() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_c.isShowing) return;
      final now = _measure();
      if (now != null && now != _rect) setState(() => _rect = now);
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return OverlayPortal(
      controller: _c,
      overlayChildBuilder: (overlayContext) {
        final rect = _rect = _measure() ?? _rect;
        _follow();
        // The notch, the bars and the keyboard, as the window has them: a `SafeArea` around the
        // anchor has taken them out of its own `MediaQuery`.
        final view = View.of(context);
        final ratio = view.devicePixelRatio;
        final bars = EdgeInsets.fromViewPadding(view.viewPadding, ratio);
        final keyboard = EdgeInsets.fromViewPadding(view.viewInsets, ratio);
        final rows = SingleChildScrollView(
          primary: false,
          padding: const EdgeInsets.all(4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: widget.menu(overlayContext, _close),
          ),
        );
        Widget menu = Container(
          key: widget.menuKey,
          constraints: BoxConstraints(minWidth: widget.minWidth),
          decoration: BoxDecoration(
            color: t.bg,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: t.border),
            boxShadow: const [
              BoxShadow(color: Color(0x29000000), offset: Offset(0, 10), blurRadius: 30),
            ],
          ),
          clipBehavior: Clip.antiAlias,
          child: _shrinks
              // `.awr-menu` is `position: fixed`: the browser makes it as wide as its widest row
              // (its max-content), within the room the placement leaves - never the window's
              // width.
              ? IntrinsicWidth(child: rows)
              : rows,
        );
        menu = Semantics(
          container: true,
          explicitChildNodes: true,
          label: widget.semanticLabel,
          child: menu,
        );
        if (widget.takeFocus) {
          menu = CallbackShortcuts(
            bindings: {const SingleActivator(LogicalKeyboardKey.escape): _dismiss},
            child: FocusScope(node: _scope, autofocus: true, child: menu),
          );
        }
        return Stack(
          children: [
            Positioned.fill(
              child: Listener(
                behavior: HitTestBehavior.translucent,
                onPointerDown: (event) {
                  // The command list belongs to the whole message box (its anchor): a press
                  // inside the box - the field, a chip - is not a press outside, as on the web.
                  if (!widget.takeFocus && (rect?.contains(event.localPosition) ?? false)) return;
                  _closedOutside = DateTime.now();
                  _dismiss();
                },
              ),
            ),
            CustomSingleChildLayout(
              delegate: _MenuLayout(
                anchor: rect,
                align: widget.align,
                maxWidth: widget.maxWidth,
                maxHeight: widget.maxHeight,
                shrinks: _shrinks,
                safe: bars.copyWith(bottom: math.max(bars.bottom, keyboard.bottom)),
              ),
              child: menu,
            ),
          ],
        );
      },
      child: widget.builder(context, _c.isShowing, _toggle),
    );
  }
}

class _MenuLayout extends SingleChildLayoutDelegate {
  _MenuLayout({
    required this.anchor,
    required this.align,
    this.maxWidth,
    required this.maxHeight,
    this.shrinks = false,
    this.safe = EdgeInsets.zero,
  });
  final Rect? anchor;

  /// What of the window a menu keeps clear of.
  final EdgeInsets safe;
  final ChatMenuAlign align;
  final double? maxWidth;
  final double maxHeight;

  /// Sized by its rows: as on the web, it gets the room from its anchored edge to the window's
  /// (less the 8 px gutter) and is never moved off its anchor to be wider.
  final bool shrinks;

  double _left(Size size, Rect r) => math.max(8, math.min(r.left, size.width - 248));

  // `useMenuPlacement`: above when there are 240 px there or more room than below.
  ({bool up, double room}) _side(Size size, Rect r) {
    final above = r.top - 8;
    final below = size.height - r.bottom - 8;
    final up = above >= 240 || above >= below;
    return (up: up, room: math.max(120, (up ? above : below) - 6));
  }

  @override
  BoxConstraints getConstraintsForChild(BoxConstraints constraints) {
    final size = safe.deflateSize(constraints.biggest);
    final r = anchor?.shift(-safe.topLeft) ?? Offset.zero & size;
    final side = _side(size, r);
    var widest = math.max(0.0, math.min(maxWidth ?? double.infinity, size.width - 16));
    if (shrinks) {
      // `left` set and `right: auto` (or the reverse): the shrink-to-fit width is at most what
      // is left on that side of the window.
      final room = switch (align) {
        ChatMenuAlign.right => math.min(size.width - 8, r.right) - 8,
        _ => size.width - 8 - _left(size, r),
      };
      widest = math.max(0.0, math.min(widest, room));
    }
    final width = align == ChatMenuAlign.stretch ? math.min(r.width, size.width - 16) : null;
    return BoxConstraints(
      minWidth: width ?? 0,
      maxWidth: width ?? widest,
      maxHeight: math.min(maxHeight, side.room),
    );
  }

  @override
  Offset getPositionForChild(Size window, Size childSize) {
    final size = safe.deflateSize(window);
    final r = anchor?.shift(-safe.topLeft) ?? Offset.zero & size;
    final side = _side(size, r);
    final double left = switch (align) {
      ChatMenuAlign.stretch => math.max(8, r.left),
      ChatMenuAlign.right => math.min(size.width - 8, r.right) - childSize.width,
      ChatMenuAlign.left => _left(size, r),
    };
    final x = math.max(8.0, math.min(left, size.width - 8 - childSize.width));
    final y = side.up ? r.top - 6 - childSize.height : r.bottom + 6;
    return Offset(x, math.max(8, y)) + safe.topLeft;
  }

  @override
  bool shouldRelayout(_MenuLayout oldDelegate) =>
      anchor != oldDelegate.anchor ||
      safe != oldDelegate.safe ||
      align != oldDelegate.align ||
      maxWidth != oldDelegate.maxWidth ||
      maxHeight != oldDelegate.maxHeight ||
      shrinks != oldDelegate.shrinks;
}

/// A menu's heading (`.awr-menu__head`): 11 px capitals in the muted colour.
class ChatMenuHead extends StatelessWidget {
  const ChatMenuHead(this.text, {super.key, this.divided = false});
  final String text;

  /// A rule above it (a second section of the menu).
  final bool divided;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final head = Padding(
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 2),
      child: Semantics(
        header: true,
        child: Text(
          text.toUpperCase(),
          style: t.text(size: 11, color: t.muted).copyWith(letterSpacing: 0.44),
        ),
      ),
    );
    if (!divided) return head;
    return Container(
      margin: const EdgeInsets.only(top: 4),
      padding: const EdgeInsets.only(top: 4),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: t.border)),
      ),
      child: head,
    );
  }
}

/// A row of a menu (`.awr-menu__item`): 13 px, a 6 px corner, the subtle fill when hovered or
/// [active]; an optional [leading] icon, a muted [description] after the words (under them when
/// the row is narrow) and a [group] note at its end.
class ChatMenuItem extends StatelessWidget {
  const ChatMenuItem({
    super.key,
    required this.label,
    required this.onPressed,
    this.leading,
    this.description,
    this.group,
    this.active = false,
    this.mono = false,
    this.checked,
  });
  final String label;
  final VoidCallback? onPressed;
  final Widget? leading;
  final String? description;
  final String? group;
  final bool active;

  /// The words in the code font (a command's name).
  final bool mono;

  /// A choice of several (announced as selected or not).
  final bool? checked;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final coarse = ChatPointerScope.coarseOf(context);
    final words = Text(label, style: t.text(size: 13, mono: mono));
    final desc = description == null
        ? null
        : Text(description!, style: t.text(size: 12, color: t.muted));
    return ChatPressable(
      onPressed: onPressed,
      selected: checked,
      builder: (context, state) => Container(
        padding: coarse
            ? const EdgeInsets.all(10)
            : const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        foregroundDecoration: chatFocusRing(t, state.focused, 6),
        decoration: BoxDecoration(
          color: active || state.hovered ? t.subtle : null,
          borderRadius: BorderRadius.circular(6),
        ),
        child: IconTheme.merge(
          data: IconThemeData(color: t.fg),
          // No LayoutBuilder: a menu is as wide as its widest row (`.awr-menu` is shrunk to its
          // content), which asks each row its intrinsic width.
          child: Builder(
            builder: (context) {
              final head = Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (leading != null) ...[leading!, const SizedBox(width: 8)],
                  Flexible(child: words),
                ],
              );
              final tail = group == null
                  ? null
                  : Text(group!, style: t.text(size: 11, color: t.muted));
              if (desc == null && tail == null) return head;
              return _MenuRow(described: desc != null, children: [head, ?desc, ?tail]);
            },
          ),
        ),
      ),
    );
  }
}

/// A menu row with a description or a group note (`.awr-menu__item`: `flex-wrap: wrap`, the
/// description `flex: 1 1 140px`, the note `margin-left: auto`): [the words, the description?, the
/// note?]. With a description: all on one line while 140 px are left for it beside the words, else
/// the words and the note on a line and the description under them. With a note alone: the note at
/// the line's end, or on a line of its own (still at the end) when the two do not fit. A render
/// object rather than a LayoutBuilder so that it has an intrinsic width - all on one line, as the
/// browser's max-content - which the menu is shrunk to.
class _MenuRow extends MultiChildRenderObjectWidget {
  const _MenuRow({required this.described, required super.children});
  final bool described;

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderMenuRow(Directionality.of(context), described: described);

  @override
  void updateRenderObject(BuildContext context, _RenderMenuRow renderObject) => renderObject
    ..textDirection = Directionality.of(context)
    ..described = described;
}

class _MenuRowData extends ContainerBoxParentData<RenderBox> {}

class _RenderMenuRow extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _MenuRowData>,
        RenderBoxContainerDefaultsMixin<RenderBox, _MenuRowData> {
  _RenderMenuRow(this._textDirection, {required bool described}) : _described = described;

  static const _gap = 8.0;
  static const _descMin = 140.0;

  TextDirection _textDirection;
  set textDirection(TextDirection value) {
    if (value == _textDirection) return;
    _textDirection = value;
    markNeedsLayout();
  }

  bool _described;
  set described(bool value) {
    if (value == _described) return;
    _described = value;
    markNeedsLayout();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _MenuRowData) child.parentData = _MenuRowData();
  }

  List<RenderBox> get _parts => getChildrenAsList();

  // The words, the description, the note (each but the words when there is one).
  ({RenderBox head, RenderBox? desc, RenderBox? tail}) get _kids {
    final parts = _parts;
    final rest = parts.skip(1).toList();
    return (
      head: parts[0],
      desc: _described ? rest.first : null,
      tail: rest.length > (_described ? 1 : 0) ? rest.last : null,
    );
  }

  @override
  double computeMaxIntrinsicWidth(double height) {
    final k = _kids;
    return [
      k.head,
      ?k.desc,
      ?k.tail,
    ].map((c) => c.getMaxIntrinsicWidth(double.infinity)).reduce((a, b) => a + _gap + b);
  }

  @override
  double computeMinIntrinsicWidth(double height) {
    final k = _kids;
    return [
      k.head,
      ?k.desc,
      ?k.tail,
    ].map((c) => c.getMinIntrinsicWidth(double.infinity)).reduce(math.max);
  }

  @override
  double computeMinIntrinsicHeight(double width) => _arrange(
    BoxConstraints(maxWidth: width),
    (child, c) => Size(
      math.min(child.getMaxIntrinsicWidth(double.infinity), c.maxWidth),
      child.getMaxIntrinsicHeight(c.maxWidth),
    ),
  ).height;

  @override
  double computeMaxIntrinsicHeight(double width) => computeMinIntrinsicHeight(width);

  @override
  Size computeDryLayout(BoxConstraints constraints) =>
      _arrange(constraints, (child, c) => child.getDryLayout(c));

  @override
  void performLayout() {
    size = _arrange(constraints, (child, c) {
      child.layout(c, parentUsesSize: true);
      return child.size;
    }, place: true);
  }

  Size _arrange(
    BoxConstraints constraints,
    Size Function(RenderBox child, BoxConstraints c) measure, {
    bool place = false,
  }) {
    final k = _kids;
    final tail = k.tail;
    final width = constraints.maxWidth.isFinite
        ? constraints.maxWidth
        : computeMaxIntrinsicWidth(double.infinity);
    final headWidth = k.head.getMaxIntrinsicWidth(double.infinity);
    final rtl = _textDirection == TextDirection.rtl;
    void at(RenderBox child, double x, double y, double w) {
      if (place) (child.parentData! as _MenuRowData).offset = Offset(rtl ? width - x - w : x, y);
    }

    final tailSize = tail == null ? Size.zero : measure(tail, BoxConstraints(maxWidth: width));
    final tailRoom = tail == null ? 0.0 : tailSize.width + _gap;
    final descBox = k.desc;
    if (descBox == null) {
      // The note alone: at the end of the words' line, or on a line of its own at the end.
      if (headWidth + tailRoom <= width) {
        final head = measure(k.head, BoxConstraints(maxWidth: width - tailRoom));
        final height = math.max(head.height, tailSize.height);
        at(k.head, 0, (height - head.height) / 2, head.width);
        at(tail!, width - tailSize.width, (height - tailSize.height) / 2, tailSize.width);
        return constraints.constrain(Size(width, height));
      }
      final head = measure(k.head, BoxConstraints(maxWidth: width));
      at(k.head, 0, 0, head.width);
      at(tail!, width - tailSize.width, head.height, tailSize.width);
      return constraints.constrain(Size(width, head.height + tailSize.height));
    }
    if (width - headWidth - _gap >= _descMin) {
      // Beside: the words, the description filling the rest, the note at the end.
      final head = measure(k.head, BoxConstraints(maxWidth: width));
      final room = math.max(0.0, width - head.width - _gap - tailRoom);
      final desc = measure(descBox, BoxConstraints.tightFor(width: room));
      final height = math.max(head.height, math.max(desc.height, tailSize.height));
      at(k.head, 0, (height - head.height) / 2, head.width);
      at(descBox, head.width + _gap, (height - desc.height) / 2, desc.width);
      if (tail != null) {
        at(tail, width - tailSize.width, (height - tailSize.height) / 2, tailSize.width);
      }
      return constraints.constrain(Size(width, height));
    }
    // Under: the words and the note on a line, the description below them.
    final head = measure(k.head, BoxConstraints(maxWidth: math.max(0.0, width - tailSize.width)));
    final line = math.max(head.height, tailSize.height);
    final desc = measure(descBox, BoxConstraints(maxWidth: width));
    at(k.head, 0, (line - head.height) / 2, head.width);
    if (tail != null) {
      at(tail, width - tailSize.width, (line - tailSize.height) / 2, tailSize.width);
    }
    at(descBox, 0, line, desc.width);
    return constraints.constrain(Size(width, line + desc.height));
  }

  @override
  double? computeDistanceToActualBaseline(TextBaseline baseline) =>
      defaultComputeDistanceToFirstActualBaseline(baseline);

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);

  @override
  void paint(PaintingContext context, Offset offset) => defaultPaint(context, offset);
}

/// A progress bar for a model's download / start on the device, 0..1 (`ModelLoadBar`): the
/// runtime's own words beside the percent. Give it `LocalModelController.progress` / `.text`, or
/// the state's `modelLoad`. The web says "Loading model…" when the runtime says nothing; that
/// sentence is in no catalog, so here the percent stands alone ([text] is the host's to give).
class ModelLoadBar extends StatelessWidget {
  const ModelLoadBar({super.key, required this.progress, this.text = ''});
  final double progress;
  final String text;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final value = progress.isNaN ? 0.0 : progress.clamp(0.0, 1.0);
    final pct = (value * 100).round();
    final head = t.text(size: 13, color: t.muted);
    return Semantics(
      container: true,
      label: text.isEmpty ? null : text,
      value: '$pct%',
      liveRegion: false,
      child: ExcludeSemantics(
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: t.subtle,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: t.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: head),
                  ),
                  const SizedBox(width: 8),
                  Text('$pct%', style: head.copyWith(fontFeatures: _tabular)),
                ],
              ),
              const SizedBox(height: 6),
              _Track(share: value.toDouble(), height: 6, color: t.accent, track: t.border),
            ],
          ),
        ),
      ),
    );
  }
}

const _tabular = [FontFeature.tabularFigures()];

/// A thin bar filled to [share] (`.awr-context__track`, `.awr-modelload__track`).
class _Track extends StatelessWidget {
  const _Track({
    required this.share,
    required this.height,
    required this.color,
    required this.track,
  });
  final double share;
  final double height;
  final Color color;
  final Color track;

  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(999),
    child: Container(
      height: height,
      color: track,
      alignment: AlignmentDirectional.centerStart,
      child: FractionallySizedBox(
        widthFactor: share.clamp(0.0, 1.0),
        heightFactor: 1,
        child: ColoredBox(color: color),
      ),
    ),
  );
}

/// What a usage line says after its tokens, in the web's order: thinking, cached, the calls that
/// are not tokens (pictures made, the decision model's).
@internal
List<String> usageParts(UsageView usage, AgentLabels l) => [
  if (usage.reasoningTokens > 0) '${formatTokens(usage.reasoningTokens)} ${l.t('tokensThink')}',
  if (usage.cachedInputTokens > 0)
    '${formatTokens(usage.cachedInputTokens)} ${l.t('tokensCached')}',
  if (usage.imagesGenerated > 0) l.t('usageMedia', {'count': usage.imagesGenerated}),
  if (usage.decisionCalls > 0) l.t('usageDecisions', {'count': usage.decisionCalls}),
];

String _usageDetail(UsageView usage, AgentLabels l, String? title) => [
  ?title,
  '${l.formatNumber(usage.inputTokens)} ${l.t('tokensIn')} + ${l.formatNumber(usage.outputTokens)} ${l.t('tokensOut')} = ${l.formatNumber(usage.totalTokens)}',
  if (usage.reasoningTokens > 0) '${l.formatNumber(usage.reasoningTokens)} ${l.t('tokensThink')}',
  if (usage.cachedInputTokens > 0)
    '${l.formatNumber(usage.cachedInputTokens)} ${l.t('tokensCached')}',
  if (usage.imagesGenerated > 0) l.t('usageMedia', {'count': usage.imagesGenerated}),
  if (usage.decisionCalls > 0) l.t('usageDecisions', {'count': usage.decisionCalls}),
].join('\n');

/// Tokens by kind: ↑ in ↓ out, thinking, cached, then the pictures made and the
/// decision calls (`UsageBadge`). The whole record in its tooltip.
class UsageBadge extends StatelessWidget {
  const UsageBadge({super.key, required this.usage, this.compact = false, this.title});
  final UsageView usage;

  /// Only in ↑ out ↓ (a tight header).
  final bool compact;

  /// The tooltip's first line (`usageTitle` / `totalUsage`).
  final String? title;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    // The web's line: "12k↑ 456↓ · 120 think · 9.0k cached", in the code font.
    final line = [
      '${formatTokens(usage.inputTokens)}↑ ${formatTokens(usage.outputTokens)}↓',
      if (!compact) ...usageParts(usage, l),
    ].join(' · ');
    final detail = _usageDetail(usage, l, title);
    return Tooltip(
      message: detail,
      child: Semantics(
        label: detail,
        excludeSemantics: true,
        child: Text(
          line,
          style: t.text(mono: true).copyWith(fontFeatures: _tabular),
          overflow: TextOverflow.ellipsis,
        ),
      ),
    );
  }
}

/// One of [usageParts] in the chat's header, after a compact [UsageBadge], which already reads
/// the whole record to a screen reader.
@internal
class UsagePart extends StatelessWidget {
  const UsagePart({super.key, required this.usage, required this.index, this.title});
  final UsageView usage;
  final int index;
  final String? title;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return ExcludeSemantics(
      child: Tooltip(
        message: _usageDetail(usage, l, title),
        child: Text(
          ' · ${usageParts(usage, l)[index]}',
          maxLines: 1,
          softWrap: false,
          style: t.text(mono: true).copyWith(fontFeatures: _tabular),
        ),
      ),
    );
  }
}

/// Where the run's tokens went (`ContextMeter`, the web's): input, output, thinking, prompt-cache
/// hits with their rate; a bar against a budget; the limit that stopped the run; the last
/// compaction; a Compact button. Nothing spent, nothing compacted and no budget: nothing drawn.
class ContextMeter extends StatelessWidget {
  const ContextMeter({
    super.key,
    this.usage,
    this.usedTokens,
    this.budgetTokens,
    this.budget,
    this.compactions = const [],
    this.onCompact,
    this.compacting = false,
  });

  /// The run's tokens by kind (the breakdown row).
  final UsageView? usage;

  /// The tokens the bar counts (default: the usage's total).
  final int? usedTokens;

  /// A budget to draw the bar against (`limits.maxTotalTokens`, a context window).
  final int? budgetTokens;

  /// The limit that stopped the run (the state's `budget`).
  final Json? budget;
  final List<CompactionView> compactions;
  final VoidCallback? onCompact;
  final bool compacting;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final u = usage;
    final used = usedTokens ?? u?.totalTokens ?? 0;
    final budgetTokens = this.budgetTokens;
    if (used == 0 && budget == null && compactions.isEmpty && budgetTokens == null) {
      return const SizedBox.shrink();
    }
    final small = t.text(size: 12, color: t.muted);
    final mono = t.text(size: 12, color: t.muted, mono: true).copyWith(fontFeatures: _tabular);
    final cached = u?.cachedInputTokens ?? 0;
    final hitRate = (u?.inputTokens ?? 0) > 0 ? ((cached / u!.inputTokens) * 100).round() : 0;
    final share = budgetTokens == null || budgetTokens <= 0
        ? null
        : (used / budgetTokens).clamp(0.0, 1.0);
    final last = compactions.isEmpty ? null : compactions.last;
    final b = budget;
    // `.awr-context__row`: the kinds 10 px apart, wrapping; Compact pushed to the row's end.
    final kinds = u == null
        ? const <String>[]
        : [
            '${l.t('tokensIn')} ${formatTokens(u.inputTokens)}',
            '${l.t('tokensOut')} ${formatTokens(u.outputTokens)}',
            if (u.reasoningTokens > 0) '${l.t('tokensThink')} ${formatTokens(u.reasoningTokens)}',
            '${l.t('tokensCached')} ${formatTokens(cached)}${hitRate > 0 ? ' ($hitRate%)' : ''}',
          ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (kinds.isNotEmpty || onCompact != null)
          Row(
            children: [
              Expanded(
                child: Semantics(
                  key: const ValueKey('context-breakdown'),
                  label: kinds.join(' · '),
                  excludeSemantics: true,
                  child: Wrap(
                    spacing: 10,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [for (final k in kinds) Text(k, style: mono)],
                  ),
                ),
              ),
              if (onCompact != null)
                ChatIconButton(
                  key: const ValueKey('context-compact'),
                  icon: compacting ? const AwrSpinner(size: 14) : Icons.compress,
                  iconSize: 14,
                  tooltip: l.t('cmd.compact'),
                  onPressed: compacting ? null : onCompact,
                ),
            ],
          ),
        if (share != null) ...[
          const SizedBox(height: 4),
          Semantics(
            label: l.t('contextMeter', {
              'used': formatTokens(used),
              'budget': formatTokens(budgetTokens!),
            }),
            value: '${(share * 100).round()}%',
            child: Tooltip(
              message: l.t('contextMeter', {
                'used': formatTokens(used),
                'budget': formatTokens(budgetTokens),
              }),
              child: _Track(
                share: share,
                height: 4,
                color: share >= 1 ? t.danger : t.accent,
                track: t.border,
              ),
            ),
          ),
        ],
        if (b != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              l.t(b['kind'] == 'tool-calls' ? 'contextToolCallLimit' : 'contextTokenLimit', {
                'kind': '${b['kind'] ?? ''}',
                'used': '${b['tokens'] ?? ''}',
                'cap': '${b['cap'] ?? ''}',
              }),
              key: const ValueKey('context-budget'),
              style: small.copyWith(color: t.danger),
            ),
          ),
        if (last != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              l.t('compacted', {
                'before': formatTokens(last.beforeTokens),
                'after': formatTokens(last.afterTokens),
              }),
              key: const ValueKey('context-compacted'),
              style: small,
            ),
          ),
      ],
    );
  }
}

/// The plan: its thought and its steps in order (`PlanView`).
class PlanStepsView extends StatelessWidget {
  const PlanStepsView({super.key, required this.plan, this.thought, this.replan});
  final PlanView plan;
  final String? thought;
  final ReplanStateView? replan;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final small = t.text(size: t.fontSize * 0.9, color: t.muted);
    final steps = plan.steps;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(l.t('planned'), style: t.text(weight: FontWeight.w600)),
        ),
        if ((thought ?? '').trim().isNotEmpty) Text(thought!.trim(), style: small),
        for (var i = 0; i < steps.length; i++)
          Padding(
            padding: EdgeInsets.only(top: t.gap(2)),
            child: Text(
              '${i + 1}. ${plainText(steps[i].description)}',
              style: t.text(size: t.fontSize * 0.92),
            ),
          ),
        if (replan != null && replan!.mode == 'revise' && replan!.reason.isNotEmpty)
          Padding(
            padding: EdgeInsets.only(top: t.gap(4)),
            child: Text(l.t('replanned', {'reason': replan!.reason}), style: small),
          ),
      ],
    );
  }
}

/// The agent's status as a dot and its word (`status.*`).
class StatusDot extends StatelessWidget {
  const StatusDot({super.key, required this.status, this.showText = true});
  final String status;
  final bool showText;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final color = switch (status) {
      'ready' => t.ok,
      'running' || 'initializing' => t.accent,
      'error' => t.danger,
      _ => t.muted,
    };
    final word = l.t('status.$status');
    return Semantics(
      liveRegion: true,
      label: word,
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(color: color, shape: BoxShape.circle),
          ),
          if (showText) ...[
            const SizedBox(width: 6),
            Flexible(
              child: Text(word, style: t.text(), overflow: TextOverflow.ellipsis),
            ),
          ],
        ],
      ),
    );
  }
}

/// Says a side panel is drawn over a narrow chat: its head is a header bar (56 px, on the chat's
/// background, a line under it, 44 px controls) and its rows are 44 px, 8 px apart - the
/// stylesheet's `.awr-chat--narrow > .awr-chat__sidebar` rules.
class ChatPanelScope extends InheritedWidget {
  const ChatPanelScope({super.key, required this.bar, required super.child});
  final bool bar;

  static bool barOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ChatPanelScope>()?.bar ?? false;

  @override
  bool updateShouldNotify(ChatPanelScope oldWidget) => oldWidget.bar != bar;
}

/// A side panel's head (`.awr-panel__head`): its title, then its controls.
class ChatPanelHead extends StatelessWidget {
  const ChatPanelHead({super.key, required this.title, this.children = const []});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final bar = ChatPanelScope.barOf(context);
    // A long word or large text cuts the buttons' words, not the panel's edge (HeaderRow).
    final row = HeaderRow(
      gap: bar ? 4 : 6,
      children: [
        HeaderPart(
          fit: HeaderFit.fill,
          child: Semantics(
            header: true,
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: t.text(size: bar ? t.fontSize : 13, weight: FontWeight.w600),
            ),
          ),
        ),
        for (final c in children)
          HeaderPart(fit: c is ChatButton ? HeaderFit.shrink : HeaderFit.fixed, child: c),
      ],
    );
    if (!bar) return Padding(padding: const EdgeInsets.fromLTRB(12, 10, 12, 6), child: row);
    return Container(
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.fromLTRB(16, 6, 4, 6),
      decoration: BoxDecoration(
        color: t.bg,
        border: Border(bottom: BorderSide(color: t.border)),
      ),
      child: row,
    );
  }
}

/// A question before something that cannot be taken back: Cancel (focused) and the red button.
/// True only when the red button is pressed.
Future<bool> chatConfirm(
  BuildContext context, {
  required Key key,
  required String words,
  required String confirm,
  Key? confirmKey,
}) async {
  final theme = AgentChatTheme.of(context);
  final labels = AgentLabels.of(context);
  final sure = await showDialog<bool>(
    context: context,
    builder: (ctx) => AgentChatThemeScope(
      theme: theme,
      child: AgentLabelsScope(
        labels: labels,
        child: Dialog(
          key: key,
          backgroundColor: theme.bg,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(theme.radius),
            side: BorderSide(color: theme.border),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 360),
            // Taller than the screen (large text, a low window), it scrolls.
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(words, style: theme.text()),
                  const SizedBox(height: 14),
                  Wrap(
                    alignment: WrapAlignment.end,
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      ChatButton(
                        label: labels.t('cancel'),
                        autofocus: true,
                        minHeight: 40,
                        onPressed: () => Navigator.of(ctx).pop(false),
                      ),
                      ChatButton(
                        key: confirmKey,
                        label: confirm,
                        danger: true,
                        filled: true,
                        minHeight: 40,
                        onPressed: () => Navigator.of(ctx).pop(true),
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
  );
  return sure == true;
}

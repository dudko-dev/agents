// The settings panels' controls, drawn to the web demo's stylesheet (apps/demo/src/app.css and
// the ui package's `.awr-keyform` / `.awr-modeswitch`): each widget names the rule it draws, and
// its sizes are that rule's.

import 'dart:async';
import 'dart:math' as math;

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../app/unsaved.dart';
import 'look.dart';
import '../app/i18n.dart';

/// A control drawn by hand, as a screen reader meets it: ONE node with its own name, what it is
/// and what a press does. What is drawn under it is excluded - the pointer's own tap action with
/// it - so the press is said here: [onTap] is the pointer's own, and null is a disabled control.
class ControlSemantics extends StatelessWidget {
  const ControlSemantics({
    super.key,
    required this.label,
    required this.onTap,
    this.button = false,
    this.checked,
    this.toggled,
    this.selected,
    this.radio = false,
    required this.child,
  });
  final String label;
  final VoidCallback? onTap;
  final bool button;

  /// A checkbox's or a radio's state.
  final bool? checked;

  /// A switch's state.
  final bool? toggled;

  /// The chosen one of several tabs.
  final bool? selected;

  /// A radio: one of a group.
  final bool radio;
  final Widget child;

  @override
  Widget build(BuildContext context) => Semantics(
    // A node of its own: without it the name and the press melt into the words around.
    container: true,
    button: button,
    enabled: onTap != null,
    checked: checked,
    toggled: toggled,
    selected: selected,
    inMutuallyExclusiveGroup: radio ? true : null,
    label: label,
    onTap: onTap,
    excludeSemantics: true,
    child: child,
  );
}

/// Children under each other with the stylesheet's `margin-top` / `gap` between them.
class Gapped extends StatelessWidget {
  const Gapped({super.key, required this.gap, required this.children});
  final double gap;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    mainAxisSize: MainAxisSize.min,
    children: [
      for (var i = 0; i < children.length; i++) ...[if (i > 0) SizedBox(height: gap), children[i]],
    ],
  );
}

/// `.settings` / `.agentset`: a card that folds to its summary line (a `<details>`).
class DetailsCard extends StatelessWidget {
  const DetailsCard({
    super.key,
    required this.open,
    required this.onToggle,
    required this.summary,
    required this.children,
    this.marker = true,
    this.semanticLabel,
  });
  final bool open;
  final ValueChanged<bool> onToggle;

  /// The summary line's content.
  final Widget summary;
  final List<Widget> children;

  /// The disclosure triangle (`.settings__summary` is a flex row: it has none).
  final bool marker;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: look.panel,
        border: Border.all(color: look.border),
        borderRadius: BorderRadius.circular(look.radius),
      ),
      child: Padding(
        // padding: 10px 14px, inside the 1px border.
        padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 11),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Semantics(
              button: true,
              expanded: open,
              label: semanticLabel,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => onToggle(!open),
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: marker
                      ? Row(
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            SizedBox(
                              width: 17,
                              child: Align(
                                alignment: Alignment.centerLeft,
                                child: DisclosureMarker(open: open, color: look.fg),
                              ),
                            ),
                            Expanded(child: summary),
                          ],
                        )
                      : summary,
                ),
              ),
            ),
            if (open)
              for (final child in children) ...[
                // `.settings > * + * { margin-top: 10px }` - but a note's own `margin: 0` comes
                // later in the stylesheet and wins: a note sits right under what it explains.
                if (child is! Note) const SizedBox(height: 10),
                child,
              ],
          ],
        ),
      ),
    );
  }
}

/// The browser's disclosure triangle.
class DisclosureMarker extends StatelessWidget {
  const DisclosureMarker({super.key, required this.open, required this.color, this.size = 10});
  final bool open;
  final Color color;
  final double size;
  @override
  Widget build(BuildContext context) =>
      CustomPaint(size: Size.square(size), painter: _MarkerPainter(open, color));
}

class _MarkerPainter extends CustomPainter {
  _MarkerPainter(this.open, this.color);
  final bool open;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final path = Path();
    if (open) {
      path
        ..moveTo(0, w * 0.1)
        ..lineTo(w, w * 0.1)
        ..lineTo(w / 2, w * 0.95)
        ..close();
    } else {
      path
        ..moveTo(w * 0.1, 0)
        ..lineTo(w * 0.95, w / 2)
        ..lineTo(w * 0.1, w)
        ..close();
    }
    canvas.drawPath(path, Paint()..color = color);
  }

  @override
  bool shouldRepaint(_MarkerPainter old) => old.open != open || old.color != color;
}

/// `.settings__label`: 12px, 600, muted, upper case, 0.04em apart.
class FieldLabel extends StatelessWidget {
  const FieldLabel(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Text(
      text.toUpperCase(),
      style: look
          .text(size: 12, weight: FontWeight.w600, color: look.muted)
          .copyWith(letterSpacing: 0.48),
    );
  }
}

/// `.settings__field`: a label over its control, 4px apart.
class Field extends StatelessWidget {
  const Field({super.key, required this.label, required this.child, this.below});
  final String label;
  final Widget child;
  final Widget? below;
  @override
  Widget build(BuildContext context) =>
      Gapped(gap: 4, children: [FieldLabel(label), child, ?below]);
}

/// `.settings__note` (13px, muted), `.settings__warn` (danger), `.settings__ok` (ok).
class Note extends StatelessWidget {
  const Note(this.text, {super.key, this.tone = NoteTone.muted, this.spans});
  final String text;
  final NoteTone tone;

  /// Rich content in place of [text] (a `<code>`, a link).
  final List<InlineSpan>? spans;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final color = switch (tone) {
      NoteTone.muted => look.muted,
      NoteTone.warn => look.danger,
      NoteTone.ok => look.ok,
    };
    final style = look.text(size: 13, color: color);
    return Semantics(
      liveRegion: tone == NoteTone.warn,
      child: spans == null
          ? Text(text, style: style)
          : Text.rich(TextSpan(children: spans), style: style),
    );
  }
}

enum NoteTone { muted, warn, ok }

/// A `<code>` inside a note.
TextSpan codeSpan(BuildContext context, String text) {
  final look = DemoLook.read(context);
  return TextSpan(
    text: text,
    style: look.text(size: 13, color: null, mono: true).copyWith(color: null),
  );
}

/// A translated sentence as spans: each `{name}` of [text] that [spans] names becomes that span
/// (a link, a `<code>`), the rest plain text - so a sentence keeps its own word order in every
/// language.
List<InlineSpan> placeSpans(String text, Map<String, InlineSpan> spans) {
  final out = <InlineSpan>[];
  var at = 0;
  for (final m in RegExp(r'\{(\w+)\}').allMatches(text)) {
    final span = spans[m[1]];
    if (span == null) continue;
    if (m.start > at) out.add(TextSpan(text: text.substring(at, m.start)));
    out.add(span);
    at = m.end;
  }
  if (at < text.length) out.add(TextSpan(text: text.substring(at)));
  return out;
}

/// [placeSpans] with each named value drawn as a `<code>`.
List<InlineSpan> withCode(BuildContext context, String text, Map<String, String> code) =>
    placeSpans(text, {for (final e in code.entries) e.key: codeSpan(context, e.value)});

/// An `<a>`: `--accent-strong`, underlined.
/// A link on a line of its own: underlined `0.2em` under the text (`text-underline-offset`),
/// which a text decoration cannot do - the line is drawn at the bottom of the text's box.
class LinkLine extends StatelessWidget {
  const LinkLine(this.text, {super.key, required this.onTap, this.size = 13});
  final String text;
  final VoidCallback onTap;
  final double size;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    // An `<a>` is inline: its underline is as wide as its words, never the line's.
    return Align(
      alignment: AlignmentDirectional.centerStart,
      widthFactor: 1,
      child: Semantics(
        link: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: MouseRegion(
            cursor: SystemMouseCursors.click,
            child: DecoratedBox(
              position: DecorationPosition.foreground,
              decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: look.accentStrong)),
              ),
              child: Text.rich(
                TextSpan(
                  text: _withoutArrow(text),
                  children: [
                    if (_hasArrow(text))
                      _arrowSpan(look.accentStrong, size, outward: _outward(text)),
                  ],
                ),
                style: look.text(size: size, color: look.accentStrong),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A link's closing arrow is DRAWN: the glyph is in no font the app carries, and on the web the
/// engine would fetch a fallback font for it from another host.
/// `→` across, `↗` (a link that leaves the app) the same arrow turned up.
bool _hasArrow(String text) => text.endsWith(' \u2192') || text.endsWith(' \u2197');
bool _outward(String text) => text.endsWith('\u2197');
String _withoutArrow(String text) => _hasArrow(text) ? text.substring(0, text.length - 1) : text;

WidgetSpan _arrowSpan(Color color, double size, {bool outward = false}) {
  final arrow = CustomPaint(size: Size(size * 0.85, size * 0.7), painter: _ArrowPainter(color));
  return WidgetSpan(
    alignment: PlaceholderAlignment.middle,
    child: outward ? Transform.rotate(angle: -math.pi / 4, child: arrow) : arrow,
  );
}

class _ArrowPainter extends CustomPainter {
  const _ArrowPainter(this.color);
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.1
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final y = size.height / 2;
    final head = size.height * 0.36;
    canvas.drawLine(Offset(0.5, y), Offset(size.width - 0.5, y), paint);
    canvas.drawPath(
      Path()
        ..moveTo(size.width - 0.5 - head, y - head)
        ..lineTo(size.width - 0.5, y)
        ..lineTo(size.width - 0.5 - head, y + head),
      paint,
    );
  }

  @override
  bool shouldRepaint(_ArrowPainter old) => old.color != color;
}

TextSpan linkSpan(BuildContext context, String text, VoidCallback onTap) {
  final look = DemoLook.read(context);
  return TextSpan(
    text: _withoutArrow(text),
    children: [if (_hasArrow(text)) _arrowSpan(look.accentStrong, 13, outward: _outward(text))],
    style: TextStyle(
      color: look.accentStrong,
      decoration: TextDecoration.underline,
      decorationColor: look.accentStrong,
    ),
    recognizer: TapGestureRecognizer()..onTap = onTap,
    mouseCursor: SystemMouseCursors.click,
  );
}

/// One choice of a [SelectBox]; [group] is its `<optgroup>`.
/// The options of a long [SelectBox], searched: every word typed is in the label or the group,
/// separators and case ignored.
class _SearchList<T> extends StatefulWidget {
  const _SearchList({required this.options, required this.value, required this.title});
  final List<SelectOption<T>> options;
  final T value;
  final String title;

  @override
  State<_SearchList<T>> createState() => _SearchListState<T>();
}

final _separators = RegExp(r'[\s\-_.:/@]');

class _SearchListState<T> extends State<_SearchList<T>> {
  String _query = '';

  static String _folded(String text) => text.replaceAll(_separators, '').toLowerCase();

  late final List<String> _texts = [
    for (final o in widget.options) _folded('${o.label} ${o.group ?? ''}'),
  ];

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final words = _query.trim().split(RegExp(r'\s+')).map(_folded).where((w) => w.isNotEmpty);
    // A group's heading (its option null), or an option.
    final rows = <(String?, SelectOption<T>?)>[];
    String? group;
    for (var i = 0; i < widget.options.length; i++) {
      final o = widget.options[i];
      if (!words.every(_texts[i].contains)) continue;
      if (o.group != null && o.group != group) rows.add((o.group, null));
      group = o.group;
      rows.add((null, o));
    }
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(12, 12, 12, 12 + MediaQuery.viewInsetsOf(context).bottom),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520, maxHeight: 640),
            child: Material(
              key: const ValueKey('select-search-panel'),
              color: look.panel2,
              borderRadius: BorderRadius.circular(look.radius),
              clipBehavior: Clip.antiAlias,
              child: Semantics(
                scopesRoute: true,
                namesRoute: true,
                explicitChildNodes: true,
                label: widget.title,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.all(12),
                      child: TextBox(
                        key: const ValueKey('select-search'),
                        app: true,
                        value: _query,
                        placeholder: tr('picker.search'),
                        semanticLabel: tr('picker.search'),
                        onChanged: (v) => setState(() => _query = v),
                      ),
                    ),
                    Expanded(
                      child: rows.isEmpty
                          ? Padding(
                              padding: const EdgeInsets.all(16),
                              child: Text(
                                tr('picker.none', {'query': _query}),
                                style: look.text(color: look.muted),
                              ),
                            )
                          : ListView.builder(
                              key: const ValueKey('select-search-list'),
                              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                              itemCount: rows.length,
                              itemBuilder: (context, i) => _row(context, look, rows[i]),
                            ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _row(BuildContext context, DemoLook look, (String?, SelectOption<T>?) row) {
    final option = row.$2;
    if (option == null) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
        child: Semantics(
          header: true,
          child: Text(
            row.$1!,
            style: look.text(size: 13, weight: FontWeight.w700, color: look.muted),
          ),
        ),
      );
    }
    final on = option.value == widget.value;
    return Semantics(
      button: true,
      selected: on,
      child: InkWell(
        key: ValueKey('option-${option.value}'),
        onTap: () => Navigator.of(context).pop((option.value,)),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    option.label,
                    style: look.text(weight: on ? FontWeight.w700 : FontWeight.w400),
                  ),
                ),
                if (on) Icon(Icons.check, size: 20, color: look.accentStrong),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class SelectOption<T> {
  const SelectOption(this.value, this.label, {this.group});
  final T value;
  final String label;
  final String? group;
}

BoxDecoration _fieldBox(DemoLook look) => BoxDecoration(
  color: look.bg,
  border: Border.all(color: look.border),
  borderRadius: BorderRadius.circular(look.radiusSm),
);

/// `select.settings__select`: padding 9px 10px, the page's background, a 9px radius, the
/// browser's chevron at the end. Opens a menu of its options under their groups.
class SelectBox<T> extends StatelessWidget {
  const SelectBox({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.semanticLabel,
    this.app = false,
    this.placeholder,
  });
  final T value;
  final List<SelectOption<T>> options;
  final ValueChanged<T>? onChanged;
  final String? semanticLabel;

  /// The app's `.select`: min-height 44, padding 10px 12px, the strong border, `--radius-md`,
  /// a 16px chevron 14px from the end.
  final bool app;

  /// What the box says while [value] is none of [options] (the app's disabled first option).
  final String? placeholder;

  /// Over this many options the choice opens with a search box instead of as a menu.
  static const searchFrom = 60;

  /// More options than a menu can hold (a gateway lists thousands of models): the same choice in
  /// a panel with a search box, its rows made as they are scrolled to.
  Future<void> _search(BuildContext context) async {
    final look = DemoLook.read(context);
    final picked = await showGeneralDialog<(T,)>(
      context: context,
      barrierDismissible: true,
      barrierLabel: tr('common.close'),
      barrierColor: const Color(0xb8020409),
      pageBuilder: (dialogContext, _, _) => DemoLookScope(
        look: look,
        child: _SearchList<T>(options: options, value: value, title: semanticLabel ?? ''),
      ),
    );
    if (picked != null && picked.$1 != value) onChanged?.call(picked.$1);
  }

  Future<void> _open(BuildContext context) async {
    if (options.length > searchFrom) return _search(context);
    final look = DemoLook.read(context);
    final box = context.findRenderObject()! as RenderBox;
    final overlay = Overlay.of(context).context.findRenderObject()! as RenderBox;
    final origin = box.localToGlobal(Offset.zero, ancestor: overlay);
    final items = <PopupMenuEntry<T>>[];
    String? group;
    for (final o in options) {
      if (o.group != null && o.group != group) {
        group = o.group;
        items.add(
          PopupMenuItem<T>(
            enabled: false,
            height: 28,
            child: Text(
              o.group!,
              style: look.text(size: 13, weight: FontWeight.w700, color: look.muted),
            ),
          ),
        );
      }
      items.add(
        PopupMenuItem<T>(
          value: o.value,
          height: 36,
          padding: EdgeInsets.only(left: o.group == null ? 12 : 24, right: 12),
          // The chosen one is bold to the eye; a screen reader is told.
          child: Semantics(
            selected: o.value == value,
            child: Text(
              o.label,
              style: look.text(weight: o.value == value ? FontWeight.w700 : FontWeight.w400),
            ),
          ),
        ),
      );
    }
    final picked = await showMenu<T>(
      context: context,
      color: look.panel2,
      // As wide as the box, between 240 and 520 (a box wider than 520: a menu of 520).
      constraints: BoxConstraints(
        minWidth: box.size.width.clamp(0, 520),
        maxWidth: box.size.width.clamp(240, 520),
      ),
      position: RelativeRect.fromLTRB(
        origin.dx,
        origin.dy + box.size.height,
        overlay.size.width - origin.dx - box.size.width,
        0,
      ),
      items: items,
    );
    if (picked != null && picked != value) onChanged?.call(picked);
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final current = options.where((o) => o.value == value).firstOrNull;
    final open = onChanged == null ? null : () => unawaited(_open(context));
    return ControlSemantics(
      button: true,
      // One name a reader hears and a test finds: "Model: Gemini ...".
      label: [?semanticLabel, ?(current?.label ?? placeholder)].join(': '),
      onTap: open,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: open,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: app
              ? _appBox(look, current)
              : DecoratedBox(
                  decoration: _fieldBox(look),
                  child: Padding(
                    // The select's own 4px inside its 10px padding; the chevron's box at the end.
                    padding: const EdgeInsets.fromLTRB(15, 11, 9, 11),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            current?.label ?? '',
                            maxLines: 1,
                            softWrap: false,
                            overflow: TextOverflow.clip,
                            style: look.text(),
                          ),
                        ),
                        const SizedBox(width: 4),
                        CustomPaint(size: const Size(10, 6), painter: _ChevronPainter(look.fg)),
                      ],
                    ),
                  ),
                ),
        ),
      ),
    );
  }
}

extension<T> on SelectBox<T> {
  Widget _appBox(DemoLook look, SelectOption<T>? current) => Container(
    constraints: const BoxConstraints(minHeight: 44),
    decoration: BoxDecoration(
      color: look.bg,
      border: Border.all(color: look.borderStrong),
      borderRadius: BorderRadius.circular(look.radius),
    ),
    // padding 10px 12px, the chevron's 16px box 14px from the end (padding-end 40px) - inside
    // the 1px border, which the Container insets its child by.
    padding: const EdgeInsets.fromLTRB(12, 10, 14, 10),
    child: Row(
      children: [
        Expanded(
          child: Text(
            current?.label ?? placeholder ?? '',
            maxLines: 1,
            softWrap: false,
            overflow: TextOverflow.ellipsis,
            // The body's 1.55 lines: 46.8 px, as the web's `.select`.
            style: look
                .text(size: 16, color: current == null ? look.muted : look.fg)
                .copyWith(height: 1.55),
          ),
        ),
        const SizedBox(width: 12),
        SizedBox(
          width: 16,
          height: 16,
          child: Center(
            child: CustomPaint(size: const Size(10, 6), painter: _ChevronPainter(look.muted)),
          ),
        ),
      ],
    ),
  );
}

class _ChevronPainter extends CustomPainter {
  _ChevronPainter(this.color);
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()
      ..moveTo(0.5, 0.75)
      ..lineTo(size.width / 2, size.height - 0.75)
      ..lineTo(size.width - 0.5, 0.75);
    canvas.drawPath(
      path,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeJoin = StrokeJoin.miter,
    );
  }

  @override
  bool shouldRepaint(_ChevronPainter old) => old.color != color;
}

/// `input.settings__select` / `.mcp__input` / `.awr-keyform__input`: one line of text in the
/// field's box.
class TextBox extends StatefulWidget {
  const TextBox({
    super.key,
    required this.value,
    required this.onChanged,
    this.placeholder,
    this.obscure = false,
    this.number = false,
    this.enabled = true,
    this.onSubmitted,
    this.semanticLabel,
    this.keyForm = false,
    this.keyboardType,
    this.app = false,
    this.trailing,
    this.invalid = false,
    this.mono = false,
    this.lines = 1,
    this.maxLength,
  });
  final String value;
  final ValueChanged<String> onChanged;
  final String? placeholder;
  final bool obscure;
  final bool number;
  final bool enabled;
  final VoidCallback? onSubmitted;
  final String? semanticLabel;

  /// `.awr-keyform__input`: padding 8px 10px, an 8px radius, the browser's own field colours.
  final bool keyForm;
  final TextInputType? keyboardType;

  /// The app's `.input`: min-height 44, padding 10px 12px, the strong border, `--radius-md`,
  /// 16px text.
  final bool app;

  /// A button inside the field at its end (`.keyform__reveal`: the field's padding-end is 48px).
  final Widget? trailing;

  /// `.input[aria-invalid='true']`: the danger colour for the border (the app's field only).
  final bool invalid;

  /// `.input.mono`: the text in the mono face (the app's field only).
  final bool mono;

  /// `textarea.input` with `rows`: that many lines, growing no further (the app's field only).
  final int lines;

  /// The `maxlength` of the input: no more is typed or pasted (the app's field only).
  final int? maxLength;

  @override
  State<TextBox> createState() => _TextBoxState();
}

class _TextBoxState extends State<TextBox> {
  late final _controller = TextEditingController(text: widget.value);

  @override
  void didUpdateWidget(TextBox old) {
    super.didUpdateWidget(old);
    if (widget.value != _controller.text) {
      _controller.value = TextEditingValue(
        text: widget.value,
        selection: TextSelection.collapsed(offset: widget.value.length),
      );
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final dark = look.chat.brightness == Brightness.dark;
    // The key form's input has no colours of its own on the web: the browser's field.
    final fill = widget.keyForm
        ? (dark ? const Color(0xff3b3b3b) : const Color(0xffffffff))
        : look.bg;
    final ink = widget.keyForm
        ? (dark ? const Color(0xffffffff) : const Color(0xff000000))
        : look.fg;
    final hint = widget.keyForm ? const Color(0xff757575) : look.muted;
    if (widget.app) return _app(look);
    return Opacity(
      opacity: widget.enabled ? 1 : 0.6,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: fill,
          border: Border.all(color: look.border),
          borderRadius: BorderRadius.circular(widget.keyForm ? 8 : look.radiusSm),
        ),
        child: Padding(
          padding: EdgeInsets.symmetric(horizontal: 11, vertical: widget.keyForm ? 9 : 10),
          child: Semantics(
            label: widget.semanticLabel,
            child: TextField(
              controller: _controller,
              enabled: widget.enabled,
              obscureText: widget.obscure,
              autocorrect: false,
              enableSuggestions: false,
              keyboardType:
                  widget.keyboardType ??
                  (widget.number ? TextInputType.number : TextInputType.text),
              inputFormatters: widget.number ? [FilteringTextInputFormatter.digitsOnly] : null,
              style: look.text(color: ink),
              // The key form's field is a line of 16px on the web (34px with its padding).
              strutStyle: widget.keyForm
                  ? const StrutStyle(fontSize: 15, height: 16 / 15, forceStrutHeight: true)
                  : null,
              cursorColor: ink,
              onChanged: widget.onChanged,
              onSubmitted: (_) => widget.onSubmitted?.call(),
              decoration: InputDecoration.collapsed(
                hintText: widget.placeholder,
                hintStyle: look.text(color: hint),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

extension on _TextBoxState {
  Widget _app(DemoLook look) {
    final field = Semantics(
      label: widget.semanticLabel,
      child: TextField(
        controller: _controller,
        enabled: widget.enabled,
        obscureText: widget.obscure,
        autocorrect: false,
        enableSuggestions: false,
        keyboardType:
            widget.keyboardType ??
            (widget.lines > 1 ? TextInputType.multiline : TextInputType.text),
        minLines: widget.lines,
        maxLines: widget.lines,
        inputFormatters: widget.maxLength == null
            ? null
            : [LengthLimitingTextInputFormatter(widget.maxLength)],
        // The body's 1.55 lines: the field is 46.8 px, as the web's `.input`.
        style: look.text(size: 16, mono: widget.mono).copyWith(height: 1.55),
        cursorColor: look.fg,
        onChanged: widget.onChanged,
        onSubmitted: (_) => widget.onSubmitted?.call(),
        decoration: InputDecoration.collapsed(
          hintText: widget.placeholder,
          hintStyle: look.text(size: 16, color: look.faintText).copyWith(height: 1.55),
        ),
      ),
    );
    return Opacity(
      opacity: widget.enabled ? 1 : 0.6,
      child: Container(
        constraints: const BoxConstraints(minHeight: 44),
        decoration: BoxDecoration(
          color: look.bg,
          border: Border.all(color: widget.invalid ? look.danger : look.borderStrong),
          borderRadius: BorderRadius.circular(look.radius),
        ),
        child: Stack(
          alignment: AlignmentDirectional.centerEnd,
          children: [
            Padding(
              // 10px 12px inside the 1px border (the Container insets its child by it).
              padding: EdgeInsetsDirectional.fromSTEB(
                12,
                10,
                widget.trailing == null ? 12 : 48,
                10,
              ),
              child: field,
            ),
            ?widget.trailing,
          ],
        ),
      ),
    );
  }
}

/// `.agentset__textarea`: the SKILL.md draft - mono 12px, padding 8px, margin 8px 0.
class TextArea extends StatefulWidget {
  const TextArea({
    super.key,
    required this.value,
    required this.onChanged,
    this.placeholder,
    this.rows = 7,
    this.semanticLabel,
  });
  final String value;
  final ValueChanged<String> onChanged;
  final String? placeholder;
  final int rows;
  final String? semanticLabel;
  @override
  State<TextArea> createState() => _TextAreaState();
}

class _TextAreaState extends State<TextArea> {
  late final _controller = TextEditingController(text: widget.value);

  @override
  void didUpdateWidget(TextArea old) {
    super.didUpdateWidget(old);
    if (widget.value != _controller.text) _controller.text = widget.value;
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: DecoratedBox(
        decoration: _fieldBox(look),
        child: Padding(
          // padding: 8px, inside the 1px border.
          padding: const EdgeInsets.all(9),
          child: Semantics(
            label: widget.semanticLabel,
            child: TextField(
              controller: _controller,
              minLines: widget.rows,
              maxLines: widget.rows,
              autocorrect: false,
              enableSuggestions: false,
              style: look.text(size: 12, mono: true),
              cursorColor: look.fg,
              onChanged: widget.onChanged,
              decoration: InputDecoration.collapsed(
                hintText: widget.placeholder,
                hintMaxLines: widget.rows,
                hintStyle: look.text(size: 12, mono: true, color: const Color(0xff757575)),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// `.settings__btn` (the accent button) and `.mcp__btn-ghost` (the outlined one): padding
/// 9px 12px, a 9px radius. [small] is the skills list's ghost (2px 8px, 12px).
class PanelButton extends StatelessWidget {
  const PanelButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.ghost = false,
    this.small = false,
  });
  final String label;
  final VoidCallback? onPressed;
  final bool ghost;
  final bool small;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final enabled = onPressed != null;
    return Semantics(
      button: true,
      enabled: enabled,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onPressed,
        child: MouseRegion(
          cursor: enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
          child: Opacity(
            opacity: enabled || ghost ? 1 : 0.5,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: ghost ? null : look.accent,
                border: ghost ? Border.all(color: look.border) : null,
                borderRadius: BorderRadius.circular(look.radiusSm),
              ),
              child: ConstrainedBox(
                // A finger's button.
                constraints: BoxConstraints(
                  minHeight: !small && ChatPointerScope.coarseOf(context) ? minTarget : 0,
                ),
                child: Center(
                  widthFactor: 1,
                  heightFactor: 1,
                  child: Padding(
                    padding: small
                        ? const EdgeInsets.symmetric(horizontal: 9, vertical: 3)
                        : EdgeInsets.symmetric(
                            horizontal: ghost ? 13 : 12,
                            vertical: ghost ? 10 : 9,
                          ),
                    child: Text(
                      label,
                      textAlign: TextAlign.center,
                      style: look.text(
                        size: small ? 12 : 15,
                        weight: ghost ? FontWeight.w400 : FontWeight.w600,
                        color: ghost ? look.muted : look.onAccent,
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
  }
}

/// The browser's checkbox (13px, margin 3px 3px 3px 4px) as it draws it in each scheme.
class CheckMark extends StatelessWidget {
  const CheckMark({super.key, required this.checked});
  final bool checked;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final dark = look.chat.brightness == Brightness.dark;
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 3, 3, 3),
      child: CustomPaint(
        size: const Size.square(13),
        painter: _CheckPainter(checked: checked, dark: dark),
      ),
    );
  }
}

class _CheckPainter extends CustomPainter {
  _CheckPainter({required this.checked, required this.dark});
  final bool checked;
  final bool dark;
  @override
  void paint(Canvas canvas, Size size) {
    final box = RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(2.5));
    if (checked) {
      // Chromium's checked box: its accent blue per scheme, the tick in the field's colour.
      canvas.drawRRect(
        box,
        Paint()..color = dark ? const Color(0xff99c8ff) : const Color(0xff0075ff),
      );
      final tick = Path()
        ..moveTo(size.width * 0.22, size.height * 0.52)
        ..lineTo(size.width * 0.42, size.height * 0.72)
        ..lineTo(size.width * 0.78, size.height * 0.28);
      canvas.drawPath(
        tick,
        Paint()
          ..color = dark ? const Color(0xff3b3b3b) : const Color(0xffffffff)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );
    } else {
      canvas.drawRRect(
        box,
        Paint()..color = dark ? const Color(0xff3b3b3b) : const Color(0xffffffff),
      );
      canvas.drawRRect(
        box.deflate(0.5),
        Paint()
          ..color = dark ? const Color(0xff858585) : const Color(0xff767676)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1,
      );
    }
  }

  @override
  bool shouldRepaint(_CheckPainter old) => old.checked != checked || old.dark != dark;
}

/// A box that says where its baseline is ([distance] from its top).
class _OnBaseline extends SingleChildRenderObjectWidget {
  const _OnBaseline({required this.distance, super.child});
  final double distance;
  @override
  RenderObject createRenderObject(BuildContext context) => _RenderOnBaseline(distance);
  @override
  void updateRenderObject(BuildContext context, _RenderOnBaseline renderObject) =>
      renderObject.distance = distance;
}

class _RenderOnBaseline extends RenderProxyBox {
  _RenderOnBaseline(this._distance);
  double _distance;
  set distance(double value) {
    if (value == _distance) return;
    _distance = value;
    markNeedsLayout();
  }

  @override
  double? computeDistanceToActualBaseline(TextBaseline baseline) => _distance;
  @override
  double? computeDryBaseline(BoxConstraints constraints, TextBaseline baseline) => _distance;
}

/// `<label><input type="checkbox"> text</label>`: the box and its words in one line of text, so
/// a second line starts under the box as it does on the web. [code] is a `<code>` before
/// [label].
class CheckLabel extends StatelessWidget {
  const CheckLabel({
    super.key,
    required this.checked,
    required this.onChanged,
    required this.label,
    this.code,
    this.tooltip,
  });
  final bool checked;
  final ValueChanged<bool> onChanged;
  final String label;
  final String? code;

  /// The label's `title`.
  final String? tooltip;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final style = look.text(size: 13);
    void press() => onChanged(!checked);
    final line = ControlSemantics(
      checked: checked,
      label: code == null ? label : '$code $label',
      onTap: press,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: press,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: Text.rich(
            TextSpan(
              children: [
                // The browser sets a checkbox on the text's baseline: 19px with its margins,
                // the baseline 4px above their bottom edge.
                WidgetSpan(
                  alignment: PlaceholderAlignment.baseline,
                  baseline: TextBaseline.alphabetic,
                  child: _OnBaseline(distance: 15.7, child: CheckMark(checked: checked)),
                ),
                const TextSpan(text: ' '),
                if (code != null) TextSpan(text: code, style: look.text(size: 13, mono: true)),
                TextSpan(text: label),
              ],
            ),
            style: style,
          ),
        ),
      ),
    );
    return tooltip == null
        ? line
        : Tooltip(message: tooltip, waitDuration: const Duration(milliseconds: 600), child: line);
  }
}

/// `.agentset__state`: "on" (ok), "off" (muted), "off: needs ..." (warn) - 12px, 500.
class StateText extends StatelessWidget {
  const StateText(this.text, {super.key, required this.on});
  final String text;
  final bool on;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Text(text, style: stateStyle(look, text, on: on));
  }
}

TextStyle stateStyle(DemoLook look, String text, {required bool on}) => look.text(
  size: 12,
  weight: FontWeight.w500,
  color: on ? look.ok : (text == 'off' ? look.muted : look.warn),
);

/// `.agentset__cap-row`: the switch on the left, what is in effect on the right; the state
/// drops under the label when the two do not fit (the label keeps 14em).
class CapRow extends StatelessWidget {
  const CapRow({super.key, required this.label, required this.state, required this.on});
  final Widget label;
  final String state;
  final bool on;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final style = stateStyle(look, state, on: on);
    return LayoutBuilder(
      builder: (context, box) {
        final painter = TextPainter(
          text: TextSpan(text: state, style: style),
          textDirection: Directionality.of(context),
          textScaler: MediaQuery.textScalerOf(context),
        )..layout();
        final stateWidth = painter.width.ceilToDouble();
        painter.dispose();
        // flex: 1 1 14em at 13px, a 10px column gap.
        if (box.maxWidth >= 182 + 10 + stateWidth) {
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: label),
              const SizedBox(width: 10),
              Padding(
                padding: const EdgeInsets.only(top: 3),
                child: Text(state, style: style),
              ),
            ],
          );
        }
        return Gapped(
          gap: 4,
          children: [
            label,
            Text(state, style: style),
          ],
        );
      },
    );
  }
}

/// `.awr-modeswitch`: the tool-consent policy as a segmented pill.
class ModeSwitch extends StatelessWidget {
  const ModeSwitch({super.key, required this.mode, required this.onChanged});
  final String mode;
  final ValueChanged<String> onChanged;

  /// The web component's own button words.
  static Map<String, String> get words => {
    'autopilot': tr('fl.mode.autopilot'),
    'ask-writes': tr('fl.mode.askWrites'),
    'ask-all': tr('mcp.mode.askAll'),
    'read-only': tr('mcp.group.read'),
  };

  static String _hintKey(String mode) => switch (mode) {
    'ask-writes' => 'mode.askWritesHint',
    'ask-all' => 'mode.askAllHint',
    'read-only' => 'mode.readOnlyHint',
    _ => 'mode.autopilotHint',
  };

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final labels = AgentLabels.of(context);
    return SizedBox(
      width: double.infinity,
      child: Semantics(
        container: true,
        label: tr('fl.consent.title'),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: look.chat.subtle,
            border: Border.all(color: look.chat.border),
            borderRadius: BorderRadius.circular(999),
          ),
          child: Padding(
            // padding: 2px, inside the 1px border.
            padding: const EdgeInsets.all(3),
            // A flex item of the group's column: the whole row wide, its buttons wrapping.
            child: Wrap(
              spacing: 2,
              runSpacing: 2,
              children: [
                for (final m in words.keys)
                  Tooltip(
                    message: labels.t(_hintKey(m)),
                    waitDuration: const Duration(milliseconds: 600),
                    child: Semantics(
                      inMutuallyExclusiveGroup: true,
                      checked: m == mode,
                      button: true,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => onChanged(m),
                        child: MouseRegion(
                          cursor: SystemMouseCursors.click,
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              color: m == mode ? look.chat.accent : null,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                              child: Text(
                                words[m]!,
                                style: look.text(
                                  size: 12,
                                  color: m == mode ? look.chat.accentFg : look.chat.muted,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// `.awr-keyform`: a key's field. The key goes to the VAULT ([credentials]) and nowhere else:
/// this widget hands nothing of it to its host - [onChange] says only that a key is (or is no
/// longer) there.
class ApiKeyForm extends StatefulWidget {
  const ApiKeyForm({
    super.key,
    required this.credentials,
    required this.credentialRef,
    required this.providerType,
    this.baseURL,
    String? label,
    this.placeholder = 'sk-…',
    this.present = false,
    this.onChange,
  }) : _label = label;
  final ProviderCredentialStore credentials;
  final String credentialRef;
  final String providerType;
  final String? baseURL;
  final String? _label;

  /// The field's name ("API key" in the app's language unless given).
  String get label => _label ?? tr('key.apiKey');
  final String placeholder;

  /// A key is saved under [credentialRef] for this provider and endpoint.
  final bool present;
  final ValueChanged<bool>? onChange;

  @override
  State<ApiKeyForm> createState() => _ApiKeyFormState();
}

class _ApiKeyFormState extends State<ApiKeyForm> {
  String _value = '';
  bool _busy = false;
  String? _error;
  UnsavedInput? _unsaved;

  // A key typed and not saved: what closing the screen would lose.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _unsaved?.watch(this, null);
    _unsaved = UnsavedInput.maybeOf(context)?..watch(this, () => _value.trim().isNotEmpty);
  }

  @override
  void dispose() {
    _unsaved?.watch(this, null);
    super.dispose();
  }

  Future<void> _save() async {
    final key = _value.trim();
    if (key.isEmpty || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.credentials.saveKey(
        ref: widget.credentialRef,
        providerType: widget.providerType,
        baseURL: widget.baseURL,
        apiKey: key,
      );
      _value = '';
      widget.onChange?.call(true);
    } on CredentialRefused catch (e) {
      _error = e.message;
    } catch (e) {
      _error = tr('fl.key.saveFailed');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _remove() async {
    setState(() => _busy = true);
    try {
      await widget.credentials.deleteKey(widget.credentialRef);
      widget.onChange?.call(false);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final t = look.chat;
    Widget button(String label, VoidCallback? onTap, {bool ghost = false}) => Semantics(
      button: true,
      enabled: onTap != null,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Opacity(
          opacity: onTap == null ? 0.5 : 1,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: ghost ? null : t.accent,
              border: Border.all(color: ghost ? t.border : t.accent),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Center(
                widthFactor: 1,
                // A <button> keeps the browser's own 13.33px; the filled one is #fff.
                child: Text(
                  label,
                  style: look.text(size: 13.333, color: ghost ? t.muted : const Color(0xffffffff)),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    return Gapped(
      gap: 6,
      children: [
        Row(
          children: [
            Flexible(
              child: Text(widget.label, style: look.text(size: 13, weight: FontWeight.w500)),
            ),
            // The label's line on the web: 16px.
            const SizedBox(height: 16),
            if (widget.present) ...[
              const SizedBox(width: 8),
              Icon(Icons.check, size: 12, color: t.ok),
              const SizedBox(width: 4),
              Text(tr('fl.key.stored'), style: look.text(size: 12, color: t.ok)),
            ],
          ],
        ),
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: TextBox(
                  value: _value,
                  keyForm: true,
                  obscure: true,
                  enabled: !_busy,
                  semanticLabel: widget.label,
                  placeholder: widget.present ? tr('fl.key.replace') : widget.placeholder,
                  onChanged: (v) => setState(() => _value = v),
                  onSubmitted: _save,
                ),
              ),
              const SizedBox(width: 6),
              button(tr('tune.save'), _busy || _value.trim().isEmpty ? null : _save),
              if (widget.present) ...[
                const SizedBox(width: 6),
                button(tr('mcp.remove'), _busy ? null : _remove, ghost: true),
              ],
            ],
          ),
        ),
        if (_error != null) Note(_error!, tone: NoteTone.warn),
      ],
    );
  }
}

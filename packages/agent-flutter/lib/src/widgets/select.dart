// The chat's select, shared by the MCP servers' panel and the built-in "App settings" card.
// Internal: not exported by the library.

import 'package:flutter/widgets.dart';

import '../theme/theme.dart';
import 'icons.dart';
import 'parts.dart';

/// A select (`.select`): the value in a bordered box with a chevron, its options in the chat's
/// menu.
class ChatSelect<T> extends StatelessWidget {
  const ChatSelect({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    required this.label,
    this.placeholder = '',
    this.minHeight = minTarget,
    this.fontSize,
    this.padding = const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
    this.radius,
  });
  final double minHeight;
  final double? fontSize;
  final EdgeInsets padding;

  /// The box's corner; the control's when null.
  final double? radius;
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onChanged;
  final String label;

  /// What the box says while [value] is none of the [options].
  final String placeholder;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final current = options.where((o) => o.$1 == value).firstOrNull?.$2 ?? placeholder;
    return ChatMenuAnchor(
      align: ChatMenuAlign.stretch,
      semanticLabel: label,
      builder: (context, open, toggle) => ChatPressable(
        onPressed: toggle,
        semanticLabel: '$label: $current',
        expanded: open,
        builder: (context, state) => Container(
          constraints: BoxConstraints(minHeight: minHeight),
          padding: padding,
          foregroundDecoration: chatFocusRing(t, state.focused, radius ?? t.radiusControl),
          decoration: BoxDecoration(
            color: t.bg,
            borderRadius: BorderRadius.circular(radius ?? t.radiusControl),
            border: Border.all(color: open ? t.accent : t.border),
          ),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  current,
                  style: t.text(size: fontSize),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              SizedBox(width: t.gap(8)),
              AwrIcon(AwrIcons.chevron, size: 16, color: t.muted),
            ],
          ),
        ),
      ),
      menu: (context, close) => [
        for (final (v, words) in options)
          ChatMenuItem(
            label: words,
            active: v == value,
            checked: v == value,
            onPressed: () {
              close();
              if (v != value) onChanged(v);
            },
          ),
      ],
    );
  }
}

// The composer's "Sharing: …" chip: what the next message carries of the page context, opened to
// exactly those entries with "Don't share with this message" (agent-web-react's
// `AgentComposer`, `.awr-pagectx`). Drawn only while something would be shared.

import 'package:flutter/widgets.dart';

import '../l10n/labels.dart';
import '../page_context/page_context.dart';
import '../theme/theme.dart';
import 'icons.dart';
import 'parts.dart';

/// The composer's page context: what the next message would share ([preview], read when the
/// composer is drawn and when the chip opens) and whether the person lets it go with this message
/// ([sharing]: true again after each message).
class ComposerPageContext {
  ComposerPageContext({required this.preview, ValueNotifier<bool>? sharing})
    : sharing = sharing ?? ValueNotifier(true);

  final Map<String, Object?>? Function() preview;
  final ValueNotifier<bool> sharing;

  /// After a message: the next one shares again.
  void reset() => sharing.value = true;
}

/// The chip and its details (`.awr-pagectx`). Nothing when [rows] is empty.
class PageContextChip extends StatefulWidget {
  const PageContextChip({super.key, required this.pageContext, required this.rows});

  final ComposerPageContext pageContext;

  /// The preview's entries as drawn.
  final List<({String key, String value})> rows;

  @override
  State<PageContextChip> createState() => PageContextChipState();
}

class PageContextChipState extends State<PageContextChip> {
  var _open = false;

  /// Fold the details (after a message).
  void close() {
    if (_open) setState(() => _open = false);
  }

  @override
  Widget build(BuildContext context) {
    if (widget.rows.isEmpty) return const SizedBox.shrink();
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final coarse = ChatPointerScope.coarseOf(context);
    return ValueListenableBuilder<bool>(
      valueListenable: widget.pageContext.sharing,
      builder: (context, sharing, _) {
        final text = sharing
            ? '${l.t('pageContextSharing')}: ${widget.rows.map((r) => r.key).join(', ')}'
            : l.t('pageContextNotSharing');
        // `.awr-chip.awr-pagectx__chip`: a pill, 12 px muted, 28 px at least, one line.
        final chip = ChatPressable(
          key: const ValueKey('page-context-chip'),
          onPressed: () => setState(() => _open = !_open),
          expanded: _open,
          semanticLabel: text,
          excludeSemantics: true,
          builder: (context, state) => Container(
            height: coarse ? 34 : 28,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            foregroundDecoration: chatFocusRing(t, state.focused, 999),
            decoration: BoxDecoration(
              color: state.hovered ? t.subtle : t.bg,
              border: Border.all(color: t.border),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Text(
                    text,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t
                        .text(size: 12, color: t.muted)
                        .copyWith(
                          decoration: sharing ? null : TextDecoration.lineThrough,
                          decorationColor: t.muted,
                        ),
                  ),
                ),
              ],
            ),
          ),
        );
        // `.awr-pagectx__off`: a checkbox and its words.
        final off = ChatPressable(
          key: const ValueKey('page-context-off'),
          onPressed: () => widget.pageContext.sharing.value = !sharing,
          toggled: !sharing,
          semanticLabel: l.t('pageContextDontShare'),
          excludeSemantics: true,
          builder: (context, state) => ConstrainedBox(
            constraints: BoxConstraints(minHeight: coarse ? 34 : 28),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 14,
                  height: 14,
                  foregroundDecoration: chatFocusRing(t, state.focused, 3),
                  decoration: BoxDecoration(
                    color: sharing ? t.bg : t.accentFill,
                    border: Border.all(color: sharing ? t.muted : t.accentFill),
                    borderRadius: BorderRadius.circular(3),
                  ),
                  child: sharing ? null : AwrIcon(AwrIcons.check, size: 11, color: t.accentFg),
                ),
                const SizedBox(width: 4),
                Flexible(child: Text(l.t('pageContextDontShare'), style: t.text(size: 12))),
              ],
            ),
          ),
        );
        // `.awr-pagectx__details`: the entries (`dl`, key muted / value) and the switch.
        final details = Container(
          key: const ValueKey('page-context-details'),
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            border: Border.all(color: t.border),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final r in widget.rows)
                Padding(
                  padding: const EdgeInsets.only(bottom: 2),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(r.key, style: t.text(size: 12, color: t.muted)),
                      const SizedBox(width: 8),
                      Expanded(
                        // `max-height: 6em; overflow: auto`
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxHeight: 12 * 1.4 * 6),
                          child: SingleChildScrollView(
                            child: Text(r.value, style: t.text(size: 12)),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              const SizedBox(height: 4),
              off,
            ],
          ),
        );
        return Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              chip,
              if (_open) ...[const SizedBox(height: 4), details],
            ],
          ),
        );
      },
    );
  }
}

/// The rows of [ComposerPageContext.preview] now.
List<({String key, String value})> composerPageContextRows(ComposerPageContext? c) =>
    c == null ? const [] : pageContextRows(c.preview());

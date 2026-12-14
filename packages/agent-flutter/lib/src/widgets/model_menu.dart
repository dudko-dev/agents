// The composer's model chip and thinking chip (`ComposerModelChip`, `ComposerThinkingChip` of the
// React composer): a short list is a menu with its sections' headings (`menuSections`); a long one
// (`pickerFrom` models and more: a gateway lists thousands) opens the model picker - a search over
// every model, grouped by vendor, pinned and recent first (the app's `ModelPicker`, on the ported
// `model_search.dart`), a lazily built list.

import 'package:material_ui/material_ui.dart';

import '../composer/composer_logic.dart';
import '../composer/model_search.dart';
import '../controller/controller.dart';
import '../l10n/labels.dart';
import '../theme/theme.dart';
import 'parts.dart';

/// One row of the model chip's menu.
class ComposerModelOption {
  const ComposerModelOption({
    required this.id,
    required this.label,
    this.group,
    this.section,
    this.provider,
    this.providerLabel,
  });
  final String id;
  final String label;

  /// A short note at the end of the row (a family, the roles it plays...).
  final String? group;

  /// Consecutive rows with the same section are drawn under one heading.
  final String? section;

  /// In the picker: the provider and its name (a model is found by them too; a model whose id
  /// names no vendor is grouped under the provider's name). Default: the section.
  final String? provider;
  final String? providerLabel;
}

/// The model chip: what it says, the models to switch to, pins and recents for the picker.
class ComposerModelChip {
  const ComposerModelChip({
    required this.label,
    this.shortLabel,
    this.options = const [],
    this.value,
    this.onSelect,
    this.pinned = const [],
    this.recent = const [],
    this.onPin,
  });

  /// What the chip says, e.g. "Gemini 3.5 Flash".
  final String label;

  /// What it says on a narrow bar (a phone); the full label stays its tooltip.
  final String? shortLabel;

  /// Models to switch to (empty: a read-only label).
  final List<ComposerModelOption> options;
  final String? value;
  final ValueChanged<String>? onSelect;

  /// The picker's pinned and recent models (ids of [options]); [onPin] toggles a pin (absent: no
  /// pin buttons).
  final List<String> pinned;
  final List<String> recent;
  final ValueChanged<String>? onPin;
}

/// The thinking chip: the level and the levels offered.
class ComposerThinkingChip {
  const ComposerThinkingChip({required this.value, this.options, required this.onChange});
  final String value;

  /// Offered levels (default: off / none / low / medium / high).
  final List<({String id, String label})>? options;
  final ValueChanged<String> onChange;
}

/// The default thinking levels of a host's own chip, named in the labels' language (the
/// catalogs' `thinking.*`: `off` = the provider's default, `none` = thinking switched off).
List<({String id, String label})> defaultThinkingLevels(AgentLabels l) => [
  for (final id in const ['off', 'none', 'low', 'medium', 'high'])
    (id: id, label: l.t('thinking.$id')),
];

/// The name of one of the controller's thinking levels (`ThinkingChoice`): 'auto' reads as the
/// labels' "Default" (`thinking.off`), 'off' as "No thinking" (`thinking.none`), the others as
/// their own (`thinking.low` … `thinking.xhigh`, `thinking.max`).
String thinkingChoiceLabel(AgentLabels l, String id) => switch (id) {
  'auto' => l.t('thinking.off'),
  'off' => l.t('thinking.none'),
  _ => l.has('thinking.$id') ? l.t('thinking.$id') : id,
};

/// The composer's thinking chip from the agent's own level (the snapshot's `thinking` /
/// `thinkingLevels`, `setThinking`) - `AgentChat.showThinking`. Null when fewer than two levels
/// are offered: there is nothing to pick.
ComposerThinkingChip? thinkingChipOf(AgentController controller, AgentLabels l) {
  final snapshot = controller.value;
  final levels = snapshot.thinkingLevels;
  if (levels.length < 2) return null;
  return ComposerThinkingChip(
    value: snapshot.thinking,
    options: [for (final id in levels) (id: id, label: thinkingChoiceLabel(l, id))],
    onChange: controller.setThinking,
  );
}

PickerModel _pickerModelOf(ComposerModelOption o) => PickerModel(
  provider: o.provider ?? o.section ?? '',
  providerLabel: o.providerLabel ?? o.section ?? o.group ?? '',
  id: o.id,
  label: o.label,
  note: o.group,
);

ModelChoice _choiceOf(List<ComposerModelOption> options, String id) {
  for (final o in options) {
    if (o.id == id) return (provider: o.provider ?? o.section ?? '', id: id);
  }
  return (provider: '', id: id);
}

class _ChipFace extends StatelessWidget {
  const _ChipFace({required this.icon, required this.text, this.open});
  final IconData icon;
  final String text;
  final bool? open;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: minTarget, minWidth: minTarget),
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 16, color: t.icon),
            SizedBox(width: t.gap(4)),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 160),
              child: Text(
                text,
                overflow: TextOverflow.ellipsis,
                style: t.text(size: t.fontSize * 0.86, color: t.muted),
              ),
            ),
            if (open != null) Icon(Icons.arrow_drop_down, size: 18, color: t.muted),
          ],
        ),
      ),
    );
  }
}

/// The model chip of the composer: a label, a menu, or the picker.
class ModelChipButton extends StatelessWidget {
  const ModelChipButton({super.key, required this.chip, this.compact = false});
  final ComposerModelChip chip;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final text = compact && chip.shortLabel != null ? chip.shortLabel! : chip.label;
    final name = '${l.t('model')}: ${chip.label}';
    if (chip.options.isEmpty || chip.onSelect == null) {
      return Semantics(
        label: name,
        excludeSemantics: true,
        child: Tooltip(
          message: chip.label,
          child: _ChipFace(icon: Icons.memory, text: text),
        ),
      );
    }
    if (chip.options.length >= pickerFrom) {
      return Semantics(
        button: true,
        label: name,
        excludeSemantics: true,
        child: Tooltip(
          message: chip.label,
          child: InkWell(
            key: const ValueKey('model-chip'),
            borderRadius: BorderRadius.circular(t.radiusControl),
            onTap: () => showModelPicker(context, chip),
            child: _ChipFace(icon: Icons.memory, text: text, open: false),
          ),
        ),
      );
    }
    final sections = menuSections(chip.options, (o) => o.section);
    return MenuAnchor(
      style: MenuStyle(backgroundColor: WidgetStatePropertyAll(t.composerBg)),
      menuChildren: [
        for (final s in sections) ...[
          if (s.section != null)
            Padding(
              padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(8), t.gap(12), t.gap(2)),
              child: Semantics(
                header: true,
                child: Text(
                  s.section!,
                  style: t.text(size: t.fontSize * 0.78, color: t.muted, weight: FontWeight.w600),
                ),
              ),
            ),
          for (final o in s.options)
            MenuItemButton(
              key: ValueKey('model-option-${o.id}'),
              style: const ButtonStyle(minimumSize: WidgetStatePropertyAll(Size(220, minTarget))),
              leadingIcon: Icon(o.id == chip.value ? Icons.check : null, size: 16, color: t.accent),
              trailingIcon: o.group == null
                  ? null
                  : Text(
                      o.group!,
                      style: t.text(size: t.fontSize * 0.78, color: t.muted),
                    ),
              onPressed: () => chip.onSelect!(o.id),
              child: Semantics(
                selected: o.id == chip.value,
                child: Text(
                  o.label,
                  style: t.text(weight: o.id == chip.value ? FontWeight.w700 : FontWeight.w500),
                ),
              ),
            ),
        ],
      ],
      builder: (context, menu, _) => Semantics(
        button: true,
        expanded: menu.isOpen,
        label: name,
        excludeSemantics: true,
        child: Tooltip(
          message: chip.label,
          child: InkWell(
            key: const ValueKey('model-chip'),
            borderRadius: BorderRadius.circular(t.radiusControl),
            onTap: () => menu.isOpen ? menu.close() : menu.open(),
            child: _ChipFace(icon: Icons.memory, text: text, open: menu.isOpen),
          ),
        ),
      ),
    );
  }
}

/// The thinking chip: the level, and a menu of the levels.
class ThinkingChipButton extends StatelessWidget {
  const ThinkingChipButton({super.key, required this.chip, this.compact = false});
  final ComposerThinkingChip chip;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final levels = chip.options ?? defaultThinkingLevels(l);
    final current = levels.where((o) => o.id == chip.value).firstOrNull?.label ?? chip.value;
    return MenuAnchor(
      style: MenuStyle(backgroundColor: WidgetStatePropertyAll(t.composerBg)),
      menuChildren: [
        for (final o in levels)
          MenuItemButton(
            key: ValueKey('thinking-${o.id}'),
            style: const ButtonStyle(minimumSize: WidgetStatePropertyAll(Size(180, minTarget))),
            leadingIcon: Icon(o.id == chip.value ? Icons.check : null, size: 16, color: t.accent),
            onPressed: () => chip.onChange(o.id),
            child: Semantics(
              selected: o.id == chip.value,
              child: Text(o.label, style: t.text()),
            ),
          ),
      ],
      builder: (context, menu, _) => Semantics(
        button: true,
        expanded: menu.isOpen,
        label: '${l.t('thinking')}: $current',
        excludeSemantics: true,
        child: Tooltip(
          message: '${l.t('thinking')}: $current',
          child: InkWell(
            key: const ValueKey('thinking-chip'),
            borderRadius: BorderRadius.circular(t.radiusControl),
            onTap: () => menu.isOpen ? menu.close() : menu.open(),
            child: _ChipFace(
              icon: Icons.psychology_outlined,
              text: compact ? '' : current,
              open: compact ? null : menu.isOpen,
            ),
          ),
        ),
      ),
    );
  }
}

/// Open the model picker for [chip] (a dialog; full height on a phone).
Future<void> showModelPicker(BuildContext context, ComposerModelChip chip) {
  final theme = AgentChatTheme.of(context);
  final labels = AgentLabels.of(context);
  return showDialog<void>(
    context: context,
    builder: (_) => AgentChatThemeScope(
      theme: theme,
      child: AgentLabelsScope(
        labels: labels,
        child: ModelPicker(chip: chip),
      ),
    ),
  );
}

/// The model picker: the search, the rows (pinned, recent, then each vendor), the matches marked.
class ModelPicker extends StatefulWidget {
  const ModelPicker({super.key, required this.chip});
  final ComposerModelChip chip;

  @override
  State<ModelPicker> createState() => _ModelPickerState();
}

class _ModelPickerState extends State<ModelPicker> {
  final _query = TextEditingController();
  late List<String> _pinned = widget.chip.pinned;

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  List<PickerRow> get _rows => pickerRows(
    [for (final o in widget.chip.options) _pickerModelOf(o)],
    query: _query.text,
    pinned: [for (final id in _pinned) _choiceOf(widget.chip.options, id)],
    recent: [for (final id in widget.chip.recent) _choiceOf(widget.chip.options, id)],
  );

  void _pick(String id) {
    Navigator.of(context).pop();
    widget.chip.onSelect?.call(id);
  }

  Widget _marked(String text, List<String> words, TextStyle style, TextStyle mark) {
    final ranges = highlightsOf(text, words);
    if (ranges.isEmpty) return Text(text, style: style, overflow: TextOverflow.ellipsis);
    final spans = <TextSpan>[];
    var at = 0;
    for (final (s, e) in ranges) {
      if (s < at) continue;
      if (s > at) spans.add(TextSpan(text: text.substring(at, s)));
      spans.add(TextSpan(text: text.substring(s, e), style: mark));
      at = e;
    }
    if (at < text.length) spans.add(TextSpan(text: text.substring(at)));
    return Text.rich(
      TextSpan(style: style, children: spans),
      overflow: TextOverflow.ellipsis,
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final rows = _rows;
    final words = queryWords(_query.text);
    final firstModel = rows.where((r) => !r.isHead).firstOrNull;
    final narrow = MediaQuery.sizeOf(context).width < 600;
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(t.gap(12), t.gap(10), t.gap(4), t.gap(4)),
          child: Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(l.t('model'), style: t.text(weight: FontWeight.w700)),
                ),
              ),
              ChatIconButton(
                icon: Icons.close,
                tooltip: l.t('close'),
                onPressed: () => Navigator.of(context).pop(),
              ),
            ],
          ),
        ),
        Padding(
          padding: EdgeInsets.symmetric(horizontal: t.gap(12)),
          child: TextField(
            key: const ValueKey('model-search'),
            controller: _query,
            autofocus: !narrow,
            style: t.text(),
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) {
              if (firstModel != null) _pick(firstModel.item!.id);
            },
            decoration: InputDecoration(
              hintText: l.t('modelSearch'),
              prefixIcon: Icon(Icons.search, color: t.icon),
              constraints: const BoxConstraints(minHeight: minTarget),
              isDense: true,
            ),
          ),
        ),
        SizedBox(height: t.gap(6)),
        Expanded(
          child: rows.isEmpty
              ? Padding(
                  padding: EdgeInsets.all(t.gap(16)),
                  child: Text(
                    l.t('modelNoMatch', {'query': _query.text.trim()}),
                    style: t.text(color: t.muted),
                  ),
                )
              : ListView.builder(
                  itemCount: rows.length,
                  itemExtent: minTarget,
                  itemBuilder: (context, i) {
                    final r = rows[i];
                    if (r.isHead) {
                      final label = r.special != null
                          ? l.t(r.special == 'pinned' ? 'modelPinned' : 'modelRecent')
                          : r.label!;
                      return Padding(
                        padding: EdgeInsets.fromLTRB(t.gap(14), t.gap(14), t.gap(14), 0),
                        child: Semantics(
                          header: true,
                          child: Text(
                            label,
                            style: t.text(
                              size: t.fontSize * 0.78,
                              color: t.muted,
                              weight: FontWeight.w600,
                            ),
                          ),
                        ),
                      );
                    }
                    final m = r.item!;
                    final on = m.id == widget.chip.value;
                    final pinned = _pinned.contains(m.id);
                    return Row(
                      children: [
                        Expanded(
                          child: Semantics(
                            button: true,
                            selected: on,
                            child: InkWell(
                              key: ValueKey('model-row-${r.key}'),
                              onTap: () => _pick(m.id),
                              child: Padding(
                                padding: EdgeInsets.symmetric(horizontal: t.gap(14)),
                                child: Row(
                                  children: [
                                    SizedBox(
                                      width: 20,
                                      child: on
                                          ? Icon(Icons.check, size: 16, color: t.accent)
                                          : null,
                                    ),
                                    Expanded(
                                      child: _marked(
                                        m.label,
                                        words,
                                        t.text(weight: on ? FontWeight.w700 : FontWeight.w500),
                                        t.text(weight: FontWeight.w800, color: t.accent),
                                      ),
                                    ),
                                    if (m.note != null || m.providerLabel.isNotEmpty)
                                      Padding(
                                        padding: EdgeInsets.only(left: t.gap(6)),
                                        child: Text(
                                          m.note ?? m.providerLabel,
                                          style: t.text(size: t.fontSize * 0.78, color: t.muted),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                        if (widget.chip.onPin != null)
                          ChatIconButton(
                            icon: pinned ? Icons.push_pin : Icons.push_pin_outlined,
                            tooltip: l.t(pinned ? 'modelUnpin' : 'modelPin', {'name': m.label}),
                            color: pinned ? t.accent : null,
                            onPressed: () {
                              widget.chip.onPin!(m.id);
                              setState(() {
                                _pinned = [
                                  for (final c in togglePin(
                                    [for (final id in _pinned) _choiceOf(widget.chip.options, id)],
                                    _choiceOf(widget.chip.options, m.id),
                                    pinnedMax,
                                  ))
                                    c.id,
                                ];
                              });
                            },
                          ),
                      ],
                    );
                  },
                ),
        ),
      ],
    );
    final panel = Material(
      color: t.composerBg,
      child: SafeArea(child: body),
    );
    return narrow
        ? Dialog.fullscreen(backgroundColor: t.composerBg, child: panel)
        : Dialog(
            backgroundColor: t.composerBg,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 560, maxHeight: 640),
              child: panel,
            ),
          );
  }
}

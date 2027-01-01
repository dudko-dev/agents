// The composer's model chip and thinking chip (`ComposerModelChip`, `ComposerThinkingChip` of the
// React composer): a short list is a menu with its sections' headings (`menuSections`); a long one
// (`pickerFrom` models and more: a gateway lists thousands) opens the model picker - a search over
// every model, grouped by vendor, pinned and recent first (the app's `ModelPicker`, on the ported
// `model_search.dart`), a lazily built list.

import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../composer/composer_logic.dart';
import '../composer/model_search.dart';
import '../controller/controller.dart';
import '../l10n/labels.dart';
import '../theme/theme.dart';
import 'icons.dart';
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

  /// What it says when the full label would be cut (a narrow bar); the full label stays its
  /// tooltip.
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
/// their own (`thinking.low` … `thinking.xhigh`, `thinking.max`). [fellBack]: the level a person
/// keeps that the run's models do not offer - 'auto' then says it is the default because of that.
String thinkingChoiceLabel(AgentLabels l, String id, {String? fellBack}) => switch (id) {
  'auto' when fellBack != null => l.t('thinkingFallback', {
    'level': thinkingChoiceLabel(l, fellBack),
  }),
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

/// The chip's words: the model's name and, after a dot, the thinking level - the level only while
/// the full name leaves it room. The full name while it fits, the short one only when the full
/// one would be cut (the web's `chipShort`, measured the same way: the room the bar leaves).
class _ChipName extends StatelessWidget {
  const _ChipName(this.full, this.short, this.level);
  final String full;
  final String? short;
  final String? level;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return LayoutBuilder(
      builder: (context, constraints) {
        double widthOf(String text) {
          final painter = TextPainter(
            text: TextSpan(text: text, style: DefaultTextStyle.of(context).style),
            textDirection: Directionality.of(context),
            textScaler: MediaQuery.textScalerOf(context),
            maxLines: 1,
          )..layout();
          final width = painter.width;
          painter.dispose();
          return width;
        }

        final name = widthOf(full);
        final fits = name <= constraints.maxWidth;
        final label = Text(
          fits ? full : short ?? full,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        );
        final after = level == null ? null : '\u00b7 $level';
        if (after == null || name + 4 + widthOf(after) > constraints.maxWidth - 0.5) return label;
        return Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            label,
            const SizedBox(width: 4),
            Text(after, style: TextStyle(color: t.muted)),
          ],
        );
      },
    );
  }
}

/// The composer's model chip (`.awr-tchip`): the model's name and, after a dot, the thinking
/// level; one menu for both - "Thinking" and its levels, then "Model" and the models under their
/// sections' headings. A long list of models (`pickerFrom` and more) is the picker instead.
class ModelThinkingChip extends StatelessWidget {
  const ModelThinkingChip({super.key, this.model, this.thinking, this.compact = false});
  final ComposerModelChip? model;
  final ComposerThinkingChip? thinking;

  /// A narrow bar: no thinking level in the chip.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final model = this.model;
    final thinking = this.thinking;
    final levels = thinking == null ? null : (thinking.options ?? defaultThinkingLevels(l));
    final level = thinking == null
        ? null
        : levels!.where((o) => o.id == thinking.value).firstOrNull?.label ?? thinking.value;
    final text = model == null ? l.t('thinking') : model.label;
    final title = [?model?.label, ?level].join(' · ');
    final name = [
      if (model != null) '${l.t('model')}: ${model.label}',
      if (level != null) '${l.t('thinking')}: $level',
    ].join(', ');
    final face = [Flexible(child: _ChipName(text, model?.shortLabel, compact ? null : level))];
    final key = ValueKey(model != null ? 'model-chip' : 'thinking-chip');
    final models = model != null && model.onSelect != null
        ? model.options
        : const <ComposerModelOption>[];
    final picker = models.length >= pickerFrom;
    if (models.isEmpty && thinking == null) {
      return ToolbarChip(
        key: key,
        tooltip: title,
        semanticLabel: name,
        compact: compact,
        children: face,
      );
    }
    if (picker && thinking == null) {
      return ToolbarChip(
        key: key,
        tooltip: title,
        semanticLabel: name,
        compact: compact,
        open: false,
        onPressed: () => showModelPicker(context, model!),
        children: face,
      );
    }
    return ChatMenuAnchor(
      menuKey: const ValueKey('model-menu'),
      // As on the web: the models are in sight under the thinking levels.
      maxHeight: math.min(MediaQuery.sizeOf(context).height * 0.6, 420),
      semanticLabel: title,
      builder: (context, open, toggle) => ToolbarChip(
        key: key,
        tooltip: title,
        semanticLabel: name,
        compact: compact,
        open: open,
        onPressed: toggle,
        children: face,
      ),
      menu: (menuContext, close) {
        final sections = picker
            ? const <MenuSection<ComposerModelOption>>[]
            : menuSections(models, (o) => o.section);
        return [
          if (thinking != null) ...[
            ChatMenuHead(l.t('thinking')),
            for (final o in levels!)
              ChatMenuItem(
                key: ValueKey('thinking-${o.id}'),
                label: o.label,
                active: o.id == thinking.value,
                checked: o.id == thinking.value,
                onPressed: () {
                  close();
                  thinking.onChange(o.id);
                },
              ),
          ],
          if (models.isNotEmpty) ChatMenuHead(l.t('model')),
          if (picker)
            ChatMenuItem(
              key: const ValueKey('model-picker-open'),
              label: model!.label,
              active: true,
              onPressed: () {
                close();
                showModelPicker(context, model);
              },
            ),
          for (var i = 0; i < sections.length; i++) ...[
            if (sections[i].section != null)
              ChatMenuHead(sections[i].section!, divided: true)
            else if (i > 0 && sections[i - 1].section != null)
              Container(
                margin: const EdgeInsets.only(top: 4, bottom: 4),
                height: 1,
                color: t.border,
              ),
            for (final o in sections[i].options)
              ChatMenuItem(
                key: ValueKey('model-option-${o.id}'),
                label: o.label,
                group: o.group,
                active: o.id == model!.value,
                checked: o.id == model.value,
                onPressed: () {
                  close();
                  model.onSelect!(o.id);
                },
              ),
          ],
        ];
      },
    );
  }
}

/// The model chip of the composer alone: a label, a menu, or the picker.
class ModelChipButton extends StatelessWidget {
  const ModelChipButton({super.key, required this.chip, this.compact = false});
  final ComposerModelChip chip;
  final bool compact;

  @override
  Widget build(BuildContext context) => ModelThinkingChip(model: chip, compact: compact);
}

/// The thinking chip alone: a menu of the levels.
class ThinkingChipButton extends StatelessWidget {
  const ThinkingChipButton({super.key, required this.chip, this.compact = false});
  final ComposerThinkingChip chip;
  final bool compact;

  @override
  Widget build(BuildContext context) => ModelThinkingChip(thinking: chip, compact: compact);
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
    final narrow = MediaQuery.sizeOf(context).width <= 600;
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
                icon: AwrIcons.x,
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
      key: const ValueKey('model-picker-panel'),
      color: t.composerBg,
      child: SafeArea(child: body),
    );
    // The app's `.dialog.picker`: min(720px, 100vw - 24px) x min(760px, 100dvh - 24px); the whole
    // screen at 600 px and under.
    return narrow
        ? Dialog.fullscreen(backgroundColor: t.composerBg, child: panel)
        : Dialog(
            backgroundColor: t.composerBg,
            insetPadding: const EdgeInsets.all(12),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 720, maxHeight: 760),
              child: panel,
            ),
          );
  }
}

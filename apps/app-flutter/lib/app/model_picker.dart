// The model picker (the web app's `ui/ModelPicker.tsx`): every model of every connected provider,
// searchable; a press makes it the one model for the chat. "All models…" of the chat's menu opens
// it - the models per role are in Settings → Models.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'i18n.dart';
import 'roles_screen.dart' show whyText;

final _separator = RegExp(r'[\s\-_.:/@]');

/// The text without its separators, in lower case (`gpt 5`, `GPT-5` and `gpt5` are the same).
String _folded(String text) => text.replaceAll(_separator, '').toLowerCase();

/// Whether every word of [query] is in the model's name, its id or its provider's name.
bool matchesModel(String query, ModelInfo model, String provider) {
  final words = query.trim().split(RegExp(r'\s+')).map(_folded).where((w) => w.isNotEmpty);
  final texts = [_folded(model.label), _folded(model.id), _folded(provider)];
  return words.every((w) => texts.any((t) => t.contains(w)));
}

/// One connected provider's models in the picker.
typedef PickerSection = ({String provider, String name, List<ListedModel> models});

class ChatModelPicker extends StatefulWidget {
  const ChatModelPicker({
    super.key,
    required this.sections,
    required this.value,
    required this.hidden,
    required this.showAll,
    required this.onShowAll,
    required this.onPick,
  });
  final List<PickerSection> sections;

  /// The one model the chat is on; null: Auto.
  final RoleModel? value;

  /// How many models "Show all models" adds (0: no switch).
  final int hidden;
  final bool showAll;
  final ValueChanged<bool> onShowAll;
  final ValueChanged<RoleModel> onPick;

  @override
  State<ChatModelPicker> createState() => _ChatModelPickerState();
}

class _ChatModelPickerState extends State<ChatModelPicker> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    // A heading (its provider's name), or a model under it.
    final rows = <({String? head, String provider, ListedModel? row})>[];
    for (final s in widget.sections) {
      final found = [
        for (final m in s.models)
          if (matchesModel(_query, m.model, s.name)) m,
      ];
      if (found.isEmpty) continue;
      rows.add((head: s.name, provider: s.provider, row: null));
      rows.addAll([for (final m in found) (head: null, provider: s.provider, row: m)]);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextBox(
          key: const ValueKey('picker-search'),
          app: true,
          value: _query,
          placeholder: tr('picker.search'),
          semanticLabel: tr('picker.search'),
          onChanged: (v) => setState(() => _query = v),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: ListView.builder(
            key: const ValueKey('picker-list'),
            padding: const EdgeInsets.only(bottom: 24),
            keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
            itemCount: rows.length + 1,
            itemBuilder: (context, i) {
              if (i == rows.length) return _end(look, rows.isEmpty);
              final r = rows[i];
              if (r.head case final head?) {
                return Padding(
                  padding: const EdgeInsets.fromLTRB(12, 16, 12, 4),
                  child: Semantics(
                    header: true,
                    child: Text(
                      head,
                      style: look.text(size: 14, weight: FontWeight.w600, color: look.muted),
                    ),
                  ),
                );
              }
              return _row(look, r.provider, r.row!);
            },
          ),
        ),
      ],
    );
  }

  Widget _row(DemoLook look, String provider, ListedModel row) {
    final id = row.model.id;
    final on = widget.value?.provider == provider && widget.value?.id == id;
    return Semantics(
      button: true,
      selected: on,
      child: InkWell(
        key: ValueKey('pick-model-$provider|$id'),
        borderRadius: BorderRadius.circular(look.radiusSm),
        onTap: () => widget.onPick((provider: provider, id: id)),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        row.model.label,
                        style: look.text(
                          size: 16,
                          weight: on ? FontWeight.w600 : null,
                          color: on ? look.accentStrong : null,
                        ),
                      ),
                      if (row.reason case final reason?)
                        Text(whyText(reason), style: look.text(size: 13, color: look.muted)),
                    ],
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

  /// Under the last row: nothing found, and the models left out.
  Widget _end(DemoLook look, bool none) => Padding(
    padding: const EdgeInsets.only(top: 16),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (none)
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: Text(tr('picker.none', {'query': _query}), style: look.text(color: look.muted)),
          ),
        if (widget.hidden > 0)
          AppButton(
            key: const ValueKey('picker-show-all'),
            label: tr(widget.showAll ? 'models.hideUnfit' : 'models.showAll'),
            small: true,
            onPressed: () => widget.onShowAll(!widget.showAll),
          ),
      ],
    ),
  );
}

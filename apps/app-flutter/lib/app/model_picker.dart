// The model picker (the web app's `ui/ModelPicker.tsx`): every model of every connected provider,
// searchable, the pinned and recent ones on top (the package's `pickerRows`, as the chat's own
// picker lists them); a press makes it the one model for the chat. "All models…" of the chat's
// menu opens it - the models per role are in Settings → Models.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ChatPressable, PickerModel, PickerRow, pickerRows;
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'i18n.dart';
import 'roles_screen.dart' show whyText;
import 'words.dart' show compactTokens;

/// One connected provider's models in the picker.
typedef PickerSection = ({String provider, String name, List<ListedModel> models});

class ChatModelPicker extends StatefulWidget {
  const ChatModelPicker({
    super.key,
    required this.sections,
    required this.value,
    required this.pinned,
    required this.recent,
    required this.onPin,
    required this.hidden,
    required this.showAll,
    required this.onShowAll,
    required this.onPick,
  });
  final List<PickerSection> sections;

  /// The one model the chat is on; null: Auto.
  final RoleModel? value;

  /// The pinned models and the recent ones, newest first.
  final List<RoleModel> pinned;
  final List<RoleModel> recent;

  /// A row's star: pin that model, or take the pin away.
  final ValueChanged<RoleModel> onPin;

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
    final rows = pickerRows(
      [
        for (final s in widget.sections)
          for (final m in s.models)
            PickerModel(
              provider: s.provider,
              providerLabel: s.name,
              id: m.model.id,
              label: m.model.label,
              note: _noteOf(m),
            ),
      ],
      query: _query,
      pinned: widget.pinned,
      recent: widget.recent,
    );
    // The search box scrolls with the list: on a low screen with the keyboard up, one fixed
    // above it would leave the list no room.
    return CustomScrollView(
      key: const ValueKey('picker-list'),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      slivers: [
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: TextBox(
              key: const ValueKey('picker-search'),
              app: true,
              value: _query,
              placeholder: tr('picker.search'),
              semanticLabel: tr('picker.search'),
              onChanged: (v) => setState(() => _query = v),
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.only(bottom: 24),
          sliver: SliverList.builder(
            itemCount: rows.length + 1,
            itemBuilder: (context, i) {
              if (i == rows.length) return _end(look, rows.isEmpty);
              final r = rows[i];
              return r.isHead ? _head(look, r) : _row(look, r);
            },
          ),
        ),
      ],
    );
  }

  /// What the list knows of a model: its window, whether it takes tools and images, and why it
  /// is not among the models of the chat.
  String? _noteOf(ListedModel m) {
    final window = m.model.contextWindow;
    final parts = [
      if (window != null && !m.model.windowAssumed) compactTokens(window),
      if (m.model.tools) tr('picker.tools'),
      if (m.model.vision == true) tr('picker.vision'),
      ?switch (m.reason) {
        final reason? => whyText(reason),
        null => null,
      },
    ];
    return parts.isEmpty ? null : parts.join(' · ');
  }

  Widget _head(DemoLook look, PickerRow row) => Padding(
    padding: const EdgeInsets.fromLTRB(12, 16, 12, 4),
    child: Semantics(
      header: true,
      child: Text(switch (row.special) {
        'pinned' => tr('picker.pinned'),
        'recent' => tr('picker.recent'),
        _ => row.label!,
      }, style: look.text(size: 14, weight: FontWeight.w600, color: look.muted)),
    ),
  );

  Widget _row(DemoLook look, PickerRow r) {
    final item = r.item!;
    final choice = (provider: item.provider, id: item.id);
    final on = widget.value == choice;
    final pinned = widget.pinned.contains(choice);
    // Under a heading of its own provider the name says nothing more.
    final under = [if (r.group != item.providerLabel) item.providerLabel, ?item.note].join(' · ');
    final pin = tr(pinned ? 'picker.unpin' : 'picker.pin', {'model': item.label});
    return Row(
      children: [
        Expanded(
          child: Semantics(
            button: true,
            selected: on,
            child: InkWell(
              key: ValueKey('pick-model-${r.key}'),
              borderRadius: BorderRadius.circular(look.radiusSm),
              onTap: () => widget.onPick(choice),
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
                              item.label,
                              style: look.text(
                                size: 16,
                                weight: on ? FontWeight.w600 : null,
                                color: on ? look.accentStrong : null,
                              ),
                            ),
                            if (under.isNotEmpty)
                              Text(under, style: look.text(size: 13, color: look.muted)),
                          ],
                        ),
                      ),
                      if (on) Icon(Icons.check, size: 20, color: look.accentStrong),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
        ControlSemantics(
          button: true,
          label: pin,
          onTap: () => widget.onPin(choice),
          child: Tooltip(
            message: pin,
            waitDuration: const Duration(milliseconds: 600),
            child: ChatPressable(
              key: ValueKey('pin-model-${r.key}'),
              onPressed: () => widget.onPin(choice),
              builder: (context, state) => Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: state.hovered ? Color.lerp(look.bg, look.fg, 0.07) : null,
                  border: state.focused ? Border.all(color: look.chat.focus, width: 2) : null,
                ),
                alignment: Alignment.center,
                child: Icon(
                  pinned ? Icons.star : Icons.star_border,
                  size: 22,
                  color: pinned ? look.accentStrong : look.muted,
                ),
              ),
            ),
          ),
        ),
      ],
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

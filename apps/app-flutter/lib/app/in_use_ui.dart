// Where a server's models are chosen from (the web app's `ui/ModelsInUseNote.tsx` and
// `ui/ModelsInUseScreen.tsx`): the note of a server that waits for the choice, the card on the
// server's Models screens, and the choice itself - its groups with their model counts and a switch
// each, a search, single models under an open group, All / None. A gateway lists thousands, so
// only the rows on screen are built. The rules are `servers/in_use.dart`.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:material_ui/material_ui.dart';

import '../servers/in_use.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'i18n.dart';

/// Why a server's models have to be chosen, in words.
String choiceProblemText(ChoiceProblem problem, String server, int total) => switch (problem) {
  ChoiceProblem.unchosen => trn('use.needed', total, {'server': server}),
  ChoiceProblem.noChat => tr('use.noChat', {'server': server}),
};

/// A server whose models have to be chosen says so, with one button. [bar]: in the chat, above its
/// message field.
class ChooseModelsNote extends StatelessWidget {
  const ChooseModelsNote({
    super.key,
    required this.text,
    required this.onChoose,
    required this.buttonKey,
    this.bar = false,
  });
  final String text;
  final VoidCallback onChoose;
  final Key buttonKey;
  final bool bar;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final note = Semantics(
      container: true,
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: look.soft,
          borderRadius: BorderRadius.circular(look.radiusSm),
          border: BorderDirectional(start: BorderSide(color: look.accent, width: 3)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(text, style: look.text(size: 15).copyWith(height: 1.5)),
            const SizedBox(height: 8),
            AppButton(key: buttonKey, label: tr('use.choose'), small: true, onPressed: onChoose),
          ],
        ),
      ),
    );
    return bar ? Padding(padding: const EdgeInsets.fromLTRB(12, 0, 12, 8), child: note) : note;
  }
}

/// On a server's Models screens: how many of its models are in use, and the way to choose them.
class ModelsInUseCard extends StatelessWidget {
  const ModelsInUseCard({
    super.key,
    required this.provider,
    required this.server,
    required this.total,
    required this.used,
    required this.all,
    required this.onChoose,
    this.problem,
  });
  final String provider;
  final String server;

  /// What the server lists, and how many of it are in use ([all]: every one).
  final int total;
  final int used;
  final bool all;
  final ChoiceProblem? problem;
  final VoidCallback onChoose;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return AppCard(
      child: Gapped(
        gap: 8,
        children: [
          Semantics(
            header: true,
            child: Text('${tr('use.title')} · $server', style: look.text(weight: FontWeight.w700)),
          ),
          if (problem case final why?)
            AppNote(choiceProblemText(why, server, total))
          else
            Text(
              all ? trn('use.allUsed', total) : tr('use.some', {'used': used, 'total': total}),
              key: ValueKey('models-in-use-count-$provider'),
              style: look.text(size: 14, color: look.muted),
            ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: ValueKey('choose-models-$provider'),
              label: tr('use.choose'),
              primary: problem != null,
              onPressed: onChoose,
            ),
          ),
        ],
      ),
    );
  }
}

/// What a model's row calls it: the listing's name, else its id without the group.
String _shortName(ModelInfo model) {
  final group = groupOfId(model.id);
  return model.label != model.id || group.isEmpty
      ? model.label
      : model.id.substring(group.length + 1);
}

/// The choice screen's body: it scrolls on its own (`AppScreen.fill`).
class ModelsInUseList extends StatefulWidget {
  const ModelsInUseList({
    super.key,
    required this.server,
    required this.listed,
    required this.used,
    required this.use,
    required this.hand,
    required this.onChange,
    this.pinned = false,
  });

  /// The server's name.
  final String server;

  /// The gateway's: the model named in its form is said to be pinned there.
  final bool pinned;

  /// Everything the server lists, and the models in use of it (the very list: all of them).
  final List<ModelInfo> listed;
  final List<ModelInfo> used;
  final ModelUse? use;

  /// The models the person picked by hand.
  final Set<String> hand;

  /// The choice, made from what is stored.
  final void Function(ModelUse Function(ModelUse? stored) change) onChange;

  @override
  State<ModelsInUseList> createState() => _ModelsInUseListState();
}

class _ModelsInUseListState extends State<ModelsInUseList> {
  String _query = '';
  Set<String>? _open;
  List<ModelInfo>? _grouped;
  List<ModelGroup> _groups = const [];

  void _change(ModelUse Function(ModelUse selection) next) =>
      widget.onChange((stored) => next(selectionOf(widget.listed, stored, widget.hand)));

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final listed = widget.listed;
    if (!identical(_grouped, listed)) {
      _grouped = listed;
      _groups = groupModels(listed);
    }
    // With one group only (Ollama's ids name none) it is open.
    final open = _open ?? (_groups.length == 1 ? {_groups.first.group} : const <String>{});
    final usedIds = {for (final m in widget.used) m.id};
    final on = selectionOf(listed, widget.use, widget.hand).groups.toSet();
    final rows = choiceRows(
      groups: _groups,
      used: usedIds,
      on: on.contains,
      open: open,
      query: _query,
    );
    final head = <Widget>[
      Lead(tr('use.lead')),
      if (needsChoice(listed, widget.use))
        AppNote(trn('use.needed', listed.length, {'server': widget.server})),
      Semantics(
        liveRegion: true,
        child: Text(
          identical(widget.used, listed)
              ? trn('use.allUsed', listed.length)
              : tr('use.some', {'used': usedIds.length, 'total': listed.length}),
          key: const ValueKey('inuse-count'),
          style: look.text(weight: FontWeight.w700),
        ),
      ),
      TextBox(
        key: const ValueKey('inuse-search'),
        app: true,
        value: _query,
        placeholder: tr('picker.search'),
        semanticLabel: tr('picker.search'),
        onChanged: (v) => setState(() => _query = v),
      ),
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [
          AppButton(
            key: const ValueKey('inuse-all'),
            label: tr('use.all'),
            onPressed: () => widget.onChange((_) => const ModelUse.all()),
          ),
          AppButton(
            key: const ValueKey('inuse-none'),
            label: tr('use.none'),
            onPressed: () => widget.onChange((_) => const ModelUse.selected()),
          ),
        ],
      ),
      if (rows.isEmpty)
        Text(tr('picker.none', {'query': _query}), style: look.text(color: look.muted)),
    ];
    return CustomScrollView(
      key: const ValueKey('inuse-list'),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      slivers: [
        SliverToBoxAdapter(child: Gapped(gap: 12, children: head)),
        const SliverToBoxAdapter(child: SizedBox(height: 8)),
        SliverList.builder(
          itemCount: rows.length,
          itemBuilder: (context, i) => switch (rows[i]) {
            final GroupRow row => _group(look, row, open),
            final ModelRow row => _model(look, row),
          },
        ),
        const SliverToBoxAdapter(child: SizedBox(height: 24)),
      ],
    );
  }

  Widget _group(DemoLook look, GroupRow row, Set<String> open) {
    final name = row.group.isEmpty ? tr('use.other') : row.group;
    final count = tr('use.count', {'used': row.used, 'total': row.total});
    final content = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
      child: Row(
        children: [
          SizedBox(
            width: 24,
            child: row.heading
                ? null
                : Icon(row.open ? Icons.expand_more : Icons.chevron_right, size: 20),
          ),
          const SizedBox(width: 4),
          Expanded(
            child: Text(name, style: look.text(weight: FontWeight.w700)),
          ),
          const SizedBox(width: 8),
          Text(
            count,
            style: look.text(size: 14, color: row.used > 0 ? look.accentStrong : look.muted),
          ),
        ],
      ),
    );
    void toggle() => setState(() {
      final next = {...open};
      if (!next.remove(row.group)) next.add(row.group);
      _open = next;
    });
    return _line(
      look,
      key: ValueKey('inuse-group-${row.group}'),
      child: Row(
        children: [
          Expanded(
            // A control of its own beside the switch, for a screen reader too.
            child: row.heading
                ? Semantics(container: true, header: true, child: content)
                : Semantics(
                    container: true,
                    button: true,
                    expanded: row.open,
                    child: InkWell(
                      key: ValueKey('inuse-open-${row.group}'),
                      onTap: toggle,
                      child: content,
                    ),
                  ),
          ),
          if (row.switchable)
            AppSwitch(
              key: ValueKey('use-group-${row.group}'),
              value: row.on,
              semanticLabel: '${tr('use.group', {'group': name})} ($count)',
              onChanged: (v) => _change((s) => withGroup(s, row.group, v)),
            ),
        ],
      ),
    );
  }

  /// Why a model named in the form is always in use.
  String get _namedWords => tr(widget.pinned ? 'use.pinned' : 'use.named');

  Widget _model(DemoLook look, ModelRow row) {
    final model = row.model;
    final label = model.named
        ? '${tr('use.model', {'model': model.id})} ($_namedWords)'
        : tr('use.model', {'model': model.id});
    final void Function(bool)? set = model.named
        ? null
        : (v) => _change((s) => withModel(s, model.id, v, widget.listed));
    final toggle = set == null ? null : () => set(!row.used);
    return _line(
      look,
      key: ValueKey('inuse-model-${model.id}'),
      // The whole row switches, and a screen reader meets one control: the switch, named.
      child: Semantics(
        container: true,
        toggled: row.used,
        enabled: set != null,
        label: label,
        onTap: toggle,
        excludeSemantics: true,
        child: InkWell(
          onTap: toggle,
          // The keyboard's focus is the switch's.
          canRequestFocus: false,
          child: Padding(
            padding: const EdgeInsetsDirectional.only(start: 32),
            child: Row(
              children: [
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(_shortName(model), style: look.text(size: 15)),
                        if (model.named)
                          Text(_namedWords, style: look.text(size: 13, color: look.muted)),
                      ],
                    ),
                  ),
                ),
                AppSwitch(
                  key: ValueKey('use-model-${model.id}'),
                  value: row.used,
                  semanticLabel: label,
                  onChanged: set,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _line(DemoLook look, {required Key key, required Widget child}) => Container(
    key: key,
    constraints: const BoxConstraints(minHeight: 48),
    decoration: BoxDecoration(
      border: Border(bottom: BorderSide(color: look.border)),
    ),
    child: Material(type: MaterialType.transparency, child: child),
  );
}

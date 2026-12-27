// Which of a server's listed models the app may use - the web app's `models/in-use.ts` and the
// `ModelUse` of its `providers/servers.ts`, the same rules and names. A server may list thousands
// (a gateway: every provider it knows of), most of which it cannot serve, so the person says what
// is used and everything that offers or picks a model takes only that (`app/listings.dart` applies
// it where the listings come from). Nothing is guessed from a name and nothing is learnt from a
// refusal. Pure.

import 'package:dudko_agent/dudko_agent.dart';

import '../app/model_lists.dart' show tierPicksOf;

/// A listing longer than this is not picked from blindly: until the person chooses, only the models
/// they picked themselves are used. A computer's own server (Ollama, LM Studio) lists far fewer.
const longListing = 200;

/// The most entries of each of a selection's lists (the web's `MAX_USE_ENTRIES`).
const _maxEntries = 5000;

/// A server's choice (`ServerEntry.models`): all it lists, or a selection - whole [groups] less
/// [except], and single [models].
class ModelUse {
  const ModelUse.all() : all = true, groups = const [], models = const [], except = const [];
  const ModelUse.selected({this.groups = const [], this.models = const [], this.except = const []})
    : all = false;

  final bool all;
  final List<String> groups;
  final List<String> models;
  final List<String> except;

  /// The web's stored shape.
  Map<String, Object?> toJson() => all
      ? {'use': 'all'}
      : {'use': 'selected', 'groups': groups, 'models': models, 'except': except};

  /// A stored choice, checked (`parseModelUse`); anything else reads as nothing chosen.
  static ModelUse? parse(Object? value) {
    if (value is! Map) return null;
    if (value['use'] == 'all') return const ModelUse.all();
    if (value['use'] != 'selected') return null;
    List<String> texts(Object? list) => list is List
        ? {
            for (final x in list)
              if (x is String && x.length <= 200) x,
          }.take(_maxEntries).toList()
        : const [];
    return ModelUse.selected(
      groups: texts(value['groups']),
      models: [
        for (final x in texts(value['models']))
          if (x.isNotEmpty) x,
      ],
      except: [
        for (final x in texts(value['except']))
          if (x.isNotEmpty) x,
      ],
    );
  }
}

/// The group of a model: its id's text before the first "/", '' for an id without one.
String groupOfId(String id) {
  final slash = id.indexOf('/');
  return slash > 0 ? id.substring(0, slash) : '';
}

/// Whether nothing was chosen of a listing too long to be used without a choice.
bool needsChoice(List<ModelInfo> listed, ModelUse? use) =>
    use == null && listed.length > longListing;

/// Whether a selection has a model switched on.
bool Function(String id) switchedOn(ModelUse selection) {
  final groups = selection.groups.toSet();
  final models = selection.models.toSet();
  final except = selection.except.toSet();
  return (id) => groups.contains(groupOfId(id)) ? !except.contains(id) : models.contains(id);
}

/// The models of a listing that are in use: the listing itself (the very list) with all of them,
/// else the selection's - and with nothing chosen of a long listing, only the person's own picks
/// ([hand]). A model named in the server's form is a pick of the person's: always in use.
List<ModelInfo> usedModels(List<ModelInfo> listed, ModelUse? use, Set<String> hand) {
  if ((use?.all ?? false) || (use == null && listed.length <= longListing)) return listed;
  final on = use != null ? switchedOn(use) : hand.contains;
  return [
    for (final m in listed)
      if (m.named || on(m.id)) m,
  ];
}

/// The selection a change starts from: what is switched on now. With all of them in use that is
/// every group the server lists; with nothing chosen of a long listing, the person's own picks.
ModelUse selectionOf(List<ModelInfo> listed, ModelUse? use, Set<String> hand) {
  if (use != null && !use.all) return use;
  if (use != null || listed.length <= longListing) {
    return ModelUse.selected(groups: {for (final m in listed) groupOfId(m.id)}.toList());
  }
  return ModelUse.selected(
    models: [
      for (final m in listed)
        if (hand.contains(m.id)) m.id,
    ],
  );
}

/// A whole group switched on or off (what was switched in it one by one is forgotten).
ModelUse withGroup(ModelUse selection, String group, bool on) => ModelUse.selected(
  groups: on
      ? {...selection.groups, group}.toList()
      : [
          for (final g in selection.groups)
            if (g != group) g,
        ],
  models: [
    for (final id in selection.models)
      if (groupOfId(id) != group) id,
  ],
  except: [
    for (final id in selection.except)
      if (groupOfId(id) != group) id,
  ],
);

/// One model switched on or off. In a group that is on, the group stays on (new models of it keep
/// coming in) until every one it lists is off.
ModelUse withModel(ModelUse selection, String id, bool on, List<ModelInfo> listed) {
  final group = groupOfId(id);
  if (!selection.groups.contains(group)) {
    return ModelUse.selected(
      groups: selection.groups,
      models: [
        for (final m in selection.models)
          if (m != id) m,
        if (on) id,
      ],
      except: selection.except,
    );
  }
  final except = selection.except.toSet();
  if (on) {
    except.remove(id);
  } else {
    except.add(id);
  }
  if (!on && listed.every((m) => groupOfId(m.id) != group || except.contains(m.id))) {
    return withGroup(selection, group, false);
  }
  return ModelUse.selected(
    groups: selection.groups,
    models: selection.models,
    except: except.toList(),
  );
}

typedef ModelGroup = ({String group, List<ModelInfo> models});

/// The listing by group, groups by name (the ids without one last), models as listed.
List<ModelGroup> groupModels(List<ModelInfo> listed) {
  final groups = <String, List<ModelInfo>>{};
  for (final m in listed) {
    (groups[groupOfId(m.id)] ??= []).add(m);
  }
  return [for (final e in groups.entries) (group: e.key, models: e.value)]..sort((a, b) {
    if (a.group.isEmpty != b.group.isEmpty) return a.group.isEmpty ? 1 : -1;
    return localeCompare(a.group, b.group);
  });
}

/// Separators a person types or leaves out: spaces, dashes, underscores, dots, colons, slashes,
/// `@` (the web's `models/model-search.ts`).
final _separator = RegExp(r'[\s\-_.:/@]');

/// The text without its separators, in lower case (`gpt 5`, `GPT-5` and `gpt5` are the same).
String foldedName(String text) => text.replaceAll(_separator, '').toLowerCase();

/// The query's words, each folded.
List<String> queryWords(String query) => [
  for (final w in query.trim().split(RegExp(r'\s+')))
    if (foldedName(w).isNotEmpty) foldedName(w),
];

/// A row of the choice screen: a group, or a model under an open one.
sealed class ChoiceRow {
  const ChoiceRow();
}

class GroupRow extends ChoiceRow {
  const GroupRow({
    required this.group,
    required this.total,
    required this.used,
    required this.on,
    required this.open,
    required this.heading,
    required this.switchable,
  });
  final String group;
  final int total;
  final int used;

  /// The group is switched on (its new models are taken in).
  final bool on;

  /// Its models are listed below it.
  final bool open;

  /// A search shows it as a heading of the matches: nothing to open or close.
  final bool heading;

  /// Every model of it is what is listed: its switch is offered.
  final bool switchable;
}

class ModelRow extends ChoiceRow {
  const ModelRow(this.model, {required this.used});
  final ModelInfo model;
  final bool used;
}

/// The rows of the choice screen (`choiceRows`): each group, and the models of the ones that are
/// open. A search shows the groups it names as they are, closed until opened (hundreds of rows
/// would hide the next group), and under every other group the models that match.
List<ChoiceRow> choiceRows({
  required List<ModelGroup> groups,
  required Set<String> used,
  required bool Function(String group) on,
  required Set<String> open,
  required String query,
}) {
  final words = queryWords(query);
  final rows = <ChoiceRow>[];
  for (final (:group, :models) in groups) {
    final name = foldedName(group);
    final named = words.isNotEmpty && group.isNotEmpty && words.every(name.contains);
    final heading = words.isNotEmpty && !named;
    final shown = !heading
        ? models
        : [
            for (final m in models)
              if (words.every(
                (w) => foldedName(m.id).contains(w) || foldedName(m.label).contains(w),
              ))
                m,
          ];
    if (shown.isEmpty) continue;
    final opened = heading || open.contains(group);
    rows.add(
      GroupRow(
        group: group,
        total: models.length,
        used: models.where((m) => used.contains(m.id)).length,
        on: on(group),
        open: opened,
        heading: heading,
        switchable: shown.length == models.length,
      ),
    );
    if (opened) {
      for (final model in shown) {
        rows.add(ModelRow(model, used: used.contains(model.id)));
      }
    }
  }
  return rows;
}

/// Why a server's models have to be chosen: `unchosen` - nothing was chosen of a long listing;
/// `noChat` - what is switched on cannot chat, though the server lists models that can.
enum ChoiceProblem { unchosen, noChat }

/// [listed]: everything the server lists; [used]: the ones in use of it ([usedModels]).
ChoiceProblem? choiceProblem(
  String provider,
  List<ModelInfo> listed,
  List<ModelInfo> used,
  ModelUse? use,
) {
  if (!isServerProvider(provider)) return null;
  if (needsChoice(listed, use)) return ChoiceProblem.unchosen;
  return !identical(used, listed) &&
          tierPicksOf(provider, used) == null &&
          tierPicksOf(provider, listed) != null
      ? ChoiceProblem.noChat
      : null;
}

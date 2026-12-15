// The model menu - the port of the app's `models/quick.ts`: Auto, Auto across providers (with
// more than one provider), each provider's models in a section of its own, "All models…". The
// rows before the UI's words: a host draws them. Pure.

import '../providers/model_info.dart';
import 'classify.dart';
import 'data.g.dart' as data;
import 'families.dart';
import 'order.dart';
import 'rank.dart';
import 'roles.dart';

/// How many models the menu lists before "All models…", with one provider.
const int quickLimit = data.quickLimit;

/// ... and per provider, with several.
const int quickLimitEach = data.quickLimitEach;

/// The picks a run uses (`effectivePicks`): the one chosen model's, or Auto's.
({RolePicks? picks, RoleModel? single}) effectivePicks(RolePicks? auto, RolePicks? single) {
  final one = auto != null ? single : null;
  return (
    picks: one ?? auto,
    single: one == null ? null : (provider: one.smart.provider, id: one.smart.model.id),
  );
}

/// A row's model and the roles it has in the picks in use.
typedef QuickModel = ({ModelInfo model, List<String> tiers});

const _tierOrder = ['smart', 'medium', 'cheap', 'premium'];

num Function(ModelInfo, ModelInfo) _byRelease(String provider) {
  if (ownModels(provider)) return (_, _) => 0;
  final seen = <String, Classified>{};
  Classified of(ModelInfo m) => seen[m.id] ??= classify(provider, m);
  return (a, b) {
    final x = of(a), y = of(b);
    if (x.kind == null || y.kind == null) {
      return (y.kind != null ? 1 : 0) - (x.kind != null ? 1 : 0);
    }
    return or(
      compareVersions(y.version, x.version),
      () => or(
        (x.preview ? 1 : 0) - (y.preview ? 1 : 0),
        () => or(
          _tierOrder.indexOf(x.kind!) - _tierOrder.indexOf(y.kind!),
          () => x.priority - y.priority,
        ),
      ),
    );
  };
}

/// One provider's rows of the menu (`quickModels`): its models in the picks, then the chosen one,
/// then the others that can run the agent, newest first; [limit] rows; `more` what is left.
({List<QuickModel> models, int more}) quickModels(
  String provider,
  RolePicks? picks,
  List<ModelInfo> eligible,
  RoleModel? chosen, [
  int limit = quickLimit,
]) {
  final out = <QuickModel>[];
  if (picks != null) {
    for (final tier in tiers) {
      final pick = picks[tier];
      if (pick.provider != provider || !eligible.any((m) => m.id == pick.model.id)) continue;
      final have = out.where((q) => q.model.id == pick.model.id).firstOrNull;
      if (have != null) {
        have.tiers.add(tier);
      } else {
        out.add((model: pick.model, tiers: [tier]));
      }
    }
  }
  Set<String> listed() => {for (final q in out) q.model.id};
  final own = chosen?.provider == provider
      ? eligible.where((m) => m.id == chosen!.id).firstOrNull
      : null;
  if (own != null && !listed().contains(own.id)) out.add((model: own, tiers: []));
  final release = _byRelease(provider);
  final have = listed();
  final rest = sortedStable(
    eligible.where((m) => !have.contains(m.id)),
    (a, b) => or((b.created ?? 0) - (a.created ?? 0), () => release(a, b)),
  );
  final room = limit - out.length < 0 ? 0 : limit - out.length;
  return (
    models: [...out, for (final m in rest.take(room)) (model: m, tiers: <String>[])],
    more: rest.length - room < 0 ? 0 : rest.length - room,
  );
}

/// The menu's ids (`QUICK`).
abstract final class Quick {
  static const auto = 'model:';
  static const across = 'auto:across';
  static const model = 'model:';
  static const all = 'all';
  static const showAll = 'show-all';
  static const search = 'search';
}

String quickModelId(RoleModel? choice) =>
    choice == null ? Quick.auto : '${Quick.model}${choice.provider}|${choice.id}';

/// What a row of the menu stands for (`parseQuickId`): `kind` one of `auto`, `across`, `all`,
/// `showAll`, `search`, `model` (with [choice]); null for an id the menu did not make.
({String kind, RoleModel? choice})? parseQuickId(String id) {
  if (id == Quick.all) return (kind: 'all', choice: null);
  if (id == Quick.showAll) return (kind: 'showAll', choice: null);
  if (id == Quick.search) return (kind: 'search', choice: null);
  if (id == Quick.across) return (kind: 'across', choice: null);
  if (id == Quick.auto) return (kind: 'auto', choice: null);
  if (!id.startsWith(Quick.model)) return null;
  final rest = id.substring(Quick.model.length);
  final bar = rest.indexOf('|');
  if (bar <= 0) return null;
  final provider = rest.substring(0, bar);
  final model = rest.substring(bar + 1);
  return isProviderId(provider) && model.isNotEmpty
      ? (kind: 'model', choice: (provider: provider, id: model))
      : null;
}

/// One row of the menu (`MenuRow`): `kind` `auto`, `across`, `model` or `all`.
typedef MenuRow = ({
  String id,
  String kind,
  String? provider,
  ModelInfo? model,
  List<String>? tiers,
});

/// The menu (`menuRows`): Auto, Auto across providers (with more than one provider - and, for a
/// host, only when [across] is offered), each provider's section in the order given, "All models…".
List<MenuRow> menuRows({
  required List<({String provider, List<ModelInfo> eligible})> providers,
  required RolePicks? picks,
  RoleModel? chosen,
  bool across = true,
}) {
  final several = providers.length > 1;
  final rows = <MenuRow>[(id: Quick.auto, kind: 'auto', provider: null, model: null, tiers: null)];
  if (several && across) {
    rows.add((id: Quick.across, kind: 'across', provider: null, model: null, tiers: null));
  }
  for (final p in providers) {
    final q = quickModels(
      p.provider,
      picks,
      p.eligible,
      chosen,
      several ? quickLimitEach : quickLimit,
    );
    for (final m in q.models) {
      rows.add((
        id: quickModelId((provider: p.provider, id: m.model.id)),
        kind: 'model',
        provider: p.provider,
        model: m.model,
        tiers: m.tiers,
      ));
    }
  }
  rows.add((id: Quick.all, kind: 'all', provider: null, model: null, tiers: null));
  return rows;
}

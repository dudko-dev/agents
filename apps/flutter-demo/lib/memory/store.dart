// The assistant's notes on this device (apps/app's `memory/store.ts`): one sembast store of the
// demo's database, one record per note. Every change is ONE transaction that reads what is
// stored, checks the change against it (`checkFact`: the caps, a note kept twice) and writes - so
// two saves at the same moment cannot both take the last place, or keep one note twice. What is
// read back is checked again (`factOf`): a record is somebody's bytes.

import 'package:flutter/foundation.dart';
import 'package:sembast/sembast.dart';

import 'facts.dart';

/// What a change did: the note as kept (and the one before, for an edit), or why not.
class FactResult {
  const FactResult.ok(Fact this.fact, {this.before}) : problem = null, secret = null, same = null;
  const FactResult.refused(FactProblem this.problem, {this.secret, this.same})
    : fact = null,
      before = null;
  final Fact? fact;
  final Fact? before;
  final FactProblem? problem;
  final String? secret;
  final Fact? same;
  bool get ok => problem == null;
}

/// A stored record as a note - or nothing.
Fact? factOf(Object? value) {
  if (value is! Map) return null;
  final id = value['id'];
  final text = value['text'];
  final at = value['at'];
  final edited = value['edited'];
  if (id is! String || !factIdPattern.hasMatch(id)) return null;
  if (text is! String || at is! int || at < 0) return null;
  final clean = cleanFact(text);
  if (clean.isEmpty || clean.runes.length > memoryLimits.maxChars) return null;
  return Fact(
    id: id,
    text: clean,
    at: at,
    edited: edited is int && edited >= 0 ? edited : null,
    by: value['by'] == 'person' ? FactBy.person : FactBy.assistant,
  );
}

/// The notes of a list of records, at most the cap (the oldest kept).
List<Fact> _factsOf(Iterable<Object?> values) {
  final seen = <String>{};
  final out = <Fact>[];
  for (final v in values) {
    final f = factOf(v);
    if (f == null || !seen.add(f.id)) continue;
    out.add(f);
  }
  out.sort((a, b) => a.at.compareTo(b.at));
  return out.take(memoryLimits.maxFacts).toList();
}

typedef _Plan<T> = ({List<Fact> put, List<String> remove, T result}) Function(List<Fact> facts);

class FactsStore extends ChangeNotifier {
  FactsStore(this._db, {int Function()? now})
    : _now = now ?? (() => DateTime.now().millisecondsSinceEpoch);

  final Database _db;
  final int Function() _now;
  static final _store = StoreRef<String, Object?>('memory_facts');

  List<Fact> _facts = const [];
  bool _loaded = false;
  Future<void>? _loading;

  /// Bumped with every change after the first read (what the agent is built again on).
  int rev = 0;

  bool get loaded => _loaded;

  /// The notes as last read, oldest first.
  List<Fact> list() => [..._facts];

  /// Newest first (Settings).
  List<Fact> get newest => newestFirst(_facts);

  void _publish(List<Fact> facts) {
    _facts = facts;
    if (_loaded) rev += 1;
    _loaded = true;
    notifyListeners();
  }

  Future<void> load() => _loading ??= reload();

  Future<void> reload() async {
    final records = await _store.find(_db);
    _publish(_factsOf(records.map((r) => r.value)));
  }

  Future<T> _change<T>(_Plan<T> plan) async {
    await load();
    final (:result, :facts, :changed) = await _db.transaction((t) async {
      final stored = _factsOf((await _store.find(t)).map((r) => r.value));
      final p = plan(stored);
      for (final id in p.remove) {
        await _store.record(id).delete(t);
      }
      for (final f in p.put) {
        await _store.record(f.id).put(t, f.toJson());
      }
      final changed = p.put.isNotEmpty || p.remove.isNotEmpty;
      final after = [
        for (final f in stored)
          if (!p.remove.contains(f.id) && !p.put.any((x) => x.id == f.id)) f,
        ...p.put,
      ]..sort((a, b) => a.at.compareTo(b.at));
      return (result: p.result, facts: after, changed: changed);
    });
    if (changed || facts.length != _facts.length) _publish(facts);
    return result;
  }

  ({List<Fact> put, List<String> remove, FactResult result}) _checked(
    FactCheck check,
    Fact Function(String text) make, [
    Fact? before,
  ]) {
    if (check.ok) {
      final fact = make(check.text!);
      return (put: [fact], remove: const [], result: FactResult.ok(fact, before: before));
    }
    return (
      put: const [],
      remove: const [],
      result: FactResult.refused(check.problem!, secret: check.secret, same: check.same),
    );
  }

  /// Keep a new note (the assistant's tool or the person's Add).
  Future<FactResult> add(String text, FactBy by) => _change((facts) {
    final at = _now();
    return _checked(checkFact(text, facts), (t) => Fact(id: newFactId(), text: t, at: at, by: by));
  });

  /// Change a note's text (Settings' Edit, the tool's `replaces`, the Undo of a change).
  Future<FactResult> update(String id, String text) => _change((facts) {
    final before = facts.where((f) => f.id == id).firstOrNull;
    if (before == null) {
      return (
        put: const [],
        remove: const [],
        result: const FactResult.refused(FactProblem.missing),
      );
    }
    final check = checkFact(text, facts, replacing: id);
    if ((!check.ok && check.problem == FactProblem.duplicate && check.same?.id == id) ||
        (check.ok && check.text == before.text)) {
      return (put: const [], remove: const [], result: FactResult.ok(before, before: before));
    }
    return _checked(check, (t) => before.copyWith(text: t, edited: _now()), before);
  });

  /// Put a note back as it was (the Undo of a forget): its id and time kept when the id is free,
  /// checked like any new one - so a note kept since, or a full memory, says so.
  Future<FactResult> putBack({
    String? id,
    required String text,
    int? at,
    FactBy by = FactBy.assistant,
  }) => _change((facts) {
    final keep = id != null && factIdPattern.hasMatch(id) && !facts.any((f) => f.id == id);
    final now = _now();
    final when = at != null && at >= 0 ? (at < now ? at : now) : now;
    return _checked(
      checkFact(text, facts),
      (t) => Fact(id: keep ? id : newFactId(), text: t, at: when, by: by),
    );
  });

  /// Forget one note. Returns it, or null when it was not there.
  Future<Fact?> remove(String id) => _change((facts) {
    final fact = facts.where((f) => f.id == id).firstOrNull;
    return fact == null
        ? (put: const <Fact>[], remove: const <String>[], result: null)
        : (put: const <Fact>[], remove: [id], result: fact);
  });

  /// "Forget everything": every note. Returns how many there were.
  Future<int> clear() => _change(
    (facts) => (put: const <Fact>[], remove: [for (final f in facts) f.id], result: facts.length),
  );
}

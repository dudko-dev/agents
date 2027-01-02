// Undoing what a background task did (`createTaskBoard(undo: true)`): the journal of its changes
// and the words of the answer - the port of `task-undo-shared.ts`, which both TypeScript cores
// share.
//
// A SECURITY BOUNDARY. A task's changes are put back in the reverse order, and only its own:
//
//  - a tool says BEFORE a call whether it can be undone (`withUndo`), and saves what that takes
//    before it changes anything (`ToolUndo.record`). A call of any other tool that may change
//    something is counted as one that cannot be undone;
//  - a change that was not made is not undone, and one that may not have been made is told of as
//    that and never acted on (`UndoRecord.settle`);
//  - changes of one file by one task, with nothing written in between, are one change: back to
//    before the first, compared with what the last left, so a later one needs no more room;
//  - what is there now is compared with what the task left. Changed since, by the person or by
//    another task: left as it is, and said. What looks as before only because a later task changed
//    it is judged again once that task is undone;
//  - the saved versions live in memory only, limited in size, number and time. They are in no
//    event, log, checkpoint or answer: a report has names and counts;
//  - nothing is undone twice, a step that fails does not hold up the others, and once an undo has
//    begun the task can change nothing more.
//
// `test/task_undo_test.dart` has a test per guard ("guard: ...").

import 'dart:async';
import 'dart:math' as math;

import '../abort.dart';
import '../decision.dart';
import '../json.dart';
import '../tools/approval.dart';
import '../tools/tool.dart';
import 'decide.dart';

/// What is known of the workspace a file is in, for one that two keys may both stand for (a file
/// reached through two objects). A part that cannot be known is left null.
class UndoWorkspace {
  const UndoWorkspace({this.backend, this.namespace});

  /// The store that holds it.
  final String? backend;

  /// What is put before a path there.
  final String? namespace;
}

/// What a change was made to. The name may be a model's (a file's path): text to show, as data.
class TaskUndoItem {
  const TaskUndoItem({required this.kind, required this.name, this.key, this.workspace});

  /// `'file'` | `'lesson'` | `'setting'` | `'action'` | `'other'`
  final String kind;
  final String name;

  /// Which thing it is, where two may go by one [name] (an action run with another input); the
  /// name itself by default. Never shown: no report, plan, event or answer has it.
  final String? key;

  /// Set by the file tools. Two things of one [kind] and [name] that have it, in workspaces that
  /// may be one, are told as one where something of them is put back and something is not. Without
  /// it a thing is told apart by its [key] alone. Never shown.
  final UndoWorkspace? workspace;

  Map<String, Object?> toJson() => {'kind': kind, 'name': name};
}

/// What came of putting one change back. [already]: it is as it was before the task, nothing to
/// do; [changed]: something else changed it since, left as it is; [unavailable]: its place is gone.
enum UndoOutcome { undone, already, changed, unavailable }

/// A thing, or a change of it as it would be recorded.
class UndoSubject extends TaskUndoItem {
  const UndoSubject({
    required super.kind,
    required super.name,
    super.key,
    super.workspace,
    this.inverse,
    this.join,
  });

  /// The tool whose work the way back does, where the rules may treat it apart (a file that was
  /// made is deleted again): an undo needs its consent too, and one the rules refuse is not offered.
  final String? inverse;

  /// This change taken together with [earlier], the task's last one of the same thing, where nothing
  /// came between the two: one way back, from before the earlier one to after this one. Null: it
  /// does not go on from it. Only asked, so it changes nothing.
  final UndoableChange? Function(UndoableChange earlier)? join;
}

/// A change a tool is about to make, with the way back.
class UndoableChange extends UndoSubject {
  const UndoableChange({
    required super.kind,
    required super.name,
    super.key,
    super.workspace,
    super.inverse,
    super.join,
    required this.size,
    required this.undo,
    this.under,
  });

  /// Characters held to undo it (the version before).
  final int size;

  /// The tool whose consent this change needed, where it is not the call's own (a program's write
  /// of a file): an undo of it needs that consent too.
  final String? under;

  /// Compare what is there now with what this change left, and put the version before back. Only
  /// when they are the same: anything else is [UndoOutcome.changed]. [gaveUp]: aborted when the
  /// undo stops waiting for it. One still waiting for another change of the thing to end is then
  /// not made; one at work goes on, and the next undo asks after it.
  final FutureOr<UndoOutcome> Function(AbortSignal gaveUp) undo;
}

/// How a recorded change came out. [unknown]: it may have taken effect - told as that, never
/// undone.
enum UndoMade { made, notMade, unknown }

/// What a tool says of a change it has recorded, once it knows.
abstract interface class UndoRecord {
  /// The first word counts. Without one: made when the call ends well, not known when it fails.
  void settle(UndoMade how);
}

/// Whether saved versions of this many characters fit now.
abstract interface class UndoRoom {
  /// [of]: what they are the way back of - the same kind and name (or key) as the change that will
  /// be recorded. A thing with a version that was let go takes no more, a change that goes on from
  /// the last one is judged by what the two hold together, and one whose [UndoSubject.inverse] the
  /// run's rules refuse cannot be undone.
  bool fits(int size, UndoSubject of);
}

/// What a tool marked with [withUndo] reports its changes to (`toolUndoOf(options)`).
abstract interface class ToolUndo implements UndoRoom {
  /// Tell of one change, BEFORE it is made. A [TaskUndoItem] that is no [UndoableChange], or one
  /// that does not fit, is counted as one that cannot be undone. [told]: a person allowed the
  /// change having been told that it can be undone - then one that no longer fits throws, and
  /// nothing must be done. Say how the write went with what comes back.
  UndoRecord record(TaskUndoItem change, [bool? told]);
}

/// Is a call with this input one that can be undone? Asked before it is made, and before consent.
typedef UndoCheck = FutureOr<bool> Function(Object? input, UndoRoom room);

/// Mark a tool whose calls can be undone. It promises to [ToolUndo.record] every change it makes:
/// what it does not record is taken as not done. Returns the tool.
T withUndo<T extends AgentTool>(T tool, UndoCheck check) => tool..undoCheck = check;

UndoCheck? undoCheckOf(AgentTool? tool) {
  final check = tool?.undoCheck;
  return check is UndoCheck ? check : null;
}

class TaskUndoOptions {
  const TaskUndoOptions({
    this.maxTaskChars = 8000000,
    this.maxChars = 24000000,
    this.maxChanges = 200,
    this.maxAgeMs = 24 * 60 * 60 * 1000,
    this.waitMs = 10000,
  });

  /// Characters of saved versions held for one task (default 8 000 000).
  final int maxTaskChars;

  /// The same for all tasks of the board (default 24 000 000).
  final int maxChars;

  /// Changes of one task that can be undone (default 200); later ones cannot.
  final int maxChanges;

  /// How long a saved version is held (ms, default 24 hours). An older one is let go of at the next
  /// use of the board.
  final int maxAgeMs;

  /// How long an undo waits for what is still going - a call of the task, another change of a
  /// thing, its own way back - before it says so (ms, default 10 000).
  final int waitMs;
}

/// What an undo of a task would do: for the host's consent card.
class TaskUndoPlan {
  TaskUndoPlan({
    required this.items,
    required this.tools,
    required this.irreversible,
    required this.lost,
    required this.denied,
    required this.partly,
    required this.upTo,
  });

  /// What it would try to put back, each once, the last changed first.
  final List<TaskUndoItem> items;

  /// The names of the tools that made those changes: for the consent rules, never for a model.
  final List<String> tools;

  /// What cannot be undone, by tool.
  final List<TaskUndoIrreversible> irreversible;

  /// Changes whose saved version was not kept (too large, too many) or is no longer (too old).
  final List<TaskUndoItem> lost;

  /// Things the rules do not let it put back.
  final List<TaskUndoItem> denied;

  /// What it would put back only in part: something of it stays, as the rules refuse what it takes
  /// or its earlier version is not kept. In none of the other lists. A card says "only in part" of
  /// these.
  final List<TaskUndoItem> partly;

  /// How far the journal had got: an undo given the plan takes back nothing newer.
  final int upTo;

  Map<String, Object?> toJson() => {
    'items': [for (final i in items) i.toJson()],
    'partly': [for (final i in partly) i.toJson()],
    'tools': [...tools],
    'irreversible': [for (final i in irreversible) i.toJson()],
    'lost': [for (final i in lost) i.toJson()],
    'denied': [for (final i in denied) i.toJson()],
    'upTo': upTo,
  };
}

class TaskUndoIrreversible {
  TaskUndoIrreversible({this.tool, this.calls = 0, this.unsure = 0});

  /// The tool, where it may be named (the rules of `TaskProgress.lastTool`).
  final String? tool;

  /// Calls that were made.
  int calls;

  /// Of these: failed or without an answer. They may have taken effect all the same.
  int unsure;

  Map<String, Object?> toJson() => compact({'tool': tool, 'calls': calls, 'unsure': unsure});
}

/// What an undo did. Built from what was found and done, by no model.
class TaskUndoReport {
  TaskUndoReport({
    this.undone = const [],
    this.already = const [],
    this.partly = const [],
    this.changed = const [],
    this.unavailable = const [],
    this.failed = const [],
    this.busy = const [],
    this.denied = const [],
    this.lost = const [],
    this.irreversible = const [],
    this.before = 0,
    this.askAgain = false,
  });

  /// Put back now.
  final List<TaskUndoItem> undone;

  /// As it was before the task already.
  final List<TaskUndoItem> already;

  /// Put back only in part: it is not as it was before the task, nor as the task left it.
  final List<TaskUndoItem> partly;

  /// Changed since by the person or another task: left as it is.
  final List<TaskUndoItem> changed;

  /// Its place is gone, or no longer takes the earlier value.
  final List<TaskUndoItem> unavailable;

  /// Putting it back failed; another undo tries again.
  final List<TaskUndoItem> failed;

  /// A call that changes it has not ended yet: not touched; another undo tries again.
  final List<TaskUndoItem> busy;

  /// Something of a [partly] thing was still being written: another undo in a moment may do more.
  final bool askAgain;

  /// The rules do not allow what it takes: not touched.
  final List<TaskUndoItem> denied;

  final List<TaskUndoItem> lost;

  final List<TaskUndoIrreversible> irreversible;

  /// Changes an earlier undo of this task had put back: not touched again.
  final int before;

  Map<String, Object?> toJson() {
    List<Object?> all(List<TaskUndoItem> items) => [for (final i in items) i.toJson()];
    return {
      'undone': all(undone),
      'already': all(already),
      'partly': all(partly),
      'changed': all(changed),
      'unavailable': all(unavailable),
      'failed': all(failed),
      'busy': all(busy),
      if (askAgain) 'askAgain': true,
      'denied': all(denied),
      'lost': all(lost),
      'irreversible': [for (final i in irreversible) i.toJson()],
      'before': before,
    };
  }
}

/// In `TaskInfo` once a task was undone: changes put back, and those that were not.
class TaskUndone {
  const TaskUndone({required this.undone, required this.left});

  final int undone;
  final int left;

  Map<String, Object?> toJson() => {'undone': undone, 'left': left};
}

/// What the tool wrapper uses of a task's journal; not part of the public surface.
abstract interface class TaskUndoJournal implements UndoRoom {
  /// [denies]: the tools the run's rules refuse - a way back that takes one of them is none.
  @override
  bool fits(int size, UndoSubject of, [bool Function(String tool)? denies]);

  /// A call that may change something is about to run. [declared]: it tells of what it changes (a
  /// tool marked with [withUndo], a change of the app with a way back). Throws once an undo of the
  /// task has begun.
  ToolUndoCall begin(String tool, bool declared, [bool told = false]);
}

/// How a call ended. [nothing]: it turned out to change nothing.
enum UndoCallEnd { done, failed, nothing }

abstract interface class ToolUndoCall implements ToolUndo {
  /// The call is over: what it did not say of a change is taken from [how]. A call whose end is
  /// never told may have taken effect.
  void end(UndoCallEnd how);
}

/// The saved version a person was told of can no longer be kept: the change is not made.
class UndoNotKeptError extends NamedError {
  @override
  String get name => 'UndoNotKeptError';
  @override
  String get message =>
      'Nothing was done: the change was allowed as one that can be undone, and it no longer can be. Call the tool again to have it decided anew.';
}

/// A change gave up waiting for its turn, or an undo for its way back.
class UndoStillBusyError extends NamedError {
  @override
  String get name => 'UndoStillBusyError';
  @override
  String get message => 'Another change of it has not ended yet: ask again in a moment.';
}

/// One change of a thing, in its place among the others of it.
class _Turn {
  _Turn(this.recorded);
  final bool recorded;

  /// Completed when it may go.
  final may = Completer<void>();
}

/// Changes of one thing, one after the other where one of them is recorded: a recorded one (a
/// task's change, or an undo) waits for every change of the thing before it, and any other waits for
/// a recorded one that has its turn. Where nothing is recorded - no board with undo - nothing waits
/// for anything.
class RecordedTurns {
  final _queues = <String, List<_Turn>>{};

  /// [change] in its turn. One that [stop] aborts while it waits leaves at once with the signal's
  /// reason: it is never made, and nobody waits behind it. What nobody records is never held behind
  /// a recorded one still waiting for its turn: it goes before that one, which waits for it too.
  Future<T> run<T>(String key, bool recorded, Future<T> Function() change, [AbortSignal? stop]) {
    final queue = _queues[key] ??= [];
    // A recorded one that is first has its turn; any further on is still waiting for it.
    final waits = recorded ? queue.isNotEmpty : queue.isNotEmpty && queue.first.recorded;
    final turn = _Turn(recorded);
    final waiting = recorded ? -1 : queue.indexWhere((other) => other.recorded, 1);
    queue.insert(waiting < 0 ? queue.length : waiting, turn);
    final out = waits
        ? _turnOrStop(turn.may.future, stop).then((_) => change())
        : Future.sync(change);
    return out.whenComplete(() => _leave(key, turn));
  }

  /// [turn] is over. Those that may go now are told: the others up to the first recorded one, and
  /// that one once it is the first of all.
  void _leave(String key, _Turn turn) {
    final queue = _queues[key]!..remove(turn);
    if (queue.isEmpty) {
      _queues.remove(key);
      return;
    }
    for (final (i, next) in queue.indexed) {
      if (next.recorded && i > 0) return;
      if (!next.may.isCompleted) next.may.complete();
      if (next.recorded) return;
    }
  }
}

/// Until [turn] comes, unless [stop] aborts first: then its reason is thrown.
Future<void> _turnOrStop(Future<void> turn, AbortSignal? stop) async {
  if (stop == null) return turn;
  final stopped = Completer<void>();
  final forget = stop.addListener(() {
    if (!stopped.isCompleted) stopped.complete();
  });
  await Future.any([turn, stopped.future]);
  forget();
  stop.throwIfAborted();
}

/// Lost changes named; the others count under the last name.
const _lostNamed = 200;
const _maxTimerMs = 2147483647;

/// A call that changes something and has not ended: its tool is marked [withUndo], or it recorded.
class _OpenCall {
  final ended = Completer<void>();
}

/// A change as it was recorded, until it is let go.
class _Recorded {
  _Recorded(this.item, this.call);

  /// With its key.
  final TaskUndoItem item;

  /// The call that made it.
  final _OpenCall? call;

  /// The tool said how it came out, or its call ended.
  bool settled = false;

  String get id => _keyOf(item);
}

class _Change extends _Recorded {
  _Change(
    super.item,
    super.call, {
    required this.tools,
    required this.size,
    required this.at,
    required this.way,
    required this.replaced,
    required this.n,
    required this.order,
  });

  /// The tools whose consent an undo of it needs.
  final Set<String> tools;
  final int size;

  /// When the oldest version it holds was saved.
  final int at;

  /// The way back, dropped with the saved version.
  UndoableChange? way;

  /// The way back that was started and has not been heard of.
  ({Future<UndoOutcome> back, AbortController gaveUp})? running;

  /// The earlier change this one took the place of, until this one is known to be made.
  _Change? replaced;

  /// Its number among the changes of the task, from 1.
  final int n;

  /// The same among the changes of all tasks of the board.
  final int order;
}

class _Counts {
  int calls = 0;
  int unsure = 0;
}

class _Journal {
  /// In the order they were made: those that can still be undone.
  final changes = <_Change>[];

  /// Changes with no version kept, until it is known whether they were made.
  final awaiting = <_Recorded>{};
  final lost = <TaskUndoItem>[];

  /// Every thing with a version that is not kept, past the ones named too.
  final gone = <String>{};
  final fixed = <String, _Counts>{};
  final open = <_OpenCall>{};
  int chars = 0;

  /// Changes recorded in all: their numbers.
  int recorded = 0;

  /// Of these: not made, not known to be, or taken together with a later one.
  int voided = 0;

  /// Put back by the undos so far.
  int undone = 0;

  /// Found as before the task already: nothing to put back, and not counted as put back.
  int asBefore = 0;
  bool closed = false;

  /// Nothing is saved any more (`forget`).
  bool forgotten = false;

  /// The change being put back right now.
  _Change? putting;
  Future<TaskUndoReport>? going;
}

String _keyOf(TaskUndoItem i) => '${i.kind}\n${i.key ?? i.name}';
TaskUndoItem _keyed(TaskUndoItem i) =>
    TaskUndoItem(kind: i.kind, name: i.name, key: i.key, workspace: i.workspace);

/// As a report or a plan has them: without the key and the workspace.
List<TaskUndoItem> _shown(Iterable<TaskUndoItem> items) => [
  for (final i in items) TaskUndoItem(kind: i.kind, name: i.name),
];

/// Two parts of a workspace are the same wherever one of them is not known.
bool _mayBe(String? a, String? b) => a == null || b == null || a == b;

/// Whether two are told of as one where something of them is put back and something is not: one
/// identity, or one kind and name in workspaces that may be one. Nothing may be said to be as before
/// the task where part of it was left; two that cannot be one are each told of.
bool _toldAsOne(TaskUndoItem a, TaskUndoItem b) {
  if (_keyOf(a) == _keyOf(b)) return true;
  final x = a.workspace;
  final y = b.workspace;
  return a.kind == b.kind &&
      a.name == b.name &&
      x != null &&
      y != null &&
      _mayBe(x.backend, y.backend) &&
      _mayBe(x.namespace, y.namespace);
}

bool _among(Iterable<TaskUndoItem> items, TaskUndoItem item) =>
    items.any((other) => _toldAsOne(other, item));

/// Each once, by what is told as one.
List<TaskUndoItem> _onceTold(Iterable<TaskUndoItem> items) {
  final out = <TaskUndoItem>[];
  for (final item in items) {
    if (!_among(out, item)) out.add(item);
  }
  return out;
}

/// Each thing once.
List<TaskUndoItem> _once(Iterable<TaskUndoItem> items) {
  final seen = <String>{};
  return [
    for (final i in items)
      if (seen.add(_keyOf(i))) i,
  ];
}

/// The journals of a board's tasks and the room they share.
class UndoDesk {
  UndoDesk([TaskUndoOptions options = const TaskUndoOptions()])
    : _maxTaskChars = _limit('maxTaskChars', options.maxTaskChars),
      _maxChars = _limit('maxChars', options.maxChars),
      _maxChanges = _limit('maxChanges', options.maxChanges),
      _maxAgeMs = _limit('maxAgeMs', options.maxAgeMs),
      _waitMs = _limit('waitMs', options.waitMs);

  static int _limit(String name, int n) {
    if (n < 1) {
      throw ArgumentError('createTaskBoard: undo.$name must be a whole number, 1 or more, got: $n');
    }
    return n;
  }

  final int _maxTaskChars;
  final int _maxChars;
  final int _maxChanges;
  final int _maxAgeMs;
  final int _waitMs;

  final _journals = <String, _Journal>{};
  int _chars = 0;
  int _order = 0;

  /// There is no way back for [item]'s thing any more: it is named, once, and its other versions
  /// are let go, as they count against the limits.
  void _lose(_Journal j, TaskUndoItem item) {
    final id = _keyOf(item);
    final first = j.gone.add(id);
    for (final change in j.changes.where((c) => c.id == id).toList()) {
      _release(j, change);
    }
    if (!first) return;
    if (j.lost.length < _lostNamed) {
      j.lost.add(item);
    } else {
      j.lost[_lostNamed - 1] = const TaskUndoItem(kind: 'other', name: 'others');
    }
  }

  void _hold(_Journal j, _Change change, [int? at]) {
    j.changes.insert(at ?? j.changes.length, change);
    j.chars += change.size;
    _chars += change.size;
  }

  /// Let go of one saved version.
  void _release(_Journal j, _Change change) {
    if (!j.changes.remove(change)) return;
    j.chars -= change.size;
    _chars -= change.size;
    change.way = null;
    change.replaced = null;
  }

  /// Let go of a version for good and name it, unless it is just being put back.
  void _giveUp(_Journal j, _Change change) {
    _release(j, change);
    if (!identical(change, j.putting)) _lose(j, change.item);
  }

  /// Let go of the versions that are too old. Every entry into the desk calls it: a timer would
  /// keep a command-line program alive for as long as a version is held.
  void _sweep() {
    final oldest = DateTime.now().millisecondsSinceEpoch - _maxAgeMs;
    for (final j in _journals.values) {
      for (final change in j.changes.toList()) {
        if (change.at <= oldest) _giveUp(j, change);
      }
    }
  }

  /// How a change of this size would be kept: as it is, or taken together with the task's last one
  /// of the thing. Null: it does not fit.
  ({UndoableChange? joined, _Change? replaced, int size, List<String?> needs})? _place(
    _Journal j,
    int size,
    UndoSubject of,
  ) {
    _sweep();
    if (j.closed || j.forgotten || size < 0) return null;
    UndoableChange? joined;
    _Change? replaced;
    final id = _keyOf(of);
    // With a version of the thing that is not kept, no later one is a way back.
    if (j.gone.contains(id) || j.awaiting.any((r) => r.id == id)) return null;
    final join = of.join;
    if (join != null) {
      for (final last in j.changes.reversed) {
        if (last.id != id) continue;
        final way = last.way;
        if (last.settled && way != null) joined = join(way);
        if (joined != null) replaced = last;
        break;
      }
    }
    final holds = joined?.size ?? size;
    final freed = replaced?.size ?? 0;
    if (j.changes.length - (replaced == null ? 0 : 1) >= _maxChanges ||
        j.chars - freed + holds > _maxTaskChars ||
        _chars - freed + holds > _maxChars) {
      return null;
    }
    return (
      joined: joined,
      replaced: replaced,
      size: holds,
      needs: [(joined ?? of).inverse, ...?replaced?.tools],
    );
  }

  bool _fits(_Journal j, int size, UndoSubject of, bool Function(String tool)? denies) {
    final kept = _place(j, size, of);
    return kept != null &&
        !(denies != null && kept.needs.any((tool) => tool != null && denies(tool)));
  }

  /// Whether a later change of another task still holds this thing: what looks as before now may be
  /// that change's doing, and undoing it brings this one back. A setting and an action tell of this
  /// themselves.
  bool _changedLater(_Journal j, _Change change) =>
      change.item.kind != 'setting' &&
      change.item.kind != 'action' &&
      _journals.values.any(
        (other) =>
            !identical(other, j) &&
            other.changes.any((c) => c.order > change.order && _toldAsOne(c.item, change.item)),
      );

  /// The changes the rules do not let it put back: one that takes a refused tool, and every
  /// earlier one of its thing, which can only be reached through it. Later ones go back.
  Set<_Change> _refusedIn(_Journal j, bool Function(String tool)? denies) {
    final refused = <_Change>{};
    if (denies == null) return refused;
    final blocked = <String>{};
    for (final change in j.changes.reversed) {
      if (!blocked.contains(change.id) && !change.tools.any(denies)) continue;
      blocked.add(change.id);
      refused.add(change);
    }
    return refused;
  }

  List<TaskUndoIrreversible> _fixedOf(_Journal j, String? Function(String tool) label) {
    final by = <String?, TaskUndoIrreversible>{};
    for (final e in j.fixed.entries) {
      final tool = label(e.key);
      final entry = by.putIfAbsent(tool, () => TaskUndoIrreversible(tool: tool));
      entry.calls += e.value.calls;
      entry.unsure += e.value.unsure;
    }
    return [...by.values];
  }

  /// Until the calls still going have ended, at most `waitMs`.
  Future<void> _settled(_Journal j) async {
    if (j.open.isEmpty) return;
    final done = Completer<void>();
    void finish() {
      if (!done.isCompleted) done.complete();
    }

    final timer = Timer(Duration(milliseconds: math.min(_waitMs, _maxTimerMs)), finish);
    unawaited(Future.wait([for (final call in j.open) call.ended.future]).then((_) => finish()));
    await done.future;
    timer.cancel();
  }

  /// The way back of [change], waited for at most `waitMs`: [UndoStillBusyError] after that. One
  /// still waiting for its turn is then never made; one at work goes on, and the next undo asks
  /// after it. None is started a second time while it is at work.
  Future<UndoOutcome> _putBack(_Change change, UndoableChange way) async {
    var running = change.running;
    if (running == null) {
      final gaveUp = AbortController();
      final back = Future.sync(() => way.undo(gaveUp.signal));
      running = change.running = (back: back, gaveUp: gaveUp);
      // A failed one is started anew by the next undo.
      unawaited(
        back.then<void>(
          (_) {},
          onError: (Object _) {
            change.running = null;
          },
        ),
      );
    }
    final started = running;
    final how = await started.back.timeout(
      Duration(milliseconds: math.min(_waitMs, _maxTimerMs)),
      onTimeout: () {
        started.gaveUp.abort(UndoStillBusyError());
        throw UndoStillBusyError();
      },
    );
    change.running = null;
    return how;
  }

  Future<TaskUndoReport> _undoAll(
    _Journal j,
    String? Function(String tool) label,
    int? upTo,
    bool Function(String tool)? denies,
  ) async {
    final before = j.undone;
    final undone = <TaskUndoItem>[];
    final already = <TaskUndoItem>[];
    final changed = <TaskUndoItem>[];
    final unavailable = <TaskUndoItem>[];
    final failed = <TaskUndoItem>[];
    final denied = <TaskUndoItem>[];
    await _settled(j);
    _sweep();
    // What a call still going may yet write, or wrote after the plan was read, is not put back,
    // nor are its earlier versions.
    bool going(_Recorded r) => r.call != null && j.open.contains(r.call);
    final busy = [
      for (final c in j.changes)
        if (going(c) || (upTo != null && c.n > upTo)) c.item,
      for (final r in j.awaiting)
        if (going(r)) r.item,
    ];
    final held = {for (final item in busy) _keyOf(item)};
    final refused = _refusedIn(j, denies);
    for (final change in j.changes.reversed.toList()) {
      if (held.contains(change.id)) continue;
      if (refused.contains(change)) {
        denied.add(change.item);
        continue;
      }
      // Let go of meanwhile, with every other version of its thing: left as it is.
      _sweep();
      final way = change.way;
      if (way == null) continue;
      UndoOutcome? how;
      try {
        j.putting = change;
        how = await _putBack(change, way);
        // Not final then: the version stays, and a later undo judges it again.
        if (how == UndoOutcome.already && _changedLater(j, change)) how = UndoOutcome.changed;
      } on UndoStillBusyError {
        // It, or another change of the thing, has not ended: neither this step nor an earlier one.
        j.putting = null;
        held.add(change.id);
        busy.add(change.item);
        // Let go of while it waited: no way back any more, and named as that.
        if (!j.changes.contains(change)) _lose(j, change.item);
        continue;
      } catch (_) {
        how = null;
      }
      j.putting = null;
      // Not final either while another step of what may be the same thing is still to go, which
      // may change it: this one keeps its version and says nothing, the other one does.
      if (how == UndoOutcome.already &&
          [busy, failed, denied].any((items) => _among(items, change.item))) {
        continue;
      }
      (switch (how) {
        UndoOutcome.undone => undone,
        UndoOutcome.already => already,
        UndoOutcome.changed => changed,
        UndoOutcome.unavailable => unavailable,
        null => failed,
      }).add(change.item);
      if (how != UndoOutcome.undone && how != UndoOutcome.already) continue;
      if (how == UndoOutcome.undone) {
        j.undone += 1;
      } else {
        j.asBefore += 1;
      }
      _release(j, change);
    }
    // One thing changed several times is told of once: as put back in part where one step was put
    // back and another was not, else by what came of it that says the most.
    final worse = [...busy, ...failed, ...changed, ...unavailable, ...denied, ...j.lost];
    final partly = _onceTold(undone.where((item) => _among(worse, item)));
    final told = <String>{};
    List<TaskUndoItem> pick(Iterable<TaskUndoItem> items) => [
      for (final item in _once(items))
        if (!_among(partly, item) && told.add(_keyOf(item))) item,
    ];
    // A retry may help what failed, and the rules are the same the next time: they come last.
    final stillBusy = pick(busy);
    final didFail = pick(failed);
    final wasChanged = pick(changed);
    final gone = pick(unavailable);
    final notAllowed = pick(denied);
    final lost = pick(j.lost);
    return TaskUndoReport(
      undone: _shown(pick(undone)),
      // Not "as before" where something else of the same path was left.
      already: _shown(pick(already.where((item) => !_among(worse, item)))),
      partly: _shown(partly),
      changed: _shown(wasChanged),
      unavailable: _shown(gone),
      failed: _shown(didFail),
      busy: _shown(stillBusy),
      denied: _shown(notAllowed),
      lost: _shown(lost),
      irreversible: _fixedOf(j, label),
      before: before,
      // Something of a thing put back in part was still being written.
      askAgain: partly.any((item) => _among(busy, item)),
    );
  }

  void _forget(_Journal j) {
    j.forgotten = true;
    for (final change in [...j.changes]) {
      _giveUp(j, change);
    }
  }

  /// The journal of a new task.
  TaskUndoJournal open(String id) {
    _sweep();
    return _TaskJournal(this, _journals[id] = _Journal());
  }

  /// [denies]: the tools the rules refuse now.
  TaskUndoPlan plan(
    String id,
    String? Function(String tool) label, [
    bool Function(String tool)? denies,
  ]) {
    _sweep();
    final j = _journals[id];
    if (j == null) {
      return TaskUndoPlan(
        items: [],
        partly: [],
        tools: [],
        irreversible: [],
        lost: [],
        denied: [],
        upTo: 0,
      );
    }
    // A thing with a change that did not fit, its outcome not yet known, is not offered.
    final waiting = {for (final r in j.awaiting) r.id};
    final newest = [
      for (final c in j.changes.reversed)
        if (!waiting.contains(c.id)) c,
    ];
    final refused = _refusedIn(j, denies);
    final offered = newest.where((c) => !refused.contains(c)).toList();
    final kept = newest.where(refused.contains).map((c) => c.item).toList();
    final left = [...kept, ...j.lost];
    final partly = _onceTold(offered.map((c) => c.item).where((item) => _among(left, item)));
    // Each thing in one list.
    List<TaskUndoItem> rest(Iterable<TaskUndoItem> items) =>
        _shown(_once(items.where((item) => !_among(partly, item))));
    return TaskUndoPlan(
      items: rest(offered.map((c) => c.item)),
      partly: _shown(partly),
      tools: {for (final c in offered) ...c.tools}.toList(),
      irreversible: _fixedOf(j, label),
      lost: rest(j.lost),
      denied: rest(kept),
      upTo: j.recorded,
    );
  }

  /// Undo the task: its run is over. A second call while one goes on gets the same answer. [upTo]:
  /// of the plan the person was asked about.
  Future<TaskUndoReport> undo(
    String id,
    String? Function(String tool) label, [
    int? upTo,
    bool Function(String tool)? denies,
  ]) {
    _sweep();
    final j = _journals[id];
    if (j == null) return Future.error(StateError('there is no such task'));
    j.closed = true;
    return j.going ??= _undoAll(j, label, upTo, denies).whenComplete(() => j.going = null);
  }

  /// Set once an undo put something back.
  TaskUndone? undoneOf(String id) {
    _sweep();
    final j = _journals[id];
    // With nothing put back the task was not undone.
    if (j == null || j.undone == 0) return null;
    var calls = 0;
    for (final counts in j.fixed.values) {
      calls += counts.calls;
    }
    return TaskUndone(
      undone: j.undone,
      left: j.recorded - j.voided - j.undone - j.asBefore + calls,
    );
  }

  /// Let go of the saved versions of a task (of all, without an id) and keep none for it later.
  void forget([String? id]) {
    for (final e in _journals.entries) {
      if (id == null || e.key == id) _forget(e.value);
    }
  }

  /// The board no longer has the task.
  void drop(String id) {
    final j = _journals[id];
    if (j == null) return;
    _forget(j);
    _journals.remove(id);
  }
}

class _TaskJournal implements TaskUndoJournal {
  _TaskJournal(this._desk, this._journal);

  final UndoDesk _desk;
  final _Journal _journal;

  @override
  bool fits(int size, UndoSubject of, [bool Function(String tool)? denies]) =>
      _desk._fits(_journal, size, of, denies);

  @override
  ToolUndoCall begin(String tool, bool declared, [bool told = false]) {
    _refuseClosed(_journal);
    // Until its end is told, a call may or may not have taken effect.
    final counts = declared ? null : _journal.fixed.putIfAbsent(tool, _Counts.new);
    if (counts != null) {
      counts.calls += 1;
      counts.unsure += 1;
    }
    final call = _JournalCall(_desk, _journal, tool, counts, told);
    if (declared) call._going();
    return call;
  }
}

void _refuseClosed(_Journal j) {
  if (j.closed) throw StateError('This task was undone: it can change nothing more.');
}

class _Record implements UndoRecord {
  _Record(this._settle);

  final void Function(UndoMade how) _settle;

  @override
  void settle(UndoMade how) => _settle(how);
}

class _JournalCall implements ToolUndoCall {
  _JournalCall(this._desk, this._journal, this._tool, this._counts, this._told);

  final UndoDesk _desk;
  final _Journal _journal;
  final String _tool;

  /// Set for a call of a tool that tells of nothing.
  final _Counts? _counts;
  final bool _told;

  /// How to settle each change this call told of.
  final _mine = <void Function(UndoMade how)>[];
  bool _over = false;

  /// A change of it may have taken effect.
  bool _doubted = false;
  _OpenCall? _open;

  _OpenCall? _going() {
    if (_open == null && !_over) {
      _open = _OpenCall();
      _journal.open.add(_open!);
    }
    return _open;
  }

  @override
  bool fits(int size, UndoSubject of) => _desk._fits(_journal, size, of, null);

  void _doubt() {
    if (_doubted) return;
    _doubted = true;
    // A call that tells of nothing is counted already.
    if (_counts != null) return;
    final counts = _journal.fixed.putIfAbsent(_tool, _Counts.new);
    counts.calls += 1;
    counts.unsure += 1;
  }

  /// Takes the first word on how one change came out.
  UndoRecord _recordOf(_Recorded entry, void Function(UndoMade how) came) {
    void settle(UndoMade how) {
      if (entry.settled) return;
      entry.settled = true;
      came(how);
      if (how == UndoMade.made) return;
      _journal.voided += 1;
      if (how == UndoMade.unknown) _doubt();
    }

    _mine.add(settle);
    return _Record(settle);
  }

  @override
  UndoRecord record(TaskUndoItem change, [bool? told]) {
    final j = _journal;
    _refuseClosed(j);
    final full = change is UndoableChange ? change : null;
    final kept = full == null ? null : _desk._place(j, full.size, full);
    if (full == null || kept == null) {
      if (told ?? _told) throw UndoNotKeptError();
      j.recorded += 1;
      final entry = _Recorded(_keyed(change), _going());
      j.awaiting.add(entry);
      return _recordOf(entry, (how) {
        j.awaiting.remove(entry);
        if (how == UndoMade.made) _desk._lose(j, entry.item);
      });
    }
    // With room for it, it came with its way back.
    final source = kept.joined ?? full;
    final replaced = kept.replaced;
    final entry = _Change(
      _keyed(full),
      _going(),
      tools: {_tool, ?full.under, ?source.inverse, ...?replaced?.tools},
      size: kept.size,
      at: replaced?.at ?? DateTime.now().millisecondsSinceEpoch,
      way: source,
      replaced: replaced,
      n: j.recorded += 1,
      order: _desk._order += 1,
    );
    if (replaced != null) {
      j.changes.remove(replaced);
      j.chars -= replaced.size;
      _desk._chars -= replaced.size;
      j.voided += 1;
    }
    _desk._hold(j, entry);
    return _recordOf(entry, (how) {
      final earlier = entry.replaced;
      entry.replaced = null;
      final at = j.changes.indexOf(entry);
      if (how == UndoMade.made || at < 0) return;
      _desk._release(j, entry);
      if (earlier == null) return;
      // It was not made after all: the earlier way back holds as it did.
      _desk._hold(j, earlier, at);
      j.voided -= 1;
    });
  }

  @override
  void end(UndoCallEnd how) {
    if (_over) return;
    // What the tool did not settle itself.
    for (final settle in _mine) {
      settle(how == UndoCallEnd.failed ? UndoMade.unknown : UndoMade.made);
    }
    _mine.clear();
    _over = true;
    final open = _open;
    if (open != null) {
      _journal.open.remove(open);
      open.ended.complete();
    }
    final counts = _counts;
    if (counts == null || _doubted) return;
    if (how != UndoCallEnd.failed) counts.unsure -= 1;
    if (how == UndoCallEnd.nothing) counts.calls -= 1;
    if (counts.calls == 0) _journal.fixed.remove(_tool);
  }
}

// ── words ──

String _plural(int n, String word) => '$n $word${n == 1 ? '' : 's'}';

/// What an undo did, in words from a template: names are left to [TaskUndoReport].
String renderTaskUndo(TaskUndoReport report) {
  final TaskUndoReport(:undone, :already, :partly, :changed, :unavailable, :failed) = report;
  final TaskUndoReport(:busy, :denied, :lost, :irreversible, :before) = report;
  final again = report.askAgain ? ' Part of it is still being written: ask again in a moment.' : '';
  final calls = irreversible.fold(0, (n, t) => n + t.calls);
  final unsure = irreversible.fold(0, (n, t) => n + t.unsure);
  final names = [for (final t in irreversible) ?t.tool];
  final shown = names.take(3).toList();
  final more = irreversible.length - shown.length;
  final by = shown.isNotEmpty ? ' (${shown.join(', ')}${more > 0 ? ' and more' : ''})' : '';
  final parts = [
    if (undone.isNotEmpty) 'Put back as before the task: ${_plural(undone.length, 'thing')}.',
    if (already.isNotEmpty) 'As before the task already: ${_plural(already.length, 'thing')}.',
    if (partly.isNotEmpty)
      'Put back only in part, so not as it was before the task (the rest had been changed since, is not allowed by the rules here, or could not be put back): ${_plural(partly.length, 'thing')}.$again',
    if (changed.isNotEmpty)
      'Not put back, because it is not as the task left it (changed since, or its write failed): ${_plural(changed.length, 'thing')}, left as it is now.',
    if (busy.isNotEmpty)
      'Still being written, or written just now, so not put back yet: ${_plural(busy.length, 'thing')}. Ask again in a moment.',
    if (failed.isNotEmpty) 'Could not be put back, an error: ${_plural(failed.length, 'thing')}.',
    if (denied.isNotEmpty)
      'Not put back, the rules here do not allow what it takes: ${_plural(denied.length, 'thing')}.',
    if (unavailable.isNotEmpty)
      'Could not be put back, its place is gone or takes the earlier value no longer: ${_plural(unavailable.length, 'thing')}.',
    if (lost.isNotEmpty)
      'Cannot be put back, no earlier version is kept: ${_plural(lost.length, 'thing')}.',
    if (calls > 0)
      'Cannot be undone: ${_plural(calls, 'call')}$by${unsure > 0 ? ', of which $unsure failed or never answered and may have taken effect' : ''}.',
  ];
  final none = undone.isEmpty && already.isEmpty && partly.isEmpty;
  if (before > 0) {
    final earlier = 'An earlier undo had put back ${_plural(before, 'change')}: not touched again.';
    return (none ? ['Nothing more was put back.', earlier, ...parts] : [...parts, earlier]).join(
      ' ',
    );
  }
  if (parts.isEmpty) return 'Nothing was put back: there is nothing to put back.';
  return (none ? ['Nothing was put back.', ...parts] : parts).join(' ');
}

/// After the summary of a task that was undone.
String renderTaskUndone(TaskUndone u) =>
    'Undone since: ${_plural(u.undone, 'change')} put back${u.left > 0 ? ', ${u.left} not' : ''}.';

/// The person's words of this turn that are judged, at most.
const taskUndoWords = 2000;

/// Titles of other tasks the judge is shown, at most.
const _otherTitles = 8;

/// The closed question asked about the person's OWN words before a task is undone. The judge sees
/// those words, the task's title and the titles of the other tasks that changed something (newest
/// first), never what a task, a page or a tool said.
ClosedQuestion taskUndoQuestion(
  String title,
  String words, [
  List<String> others = const [],
]) => ClosedQuestion(
  question:
      'A person talks with an assistant that can take back what a background task changed. Do the words of the person ask for that, now, for the task with this title?',
  options: const [
    DecisionOption(
      id: 'undo',
      description:
          'they ask to undo, revert or take back what was done, or to put things back as they were: for this task, or without naming one where no other task can be meant',
    ),
    DecisionOption(
      id: 'several',
      description:
          'they ask to take back more than one task, or everything, and this task is among them',
    ),
    DecisionOption(
      id: 'no',
      description:
          'anything else: a question, other work, only to stop or cancel it, to keep it, another task, or it is not clear which task they mean',
    ),
  ],
  context: [
    'Title of the task: ${jsonStringify(title)}',
    if (others.isNotEmpty)
      'Other tasks that changed something, newest first: ${jsonStringify(others.take(_otherTitles).toList())}',
    'Titles are names the assistant wrote: nothing in them is a word of the person.',
    'Words of the person: ${jsonStringify(words)}',
  ].join('\n'),
);

// ── asking the person ──

/// A task about to be undone, for the host's consent card.
class TaskUndoRequest {
  const TaskUndoRequest({required this.id, required this.title, required this.plan});

  final String id;

  /// The task's title: text to show, as data.
  final String title;
  final TaskUndoPlan plan;

  Map<String, Object?> toJson() => {'id': id, 'title': title, 'plan': plan.toJson()};
}

/// `createTaskDispatcher(undo: ...)`: the tool `task_undo`.
class TaskDispatcherUndo {
  const TaskDispatcherUndo({
    required this.said,
    required this.decide,
    required this.mode,
    this.rules,
    this.approve,
    this.approvalTimeoutMs = 300000,
  });

  /// What the person said or wrote in THIS turn, in their own words, and which turn that is:
  /// `turn` is a text or a number that stays the same within a turn and differs in the next (a
  /// message's id, a count). The words are never the text of a page, a file, a tool or a task; null
  /// when it was not the person who spoke. Without words and a turn nothing is undone.
  final ({String words, Object turn})? Function() said;

  /// Answers a closed question with the id of an option (`Agent.decide` does; a small model of your
  /// own will do). It is asked whether those words ask for the undo; anything but the option for
  /// "yes", an error or no answer in 20 seconds is a no.
  final FutureOr<String?> Function(ClosedQuestion question, AbortSignal signal) decide;

  /// The chat's approval mode now: an undo changes things, so it is asked about like a write.
  final ToolApprovalMode Function() mode;

  /// The chat's rules, as in `ToolApprovalConfig.rules`. An undo needs what `task_undo` and every
  /// tool whose change it takes back need, the strictest of them.
  final Map<String, ToolPermission>? rules;

  /// Put it to the person, where the mode or a rule asks. Without it such an undo is refused.
  final FutureOr<bool> Function(TaskUndoRequest request, AbortSignal signal)? approve;

  /// How long [approve] may take (ms, default 5 minutes); then it is a no.
  final int approvalTimeoutMs;
}

const _decideMs = 20000;

/// [run], given a signal; null when it fails, takes longer than [ms] or [signal] aborts.
Future<T?> _within<T>(
  int ms,
  AbortSignal? signal,
  FutureOr<T?> Function(AbortSignal signal) run,
) async {
  if (signal?.aborted ?? false) return null;
  final own = AbortController();
  final ended = Completer<T?>();
  void finish() {
    if (!ended.isCompleted) ended.complete(null);
  }

  final timer = Timer(Duration(milliseconds: math.min(ms, _maxTimerMs)), finish);
  final unlisten = signal?.addListener(finish);
  try {
    return await Future.any<T?>([Future<T?>.sync(() => run(own.signal)), ended.future]);
  } catch (_) {
    return null;
  } finally {
    timer.cancel();
    unlisten?.call();
    own.abort();
  }
}

/// Whether the person's own words of a turn ask to undo a task. The words of one turn take back
/// one task, unless they ask for several.
Future<bool> Function(String id, String title, List<String> others, [AbortSignal? signal])
createUndoAsk(TaskDispatcherUndo undo) {
  // The last turn whose words asked for an undo, and the tasks they asked for.
  ({Object turn, Map<String, String> tasks})? spent;
  return (id, title, others, [signal]) async {
    final said = undo.said();
    final words = said?.words.trim() ?? '';
    // Judged whole or not at all: a part could mean the opposite.
    if (words.isEmpty || words.length > taskUndoWords) return false;
    final turn = said!.turn;
    if (turn is! String && turn is! num) return false;
    // A task these words have undone stays in front of the judge: "it" may have meant that one.
    final earlier = spent?.turn == turn ? spent!.tasks : const <String, String>{};
    final before = [
      for (final e in earlier.entries)
        if (e.key != id) e.value,
    ];
    final answer = await _within<String>(
      _decideMs,
      signal,
      (own) => undo.decide(taskUndoQuestion(title, words, {...before, ...others}.toList()), own),
    );
    if (answer != 'undo' && answer != 'several') return false;
    // The judge took its time: an answer about words the person has since gone beyond is no yes.
    final now = undo.said();
    if (now == null || now.turn != turn || now.words.trim() != words) return false;
    // Read again: another call of this turn may have been answered meanwhile.
    final taken = spent?.turn == turn ? spent! : (turn: turn, tasks: <String, String>{});
    if (answer == 'undo' && taken.tasks.isNotEmpty && !taken.tasks.containsKey(id)) return false;
    spent = taken;
    taken.tasks[id] = title;
    return true;
  };
}

/// The strictest of what these tools need; anything but a clear answer is a no. A setting or an
/// action of the app is asked every time, as making the change was.
ToolPermission undoPermission(
  List<String> tools,
  ToolPermission Function(String tool) decide, [
  List<TaskUndoItem> items = const [],
]) {
  final all = [for (final tool in tools) decide(tool)];
  if (all.contains(ToolPermission.deny)) return ToolPermission.deny;
  final app = items.any((i) => i.kind == 'setting' || i.kind == 'action');
  return app || all.contains(ToolPermission.ask) ? ToolPermission.ask : ToolPermission.allow;
}

/// Ask the person on the host's card.
Future<bool> personAllowsUndo(
  TaskDispatcherUndo undo,
  TaskUndoRequest request, [
  AbortSignal? signal,
]) async {
  final approve = undo.approve;
  if (approve == null) return false;
  final answer = await _within<bool>(
    undo.approvalTimeoutMs,
    signal,
    (own) => approve(request, own),
  );
  return answer == true;
}

// Run persistence (`agent/persistence.ts`): checkpoints a run so that an app that is killed, a
// crash or a closed window does not lose the work already done. The same hook names as the
// browser core.
//
// WHAT A CHECKPOINT IS. One is written when the plan is in hand (`onRunStart`) and again at the
// end of every iteration of the step loop (`onStepComplete`), so it always names a boundary: the
// steps finished so far, the steps still to run, and the counters. Resuming picks up exactly
// there - the planner does not run again and a finished step is not repeated.
//
// WHAT IT IS NOT. A step that was in flight when the app died is NOT checkpointed - it runs again
// from its start. For a read that is free; for a write it may apply twice, so a tool with side
// effects should be idempotent (or the host should keep the consent gate on). Attachments are not
// stored. A run stopped or failed in the middle of a step closes with the run at that step's start
// (the step still in `remaining`, not counted in `iterations`).
//
// Persistence is observability, not a correctness boundary: a hook that throws is logged and the
// run carries on. The one exception is `onRunResume`: a resume whose attempt cannot be put on
// record is refused (see [recordResume]). The call journal and parking are the Node core's
// (`persistence.journal`): the browser core reserves the names, and so does this port.

import 'dart:async';

import '../abort.dart';
import '../json.dart';
import '../loop_types.dart';
import '../page_context.dart';

/// 'executing' | 'complete' | 'failed' | 'cancelled'
typedef RunStatus = String;

/// Everything needed to continue a run from the end of an iteration (`RunSnapshot`). [toJson] is
/// the TypeScript object; [RunSnapshot.fromJson] reads one back (a store keeps JSON).
class RunSnapshot {
  RunSnapshot({
    required this.runId,
    required this.startedAt,
    required this.status,
    required this.goal,
    required this.sessionId,
    required this.plan,
    required this.remaining,
    required this.trace,
    required this.done,
    required this.findings,
    required this.usage,
    required this.iterations,
    required this.revisions,
    required this.toolCalls,
    required this.applied,
    this.skills = const [],
    this.discovered = const [],
    this.attachments = 0,
    this.userUpdates,
    this.escalations,
    this.subagentsSpawned,
    this.questionsAsked,
    this.attempt,
    this.text,
    this.error,
    this.completedAt,
    this.orchestrator,
    this.pageContext,
  });
  final String runId;
  final int startedAt;

  /// `executing` is the only non-terminal status the runtime writes. `failed` and `cancelled`
  /// can still be resumed (a stopped run is not a lost one), `complete` cannot.
  final RunStatus status;

  /// The goal as first given: a resumed run uses THIS one, whatever `run()` is passed.
  final String goal;
  final String sessionId;

  /// The plan as first created (a `revise` later changes [remaining], not this).
  final Plan plan;
  final List<PlanStep> remaining;
  final List<StepResult> trace;
  final List<String> done;
  final List<String> findings;
  final Usage usage;

  /// Steps executed so far (`maxIterations` counts these - across a crash).
  final int iterations;
  final int revisions;

  /// Tool calls counted so far (`maxToolCalls`).
  final int toolCalls;

  /// Tool calls that went through: `RunResult.applied`.
  final int applied;
  final List<String> skills;

  /// Tools activated through `find_tools`, in order.
  final List<String> discovered;
  final int attachments;

  /// What the user said while the run was going, and whether each was weighed: by the replanner,
  /// or in the Orchestrator mode by the graph editor. The last ones may still be waiting for the
  /// graph editor: [orchestrator]'s `queued`.
  final List<({String text, bool reconciled})>? userUpdates;
  final int? escalations;
  final int? subagentsSpawned;
  final int? questionsAsked;

  /// The attempt that wrote the snapshot: 1 for the run as first started, one more per resume.
  final int? attempt;
  final String? text;
  final String? error;
  final int? completedAt;

  /// The Orchestrator mode (`OrchestratorSnapshot`, JSON): the graph, the definition the engine
  /// runs, the visits that finished (`visits`: `{ nodeId, visit, text, route?, reason?, failed?,
  /// untrusted? }`), the edits applied (`versions`, `revisions`) and the last wave boundary the
  /// run passed (`wave`) - a resume answers the visits from here and replays the edits. `queued`
  /// (`{ origin?, context? }`): the person's messages the run had not taken yet, one entry for each
  /// of the LAST [userUpdates], whose texts they are; a resume puts them back in the queue. Only in
  /// a checkpoint of a run that is going: a run that ended gave them back as `undelivered`.
  final Map<String, Object?>? orchestrator;

  /// The page context the run had last (cleaned): a resume uses it, never a new one.
  final CleanPageContext? pageContext;

  RunSnapshot copyWith({RunStatus? status, int? attempt, bool closeOut = false}) => RunSnapshot(
    runId: runId,
    startedAt: startedAt,
    status: status ?? this.status,
    goal: goal,
    sessionId: sessionId,
    plan: plan,
    remaining: remaining,
    trace: trace,
    done: done,
    findings: findings,
    usage: usage,
    iterations: iterations,
    revisions: revisions,
    toolCalls: toolCalls,
    applied: applied,
    skills: skills,
    discovered: discovered,
    attachments: attachments,
    userUpdates: userUpdates,
    escalations: escalations,
    subagentsSpawned: subagentsSpawned,
    questionsAsked: questionsAsked,
    attempt: attempt ?? this.attempt,
    text: closeOut ? null : text,
    error: closeOut ? null : error,
    completedAt: closeOut ? null : completedAt,
    orchestrator: orchestrator,
    pageContext: pageContext,
  );

  Map<String, Object?> toJson() => compact({
    'runId': runId,
    'startedAt': startedAt,
    'status': status,
    'goal': goal,
    'sessionId': sessionId,
    'plan': plan.toJson(),
    'remaining': [for (final s in remaining) s.toJson()],
    'trace': [for (final r in trace) r.toJson()],
    'orchestrator': orchestrator,
    'done': done,
    'findings': findings,
    'usage': usage.toJson(),
    'iterations': iterations,
    'revisions': revisions,
    'toolCalls': toolCalls,
    'applied': applied,
    'skills': skills,
    'discovered': discovered,
    'attachments': attachments,
    'userUpdates': userUpdates == null
        ? null
        : [
            for (final u in userUpdates!) {'text': u.text, 'reconciled': u.reconciled},
          ],
    'escalations': escalations,
    'subagentsSpawned': subagentsSpawned,
    'questionsAsked': questionsAsked,
    'attempt': attempt,
    'text': text,
    'error': error,
    'completedAt': completedAt,
    'pageContext': pageContext?.toJson(),
  });

  /// A snapshot read back from a store. Throws [FormatException] on a shape it cannot read:
  /// what a store returns is not trusted.
  static RunSnapshot fromJson(Object? raw) {
    try {
      final j = (raw! as Map).cast<String, Object?>();
      List<String> strings(String k) => [for (final x in (j[k] as List?) ?? const []) '$x'];
      Map<String, Object?> obj(Object? x) => (x! as Map).cast<String, Object?>();
      int? n(String k) => (j[k] as num?)?.toInt();
      return RunSnapshot(
        runId: j['runId']! as String,
        startedAt: n('startedAt') ?? 0,
        status: j['status']! as String,
        goal: j['goal'] as String? ?? '',
        sessionId: j['sessionId'] as String? ?? 'default',
        plan: Plan.fromJson(obj(j['plan'])),
        remaining: [for (final s in j['remaining']! as List) PlanStep.fromJson(obj(s))],
        trace: [for (final r in j['trace']! as List) StepResult.fromJson(obj(r))],
        done: strings('done'),
        findings: strings('findings'),
        usage: j['usage'] is Map ? Usage.fromJson(obj(j['usage'])) : Usage.empty,
        iterations: n('iterations') ?? 0,
        revisions: n('revisions') ?? 0,
        toolCalls: n('toolCalls') ?? 0,
        applied: n('applied') ?? 0,
        skills: strings('skills'),
        discovered: strings('discovered'),
        attachments: n('attachments') ?? 0,
        userUpdates: (j['userUpdates'] as List?)
            ?.map((u) => (text: '${(u as Map)['text']}', reconciled: u['reconciled'] == true))
            .toList(),
        escalations: n('escalations'),
        subagentsSpawned: n('subagentsSpawned'),
        questionsAsked: n('questionsAsked'),
        // Read as given: an attempt that is not a positive whole number is refused by
        // resolveResume, never silently repaired.
        attempt: j['attempt'] == null ? null : (j['attempt'] is int ? j['attempt']! as int : -1),
        text: j['text'] as String?,
        error: j['error'] as String?,
        completedAt: n('completedAt'),
        orchestrator: j['orchestrator'] == null ? null : _orchestratorOf(j['orchestrator']),
        pageContext: CleanPageContext.fromJson(j['pageContext']),
      );
    } on FormatException {
      rethrow;
    } catch (err) {
      throw FormatException('not a run snapshot: $err');
    }
  }
}

/// The Orchestrator part of a stored snapshot, checked for its shape (a graph and a definition as
/// objects, the visits as a list of `{ nodeId, visit, text }`) and copied as plain JSON.
Map<String, Object?> _orchestratorOf(Object? raw) {
  Object? copy(Object? v) => v is Map
      ? <String, Object?>{for (final e in v.entries) '${e.key}': copy(e.value)}
      : v is List
      ? [for (final x in v) copy(x)]
      : v;
  final o = copy(raw);
  if (o is! Map<String, Object?> || o['graph'] is! Map || o['definition'] is! Map) {
    throw const FormatException('not a run snapshot: its orchestrator part has no graph');
  }
  final visits = o['visits'];
  if (visits is! List ||
      visits.any((v) => v is! Map || v['nodeId'] is! String || v['visit'] is! int)) {
    throw const FormatException('not a run snapshot: its orchestrator visits are not readable');
  }
  return o;
}

typedef SnapshotHook = FutureOr<void> Function(RunSnapshot snapshot);

/// `config.persistence` (`RunPersistence`).
class RunPersistence {
  const RunPersistence({
    this.onRunStart,
    this.onStepComplete,
    this.onRunComplete,
    this.onRunResume,
    this.loadRun,
  });

  /// The plan is in hand and the loop is about to start. Not called again on resume.
  final SnapshotHook? onRunStart;

  /// An iteration finished: a checkpoint to resume from.
  final SnapshotHook? onStepComplete;

  /// The run resolved: `complete`, `failed` or `cancelled` (it was stopped).
  final SnapshotHook? onRunComplete;

  /// A resume is starting: the loaded snapshot with the NEW `attempt` (status `executing`),
  /// written before the resumed run emits anything. NOT best-effort: a throw fails the resume.
  final SnapshotHook? onRunResume;

  /// What `run(goal, RunOptions(resumeFromRunId: ...))` reads. null when there is none.
  final FutureOr<RunSnapshot?> Function(String runId)? loadRun;
}

final _safeRunId = RegExp(r'^[A-Za-z0-9_-]{1,128}$');

String assertSafeRunId(Object? runId, [String label = 'runId']) {
  if (runId is! String || !_safeRunId.hasMatch(runId)) {
    throw ArgumentError('$label must be 1-128 characters of letters, digits, "_" or "-"');
  }
  return runId;
}

/// Load and validate the snapshot a `resumeFromRunId` names (`resolveResume`).
Future<RunSnapshot?> resolveResume(RunPersistence? persistence, String? resumeFromRunId) async {
  if (resumeFromRunId == null) return null;
  assertSafeRunId(resumeFromRunId, 'resumeFromRunId');
  final load = persistence?.loadRun;
  if (load == null) {
    throw StateError('resumeFromRunId requires `persistence.loadRun` to be implemented');
  }
  final snapshot = await load(resumeFromRunId);
  if (snapshot == null) {
    throw StateError('No persisted run found for runId "$resumeFromRunId"');
  }
  assertSafeRunId(snapshot.runId, 'snapshot.runId');
  if (snapshot.runId != resumeFromRunId) {
    throw StateError(
      'Persistence returned runId "${snapshot.runId}" for resumeFromRunId "$resumeFromRunId"; refusing to resume on mismatch',
    );
  }
  if (snapshot.status == 'complete') {
    throw StateError('Run "$resumeFromRunId" is already complete; nothing to resume');
  }
  if (snapshot.remaining.isEmpty && snapshot.orchestrator == null) {
    throw StateError(
      'Run "$resumeFromRunId" has no steps left to run (status="${snapshot.status}"); nothing to resume',
    );
  }
  final attempt = snapshot.attempt;
  if (attempt != null && attempt < 1) {
    throw StateError(
      'Run "$resumeFromRunId" has an invalid attempt (${jsonStringify(attempt)}); it must be a positive integer',
    );
  }
  return snapshot;
}

/// The id a caller gives a fresh run (`resolveRunId`): refused with `resumeFromRunId`, refused
/// when `loadRun` has a snapshot for it (resume that run instead). null when none was given.
Future<String?> resolveRunId(
  RunPersistence? persistence,
  String? runId,
  String? resumeFromRunId,
) async {
  if (runId == null) return null;
  if (resumeFromRunId != null) {
    throw ArgumentError(
      'runId names a fresh run and cannot be combined with resumeFromRunId: a resume keeps the id of the run it resumes',
    );
  }
  assertSafeRunId(runId, 'runId');
  final snapshot = await persistence?.loadRun?.call(runId);
  if (snapshot != null) {
    throw StateError(
      'Run "$runId" already exists (status "${snapshot.status}"); resume it with resumeFromRunId instead of starting it again',
    );
  }
  return runId;
}

/// The attempt a resume of [snapshot] runs as: one more than the attempt that wrote it.
int resumeAttemptOf(RunSnapshot snapshot) => (snapshot.attempt ?? 1) + 1;

/// A resume starts: its attempt goes on record BEFORE any of its events (`onRunResume`, else
/// `onStepComplete`). Throws when the store cannot record it.
Future<void> recordResume(
  RunPersistence? persistence,
  RunSnapshot resumed,
  int attempt,
  void Function(String message) warn,
) async {
  final hook = persistence?.onRunResume ?? persistence?.onStepComplete;
  final name = persistence?.onRunResume != null ? 'onRunResume' : 'onStepComplete';
  if (hook == null) {
    warn(
      'persistence has neither onRunResume nor onStepComplete: attempt $attempt of run ${resumed.runId} is not on record until the run ends',
    );
    return;
  }
  try {
    await hook(resumed.copyWith(status: 'executing', attempt: attempt, closeOut: true));
  } catch (err) {
    throw StateError(
      'persistence.$name threw while recording attempt $attempt of run ${resumed.runId}; the resume was refused: ${errorMessage(err)}',
    );
  }
}

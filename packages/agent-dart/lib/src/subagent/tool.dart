// A subagent the HOST defines (`subagent/tool.ts`, `createSubagentTool`): the parent delegates
// `{ task }` (and optionally a `profile`), the child runs its own plan -> execute -> synthesize
// loop in this isolate, and its final answer comes back as the tool result. Several delegations
// in one model step run in parallel (bounded by `maxConcurrent`).
//
// The parent sees `subagent.start` / `subagent.event` / `subagent.complete` / `subagent.error`
// events, and the child's tokens are charged to the parent run (a `usage` event with phase
// 'subagent'), so the parent's limits apply. With `worker` the child runs isolated instead - on
// the VM in an isolate per task (`subagentIsolateWorker`), the browser core's Web Worker - built
// from a serializable `workerConfig`, the parent's host tools proxied back and run here behind
// the parent's consent gate (`subagent/protocol.dart`, `worker.dart`).

import 'dart:async';

import '../abort.dart';
import '../agent/control.dart';
import '../agent/runner.dart' as runner;
import '../config.dart';
import '../events.dart';
import '../json.dart';
import '../loop_types.dart';
import '../providers/registry.dart';
import '../tools/approval.dart' show callConsentSourceOf;
import '../tools/ask_user.dart';
import '../tools/consent_mark.dart';
import '../tools/tool.dart';
import '../tools/wrap.dart';
import '../util.dart';
import '../wait_clock.dart';
import '../tools/run_caller.dart';
import '../tools/site_consent.dart';
import 'dynamic.dart';
import 'dynamic_shared.dart';
import 'protocol.dart';
import 'worker.dart';

/// A named way to run the same subagent (`SubagentProfile`). Its config is laid OVER the base
/// `config` by [SubagentProfile.apply]; the PARENT model picks one per call with the optional
/// `profile` argument.
class SubagentProfile {
  const SubagentProfile({required this.description, this.apply, this.workerConfig});

  /// When to pick this profile - shown to the parent model, which chooses by it.
  final String description;

  /// The fields this profile changes, laid over the base config (a cheaper model, thinking,
  /// other limits, another system prompt, a narrower tool set).
  final AgentConfig Function(AgentConfig base)? apply;

  /// Worker subagent: the fields laid over `workerConfig` (a set field wins; the model always).
  final SubagentWorkerConfig? workerConfig;
}

class SubagentToolOptions {
  const SubagentToolOptions({
    required this.name,
    required this.description,
    this.config,
    this.worker,
    this.workerConfig,
    this.credentials,
    this.tools,
    this.maxConcurrent,
    this.timeoutMs,
    this.outputMaxChars,
    this.readOnly = false,
    this.profiles,
  });

  /// Label for events and logs (the tool's KEY in your ToolSet is up to you).
  final String name;

  /// What the subagent is for - the parent model reads this to decide when to delegate.
  final String description;

  /// The child agent's config (models, tools, ...), for a child in this isolate. Exactly one of
  /// [config] and [worker].
  final AgentConfig? config;

  /// Worker subagent: builds a fresh worker per delegated task (`subagentIsolateWorker(...)` on
  /// the VM). The child is built there from [workerConfig].
  final SubagentWorkerPort Function()? worker;

  /// Worker subagent: the child's serializable config.
  final SubagentWorkerConfig? workerConfig;

  /// Resolves `workerConfig.model.credentialRef` here; the key is posted to the worker for that
  /// one task and never stored there.
  final CredentialStore? credentials;

  /// Host tools the subagent may call: merged into the child's tools, each call passing the
  /// PARENT's consent gate.
  final ToolSet? tools;

  /// Parallel delegations allowed at once (default 4); extra calls queue.
  final int? maxConcurrent;

  /// Give up on one delegated task after this many ms (default: none). Time a person takes to
  /// answer a question of the child, of one of its host tools or of the calling run does not
  /// count.
  final int? timeoutMs;

  /// Cap on the text handed back to the parent model (default 8000 chars).
  final int? outputMaxChars;

  /// Mark the tool read-only for the parent's consent gate (default false).
  final bool readOnly;

  /// Named variants the parent model chooses between per call: the tool gains an optional
  /// `profile` argument. Without profiles the tool is exactly what it was.
  final Map<String, SubagentProfile>? profiles;
}

// A subagent's config -> the channel of the run that called it (`routeAskUser`). Out of band,
// like a helper's seed: a host cannot write a channel into a config.
final _routes = Expando<AskUserChannel>('askUserRoute');

/// Make [config]'s agent ask through [channel] (its questions marked with [subagent]).
void routeAskUser(AgentConfig config, AskUserChannel channel, ({String id, int depth}) subagent) {
  _routes[config] = AskUserChannel.routed(channel, subagent);
}

/// The channel a subagent's config was routed to, if any.
AskUserChannel? askUserRouteOf(AgentConfig config) => _routes[config];

/// A tiny FIFO semaphore: at most [size] holders, abort-aware waiting.
Future<void Function()> Function(AbortSignal? signal) _semaphore(int size) {
  var active = 0;
  final queue = <void Function()>[];
  return (signal) async {
    if (active >= size) {
      final c = Completer<void>();
      void go() => c.complete();
      final remove = signal?.addListener(() {
        if (queue.remove(go) && !c.isCompleted) {
          c.completeError(AbortError('The subagent was aborted'));
        }
      });
      queue.add(go);
      try {
        await c.future;
      } finally {
        remove?.call();
      }
    }
    active += 1;
    var released = false;
    return () {
      if (released) return;
      released = true;
      active -= 1;
      if (queue.isNotEmpty) queue.removeAt(0)();
    };
  };
}

int _seq = 0;

/// Expose a subagent as a tool (`createSubagentTool`).
AgentTool createSubagentTool(
  SubagentToolOptions opts, {
  // The agent factory (default: `createAgent`).
  Future<HelperAgent> Function(AgentConfig config)? createAgent,
}) {
  final create = createAgent ?? runner.createAgent;
  final profiles = opts.profiles ?? const {};
  final profileNames = profiles.keys.toList();
  if ((opts.config == null) == (opts.worker == null)) {
    throw ArgumentError(
      'subagent "${opts.name}": pass exactly one of `config` (in-process) or `worker`',
    );
  }
  if (opts.worker != null && opts.workerConfig == null) {
    throw ArgumentError('subagent "${opts.name}": a worker subagent needs `workerConfig`');
  }
  for (final e in profiles.entries) {
    if (opts.worker != null && e.value.apply != null) {
      throw ArgumentError(
        'subagent "${opts.name}": profile "${e.key}" sets `config`, which does not apply to a worker subagent — use `workerConfig`',
      );
    }
    if (opts.worker == null && e.value.workerConfig != null) {
      throw ArgumentError(
        'subagent "${opts.name}": profile "${e.key}" sets `workerConfig`, which does not apply to an in-process subagent — use `config`',
      );
    }
  }
  for (final e in profiles.entries) {
    if (e.key.trim().isEmpty) {
      throw ArgumentError('subagent "${opts.name}": a profile needs a non-empty name');
    }
    if (e.value.description.trim().isEmpty) {
      throw ArgumentError(
        'subagent "${opts.name}": profile "${e.key}" needs a description — the parent model chooses by it',
      );
    }
  }
  // An empty value counts as "not given": models do send `profile: ""`.
  SubagentProfile? pickProfile(Object? name) {
    if (name == null || name == '') return null;
    final p = name is String ? profiles[name] : null;
    if (p == null) {
      throw ArgumentError(
        'subagent "${opts.name}": unknown profile "$name" — choose one of: ${profileNames.join(', ')}',
      );
    }
    return p;
  }

  final acquire = _semaphore((opts.maxConcurrent ?? 4) < 1 ? 1 : opts.maxConcurrent ?? 4);
  final outputMax = opts.outputMaxChars ?? 8000;

  // Host tools pass the PARENT's gate (which stops the parent's clock while a person decides);
  // the child's step is waiting for this call too, so its clock follows meanwhile.
  ToolSet gatedHostTools(ToolRunContext? run) {
    // A subagent never gets a tool that changes the app (`createHostSettings`).
    final host = withoutMainRunTools(opts.tools ?? const {});
    if (run == null) return host;
    return {
      for (final e in host.entries)
        e.key: e.value.execute == null
            ? e.value
            : e.value.copyWith(
                execute: (input, o) async {
                  final child = toolRunContextOf(o)?.clock;
                  final leader = run.clock;
                  final unfollow = child != null && leader != null
                      ? followClock(child, leader)
                      : null;
                  // A tool that asks for sites is asked by the parent too: the copy made here
                  // does not carry that mark, so the child never asks about it itself.
                  final own = callConsentSourceOf(e.value)?.call(input);
                  final readOnly = own?.readOnly ?? e.value.readOnly;
                  final consent = siteConsentOf(e.value);
                  ({bool covered, SiteVerdict? verdict})? site;
                  try {
                    if (consent != null) {
                      site = await run.approveSite?.call(
                        e.key,
                        consent,
                        input,
                        readOnly,
                        signal: o.abortSignal,
                      );
                    }
                    if (!(site?.covered ?? false)) {
                      final asked = run.approveCall;
                      await (own != null && asked != null
                          ? asked(e.key, input, readOnly, own)
                          : run.approve(e.key, input, readOnly));
                    }
                  } finally {
                    unfollow?.call();
                  }
                  final verdict = site?.verdict;
                  if (verdict != null) markSiteVerdict(o, verdict);
                  return e.value.execute!(input, o);
                },
              ),
    };
  }

  // The profiles are described in the tool's DESCRIPTION, not only on the schema property: a
  // prompted-mode model reads the catalogue and a one-line shape hint.
  final description = profileNames.isNotEmpty
      ? '${opts.description}\n\nOptional `profile` (omit it for the default):\n${profileNames.map((n) => '- $n: ${profiles[n]!.description}').join('\n')}'
      : opts.description;
  final tool = AgentTool(
    // As the browser core's `jsonSchema()` input: the tool reads it itself.
    rawInput: true,
    description: description,
    readOnly: opts.readOnly,
    promptHint: profileNames.isNotEmpty
        ? '{ task: string, profile?: ${profileNames.map(jsonStringify).join(' | ')} }'
        : '{ task: string }',
    inputSchema: {
      'type': 'object',
      'properties': {
        'task': {
          'type': 'string',
          'description':
              'A complete, self-contained task: the subagent sees nothing of your context except this text.',
        },
        if (profileNames.isNotEmpty)
          'profile': {
            'type': 'string',
            'enum': profileNames,
            'description': "One of this tool's profiles, described above. Omit it for the default.",
          },
      },
      'required': ['task'],
      'additionalProperties': false,
    },
    execute: (raw, options) async {
      final args = raw is Map ? raw : const {};
      final task = '${args['task'] ?? ''}';
      final profileName = args['profile'];
      // Before taking a slot or announcing a start: an unknown name is a tool error the model
      // can correct, not a delegation that began and died.
      final profile = pickProfile(profileName);
      final runCtx = toolRunContextOf(options);
      final parentSignal = options.abortSignal ?? runCtx?.signal;
      _seq += 1;
      final id = '${opts.name}-$_seq';
      final release = await acquire(parentSignal);
      void emit(AgentEvent e) => runCtx?.emit(e);
      final controller = AbortController();
      final removeParent = parentSignal?.addListener(controller.abort);
      var timedOut = false;
      var stoppedByUser = false;
      final clock = runCtx?.clock ?? WaitClock();
      final waits = followHumanWaits(clock);
      final timeoutMs = opts.timeoutMs;
      final timer = timeoutMs != null && timeoutMs > 0
          ? clock.timer(timeoutMs, () {
              timedOut = true;
              controller.abort();
            })
          : null;
      emit(
        SubagentStartEvent(
          id: id,
          name: opts.name,
          task: task,
          profile: profile != null ? '$profileName' : null,
          parentId: runCtx?.runId,
          depth: 1,
        ),
      );
      final unregister = runCtx?.control?.registerSubagent(
        SubagentInfo(
          id: id,
          name: opts.name,
          task: task,
          profile: profile != null ? '$profileName' : null,
          startedAt: DateTime.now().millisecondsSinceEpoch,
        ),
        () {
          stoppedByUser = true;
          controller.abort();
        },
      );
      try {
        if (opts.worker != null) {
          // A host tool runs here for the child in the worker, with no run of its own: the mark
          // says it is this run's subagent's, and what of this run a server's question and a
          // wait use.
          final marked = runCtx == null
              ? null
              : SubagentCall(
                  id: id,
                  depth: 1,
                  emit: emit,
                  pause: clock.pause,
                  holdForTurn: runCtx.holdForTurn,
                  runKey: runCtx.runKey,
                  sessionId: runCtx.sessionId,
                  elicitations: runCtx.elicitations,
                );
          final outcome =
              await _runInWorker(
                opts,
                task,
                controller.signal,
                (e) {
                  waits.see(e.toJson());
                  emit(
                    SubagentEventEvent(id: id, name: opts.name, event: adoptSubagentEvent(e, id)),
                  );
                },
                gatedHostTools(runCtx),
                profile,
                clock,
                marked,
              ).catchError((Object err) {
                if (stoppedByUser) {
                  throw StateError(
                    'subagent "${opts.name}" was stopped by the user before it finished — carry on without its result, or take another approach',
                  );
                }
                if (timedOut) {
                  throw StateError('subagent "${opts.name}" timed out after ${opts.timeoutMs} ms');
                }
                throw err;
              });
          runCtx?.addUsage(outcome.usage);
          emit(
            SubagentCompleteEvent(
              id: id,
              name: opts.name,
              text: outcome.text,
              usage: outcome.usage,
            ),
          );
          return clip(outcome.text, outputMax);
        }
        final config = opts.config!;
        final base = profile?.apply?.call(config) ?? config;
        // One child per task: its host tools are gated by THIS parent run.
        final childConfig = base.copyWith(
          tools: {...withoutMainRunTools(base.tools ?? const {}), ...gatedHostTools(runCtx)},
        );
        // A child the host lets ask (`askUser` in its config) asks through THIS run.
        final channel = runCtx?.askUser;
        if (channel != null && base.askUser != null && base.askUser != false) {
          routeAskUser(childConfig, channel, (
            id: id,
            depth: (runCtx?.subagent?.depth ?? channel.subagent?.depth ?? 0) + 1,
          ));
        }
        var spent = Usage.empty;
        String? runError;
        ({String finalText, bool stopped}) result;
        try {
          if (controller.signal.aborted) throw AbortError('The subagent was aborted');
          final agent = await create(childConfig);
          // A child whose config names the parent's session runs under the parent's hold of its
          // lock: waiting for it would wait for the run that waits for the child.
          // Its run is this one's as far as its tools are concerned: the session they are told,
          // whose turn a call of its waits behind, and the count of the questions asked. A
          // server that asks during one of its calls is asking a subagent's call.
          result = await withCaller(
            RunCaller(
              sessionId: runCtx?.sessionId,
              holdForTurn: runCtx?.holdForTurn,
              runKey: runCtx?.runKey,
              sessionLocks: runCtx?.sessionLocks?.call() ?? const [],
              elicitations: runCtx?.elicitations,
              sites: runCtx?.sites,
              delegated: (id: id, depth: 1),
            ),
            () => agent.runHelper(
              task,
              signal: controller.signal,
              onEvent: (e) {
                if (e is ErrorEvent && e.phase == 'run') runError = e.error;
                if (e is UsageEvent) spent = spent + e.usage;
                waits.see(e.toJson());
                emit(SubagentEventEvent(id: id, name: opts.name, event: adoptSubagentEvent(e, id)));
              },
            ),
          );
          if (result.stopped) throw AbortError('The subagent was aborted');
          if (runError != null) throw StateError(runError!);
        } catch (err) {
          // The user's stop wins over a deadline that fired at the same moment.
          if (stoppedByUser) {
            throw StateError(
              'subagent "${opts.name}" was stopped by the user before it finished — carry on without its result, or take another approach',
            );
          }
          if (timedOut) {
            throw StateError('subagent "${opts.name}" timed out after ${opts.timeoutMs} ms');
          }
          rethrow;
        }
        runCtx?.addUsage(spent);
        emit(SubagentCompleteEvent(id: id, name: opts.name, text: result.finalText, usage: spent));
        return clip(result.finalText, outputMax);
      } catch (err) {
        emit(
          SubagentErrorEvent(
            id: id,
            name: opts.name,
            error: errorMessage(err),
            stopped: stoppedByUser,
          ),
        );
        rethrow;
      } finally {
        unregister?.call();
        timer?.cancel();
        waits.end();
        removeParent?.call();
        release();
      }
    },
  );
  // A worker the Orchestrator mode may run a node on (agent/orchestrator.dart): its profiles.
  _workerMarks[tool] = (
    profiles: {for (final n in profileNames) n: profiles[n]!.description},
    remote: false,
  );
  return tool;
}

final _workerMarks = Expando<({Map<String, String> profiles, bool remote})>('subagentWorker');

/// The mark [createSubagentTool] puts on its tool (`tool.subagentWorker`): the profiles by name
/// and whether it runs on a server. Null for any other tool.
({Map<String, String> profiles, bool remote})? subagentWorkerOf(AgentTool? tool) =>
    tool == null ? null : _workerMarks[tool];

/// The JSON-safe input schema of a host tool, for the worker's proxy.
Future<List<Map<String, Object?>>> _proxiedSpecs(ToolSet tools) async => [
  for (final e in tools.entries)
    ProxiedToolSpec(
      name: e.key,
      description: e.value.description ?? '',
      inputSchema: toCloneable(e.value.inputSchema),
      readOnly: e.value.readOnly,
      keptKeys: e.value.keptKeys,
    ).toJson(),
];

Future<Map<String, Object?>> _workerConfigFor(
  SubagentToolOptions opts,
  SubagentProfile? profile,
) async {
  final cfg = opts.workerConfig!.overlay(profile?.workerConfig);
  String? apiKey;
  final ref = cfg.model.credentialRef;
  if (ref != null && cfg.model.apiKey == null && opts.credentials != null) {
    apiKey = await opts.credentials!.getApiKey(ref);
    if (apiKey == null) throw StateError('no API key stored under "$ref" for the subagent');
  }
  return cfg.toJson(apiKey: apiKey);
}

/// Post one task to a fresh worker and wait for it (`runInWorker` of `subagent/tool.ts`).
Future<({String text, Usage usage})> _runInWorker(
  SubagentToolOptions opts,
  String task,
  AbortSignal signal,
  void Function(AgentEvent event) forward,
  ToolSet hostTools,
  SubagentProfile? profile,
  WaitClock clock,
  SubagentCall? marked,
) async {
  if (signal.aborted) throw AbortError('The subagent was aborted');
  final config = await _workerConfigFor(opts, profile);
  final proxied = await _proxiedSpecs(hostTools);
  // Stopped while the config was being resolved (a credential read): the abort has fired.
  if (signal.aborted) throw AbortError('The subagent was aborted');
  final worker = opts.worker!();
  final done = Completer<({String text, Usage usage})>();
  var settled = false;
  void Function()? unwatch;
  void Function()? removeAbort;
  void finish(void Function() fn) {
    if (settled) return;
    settled = true;
    unwatch?.call();
    removeAbort?.call();
    // A worker is single-use: terminating frees its memory.
    worker.terminate();
    fn();
  }

  Future<void> callHostTool(Object? callId, Object? name, Object? input) async {
    final t = name is String ? hostTools[name] : null;
    try {
      if (t == null || t.execute == null) throw StateError('unknown host tool "$name"');
      final options = ToolCallOptions(toolCallId: '$callId', abortSignal: signal);
      if (marked != null) markSubagentCall(options, marked);
      final output = await t.execute!(input, options);
      if (!settled) {
        worker.post(
          toCloneable({'type': 'tool-result', 'callId': callId, 'ok': true, 'output': output}),
        );
      }
    } catch (err) {
      if (!settled) {
        worker.post({
          'type': 'tool-result',
          'callId': callId,
          'ok': false,
          'output': errorMessage(err),
        });
      }
    }
  }

  removeAbort = signal.addListener(() {
    if (!settled) worker.post({'type': 'abort'});
    finish(() => done.completeError(AbortError('The subagent was aborted')));
  });
  worker.listen((message) {
    if (settled || message is! Map) return;
    switch (message['type']) {
      case 'event':
        forward(workerEventOf(message['event']));
      case 'tool-call':
        unawaited(callHostTool(message['callId'], message['name'], message['input']));
      case 'done':
        final usage = message['usage'];
        finish(
          () => done.complete((
            text: '${message['text'] ?? ''}',
            usage: usage is Map ? Usage.fromJson(Map<String, Object?>.from(usage)) : Usage.empty,
          )),
        );
      case 'error':
        finish(() => done.completeError(StateError('${message['error']}')));
    }
  }, (reason) => finish(() => done.completeError(StateError('subagent worker failed: $reason'))));
  // A host tool the child calls runs HERE, behind this run's consent gate: while this run waits
  // for a person its clock is stopped, and the worker is told, so a step of the child waiting for
  // a host tool's result does not run out of time meanwhile.
  void tell(bool waiting) {
    if (!settled) worker.post({'type': 'tool-wait', 'waiting': waiting});
  }

  unwatch = clock.watch(tell);
  if (clock.paused) tell(true);
  worker.post({'type': 'run', 'task': task, 'config': config, 'proxied': proxied});
  return done.future;
}

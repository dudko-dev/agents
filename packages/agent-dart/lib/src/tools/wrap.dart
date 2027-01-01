// Per-run tool wrapping (`tools/wrap.ts`): the consent gate, the tool-call budget, the
// model-facing output cap, and the run context a tool's `execute` reaches as
// `options.agentRun`. Built-in tools (`ask_user`) skip the gate and the budget. A security
// boundary: each guard has a test (test/wrap_test.dart) and a mutation check.

import 'dart:async';

import '../abort.dart';
import '../agent/control.dart';
import '../agent/task_undo_shared.dart';
import '../events.dart';
import '../files/tools.dart' show fileToolBindingOf;
import '../files/undo.dart' show MountedFileNames;
import '../files/vfs.dart';
import '../json.dart';
import '../limits.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import '../subagent/dynamic.dart';
import '../tiers.dart';
import '../wait_clock.dart';
import 'approval.dart';
import 'ask_user.dart';
import 'consent_mark.dart';
import 'media_shared.dart' show GeneratedPictures;
import 'site_consent.dart';
import 'tool.dart';

/// Settle the site of a call made on a run's behalf (`egress.ask`): `covered` says the site's
/// question answered the call too, `verdict` is for the tool's `execute` (`markSiteVerdict`).
typedef ApproveSite =
    Future<({bool covered, SiteVerdict? verdict})> Function(
      String toolName,
      SiteConsent consent,
      Object? input,
      bool readOnly, {
      AbortSignal? signal,
      String? toolCallId,
    });

/// What a tool's `execute` can reach of the run that called it (`ToolRunContext`).
class ToolRunContext {
  ToolRunContext({
    required this.emit,
    this.step,
    this.signal,
    required this.addUsage,
    this.usage,
    required this.approve,
    this.approveCall,
    this.runId,
    this.sessionId,
    this.clock,
    this.holdForTurn,
    this.runKey,
    this.askUser,
    this.control,
    this.spawn,
    this.subagent,
    this.delegated,
    this.elicitations,
    this.mcpSkills,
    this.fetched,
    this.sessionLocks,
    this.pictures,
    this.sites,
    this.approveSite,
    this.approveRecorded,
    this.undo,
  });
  final void Function(AgentEvent event) emit;

  /// The plan step being executed, when there is one.
  final PlanStep? step;
  final AbortSignal? signal;

  /// Charge what was spent on the run's behalf (a subagent's tokens: phase 'subagent').
  final void Function(Usage usage, [UsagePhase? phase]) addUsage;
  final Usage Function()? usage;

  /// Run the consent gate for a call made on the run's behalf.
  final Future<void> Function(
    String toolName,
    Object? input,
    bool readOnly, [
    ApprovalSummarizer? summarize,
  ])
  approve;

  /// [approve] for a tool that says call by call what a call is (`web_fetch` with a site to write
  /// to): under that "Always", and with what the request says of the write.
  final Future<void> Function(String toolName, Object? input, bool readOnly, CallConsent call)?
  approveCall;
  final String? runId;

  /// The session (chat) the call belongs to: the one of the run the host started, for a helper's
  /// and a subagent's tools too. With several runs at once this is how a tool knows whose "the
  /// current chat" is.
  final String? sessionId;
  final WaitClock? clock;

  /// Internal - stop the run's clock, and its callers', while a call of the run waits behind
  /// ANOTHER run's call on a connection that takes one at a time (an MCP server's, with
  /// elicitation on). The wait is not the run's to shorten: the other may be asking a person.
  final void Function() Function()? holdForTurn;

  /// Internal - which of the runs the host started the call belongs to (`RunCaller.runKey`).
  final Object? runKey;

  /// Internal - the run's way to the person (`config.askUser`).
  final AskUserChannel? askUser;

  /// The run's control, when the host passed one: subagents register there, to be listed and
  /// stopped (`control.stopSubagent`).
  final RunControl? control;

  /// Internal - what the built-in `spawn_subagent` tool reads of the run (`subagents.dynamic`).
  final SpawnRun? spawn;

  /// Set on the run of a helper the model started: the call is the helper's.
  final ({String id, int depth})? subagent;

  /// Internal - set on the run of a subagent tool's child (`RunCaller.delegated`).
  final ({String id, int depth})? delegated;

  /// The run's count of questions asked of the user (one number for the tree).
  final AskedCount? elicitations;

  /// The MCP servers' skills the run acts on: a helper it starts works for them too.
  final List<String> Function()? mcpSkills;

  /// What `web_fetch` read in this run (origin and path): where a lesson written later came from.
  final List<String>? fetched;

  /// Internal - the session locks the run holds (its own and its callers', `sessionLock`): an
  /// in-process subagent runs under them rather than wait for its own parent.
  final List<String> Function()? sessionLocks;

  /// The run's pictures for its model (`media.viewGenerated`).
  final GeneratedPictures? pictures;

  /// Internal - the run's answers about sites (`egress.ask`), shared with the runs it starts.
  final SiteRun? sites;

  /// Internal - used before [approve] for a host tool a subagent calls.
  final ApproveSite? approveSite;

  /// Internal - [approve] for a tool that records what it changes in [undo]: only then is a change
  /// put to the person as one that can be undone, and true comes back when it was allowed so.
  final Future<bool> Function(String toolName, Object? input, bool readOnly)? approveRecorded;

  /// What a tool marked with `withUndo` tells of its changes, before it makes them. Only in a call
  /// that may change something, of a run that is a task of a board with undo.
  final ToolUndo? undo;
}

/// What a tool call made for a subagent outside any run of its own carries (the browser core's
/// `options.subagentCall`): a worker subagent's host tool, run here for the child. It holds what
/// of the run that delegated such a call needs when an MCP server asks the user during it, or
/// while it waits its turn. Not API.
class SubagentCall {
  const SubagentCall({
    required this.id,
    required this.depth,
    required this.emit,
    this.pause,
    this.holdForTurn,
    this.runKey,
    this.sessionId,
    this.elicitations,
  });
  final String id;
  final int depth;
  final AskedCount? elicitations;

  /// The delegating run's events.
  final void Function(AgentEvent event) emit;

  /// Stop its clock while the person is asked.
  final void Function() Function()? pause;
  final void Function() Function()? holdForTurn;
  final Object? runKey;
  final String? sessionId;
}

final _subagentCalls = Expando<SubagentCall>('subagentCall');

/// Internal: mark the call [options] are of as made for [call].
void markSubagentCall(ToolCallOptions options, SubagentCall call) => _subagentCalls[options] = call;

/// Internal: the mark of a call, when it has one.
SubagentCall? subagentCallOf(ToolCallOptions options) => _subagentCalls[options];

/// The run context the agent passes to a tool's execute (null outside a run).
ToolRunContext? toolRunContextOf(ToolCallOptions options) =>
    options.agentRun is ToolRunContext ? options.agentRun as ToolRunContext : null;

/// Where a tool marked with `withUndo` records its changes; null when nothing is kept.
ToolUndo? toolUndoOf(ToolCallOptions options) => toolRunContextOf(options)?.undo;

String _truncated(String s, int max) =>
    s.length > max ? '${s.substring(0, max)}… [truncated ${s.length - max} chars]' : s;

/// Cap what the MODEL sees of a tool result at [maxChars] (`limitModelOutput`). The tool's own
/// `toModelOutput` runs first.
FutureOr<ToolResultOutput> Function(Object? output) limitModelOutput(
  FutureOr<ToolResultOutput> Function(Object? output)? original,
  int maxChars,
) => (output) async {
  final base = original != null ? await original(output) : defaultModelOutput(output);
  if (base.type == 'text' || base.type == 'error-text') {
    return ToolResultOutput(base.type, _truncated('${base.value}', maxChars));
  }
  final text = asJson(base.value);
  if (text.length <= maxChars) return base;
  return ToolResultOutput(base.type == 'json' ? 'text' : 'error-text', _truncated(text, maxChars));
};

/// Throws [ToolBudgetError] once [cap] calls were made (cap <= 0 = unlimited).
class CallCounter {
  CallCounter(this.cap, [int initial = 0]) : _calls = initial < 0 ? 0 : initial;
  final int? cap;
  int _calls;
  int get calls => _calls;
  bool get exhausted => cap != null && cap! > 0 && _calls >= cap!;
  void count() {
    if (exhausted) throw ToolBudgetError(cap!);
    _calls += 1;
  }
}

class WrapToolsOptions {
  WrapToolsOptions({
    required this.approval,
    required this.builtins,
    required this.emit,
    required this.step,
    this.signal,
    required this.addUsage,
    this.usage,
    required this.countCall,
    required this.maxToolOutputChars,
    this.runId,
    this.sessionId,
    this.stepWrites,
    this.clock,
    this.holdForTurn,
    this.runKey,
    this.askUser,
    this.control,
    this.spawn,
    this.subagent,
    this.delegated,
    this.elicitations,
    this.mcpSkills,
    this.fetched,
    this.sessionLocks,
    this.pictures,
    this.sites,
  });
  final ApprovalState approval;

  /// Names that skip the gate and the call budget (built-in meta-tools).
  final Set<String> builtins;
  final void Function(AgentEvent event) emit;
  final PlanStep? Function() step;
  final AbortSignal? signal;
  final void Function(Usage usage, [UsagePhase? phase]) addUsage;
  final Usage Function()? usage;

  /// Called before each counted call; throw to refuse it.
  final void Function() countCall;
  final int maxToolOutputChars;
  final String? runId;

  /// The session its calls belong to (`ToolRunContext.sessionId`).
  final String? sessionId;

  /// See `ToolRunContext.holdForTurn`.
  final void Function() Function()? holdForTurn;
  final Object? runKey;

  /// The writes of the step in flight while it may be escalated (see `tiers.dart`).
  final StepWrites? Function()? stepWrites;
  final WaitClock? clock;
  final AskUserChannel? askUser;

  /// The run's control: subagents register here so they can be listed and stopped.
  final RunControl? control;

  /// The run's place among the helpers the model starts.
  final SpawnRun? spawn;

  /// Set on a helper's own run: every consent request it makes carries it.
  final ({String id, int depth})? subagent;

  /// See `ToolRunContext.delegated`.
  final ({String id, int depth})? delegated;
  final AskedCount? elicitations;

  /// The MCP servers' skills the run acts on (active, or a helper's caller's): while there is one,
  /// a tool that runs code (`codeExecution`) is always asked.
  final List<String> Function()? mcpSkills;

  /// The run's list of what `web_fetch` read.
  final List<String>? fetched;

  /// The session locks the run holds, handed to tools through their run context.
  final List<String> Function()? sessionLocks;

  /// The run's pictures for its model (`media.viewGenerated`).
  final GeneratedPictures? pictures;

  /// The run's answers about sites (`egress.ask`), one per run and the runs it starts.
  final SiteRun? sites;
}

/// A person's refusals of changes to the app, within one run: the change refused is not asked
/// again, and after [_maxRefusals] none is - an instruction planted in a page or a tool's result
/// cannot keep the cards coming.
class _Refusals {
  /// The changes waiting for an answer or refused (`ConsentAsk.key`).
  final Set<String> asked = {};
  int count = 0;
}

const _maxRefusals = 3;

Map<String, Object?> _unchanged(String reason) => {'changed': false, 'reason': reason};

typedef _ChangeGate =
    Future<void> Function(
      Object? input,
      ToolChangeView? change,
      AbortSignal? signal,
      String toolCallId,
      // The way back; null: the change cannot be undone.
      UndoableChange? back,
      void Function() allowedUndoable,
    );

/// The `execute` of a tool that is asked every time: check, ask, apply. The answer to a refusal is
/// an ordinary result, so the run goes on.
ToolExecute _consented(
  WrapToolsOptions o,
  String name,
  bool readOnly,
  ConsentEveryTime consent,
  _ChangeGate gate,
  _Refusals refusals,
) => (input, options) async {
  // Helpers and subagents do not get these tools; one that does anyway changes nothing.
  if (o.subagent != null) return _unchanged('only the main assistant may change the app');
  final permission = decideToolPermission(
    toolName: name,
    readOnly: readOnly,
    mode: o.approval.modeFor(readOnly),
    rules: o.approval.config.rules,
    remembered: o.approval.remembered,
    everyTime: true,
  );
  final writes = o.stepWrites?.call();
  final earlier = replayedWrite(writes, name, input);
  if (earlier != null) return replayOutput(earlier.output);
  bool stopped() => (options.abortSignal ?? o.signal)?.aborted ?? false;
  // Whether the person was told that the change can be undone.
  var told = false;
  // The gate's refusal as a result; null when the person allowed it.
  Future<Object?> refused(ToolChangeView? change, [UndoableChange? back]) async {
    try {
      await gate(input, change, options.abortSignal, options.toolCallId, back, () => told = true);
      return null;
    } on ToolDeniedError catch (err) {
      if (stopped()) rethrow;
      return _unchanged(err.message);
    }
  }

  // Refused by the policy: the gate says so, and nothing is looked up.
  if (permission == ToolPermission.deny) return refused(null);
  switch (await consent.prepare(input, o.control?.undo != null)) {
    case ConsentAnswer(:final answer):
      return answer;
    case ConsentAsk(:final change, :final key, :final apply, :final back):
      if (refusals.count >= _maxRefusals) {
        return _unchanged('the user declined several changes: propose no more in this run');
      }
      if (refusals.asked.contains(key)) {
        return _unchanged('this change was already asked for in this run: do not ask again');
      }
      refusals.asked.add(key);
      final answer = await refused(change, back);
      if (answer != null) {
        refusals.count += 1;
        return answer;
      }
      // An allowed change may be asked for again (a setting switched back and forth).
      refusals.asked.remove(key);
      // Stopped while the person decided: nothing is applied.
      (options.abortSignal ?? o.signal)?.throwIfAborted();
      final journal = o.control?.undo;
      o.countCall();
      // Counted as one that cannot be undone, unless the change itself is on record.
      final kept = journal?.begin(name, false);
      final settle = writes == null ? null : beginWrite(writes, name, input);
      var begun = false;
      UndoRecord? record;
      try {
        final output = await apply((waited) {
          // Stopped while it waited for its turn, or since the person allowed it: not made.
          if (journal != null || waited) {
            (options.abortSignal ?? o.signal)?.throwIfAborted();
          }
          // Recorded before the app changes anything.
          if (back != null) record = kept?.record(back, told);
          begun = true;
          return record;
        });
        settle?.call((output: output));
        final done = output is Map && output['changed'] == true;
        // What the tool did not settle itself.
        record?.settle(done ? UndoMade.made : UndoMade.unknown);
        // Without a way back: done, or begun and not known to have finished.
        kept?.end(
          !begun || back != null
              ? UndoCallEnd.nothing
              : (done ? UndoCallEnd.done : UndoCallEnd.failed),
        );
        return output;
      } catch (_) {
        record?.settle(UndoMade.unknown);
        kept?.end(!begun || back != null ? UndoCallEnd.nothing : UndoCallEnd.failed);
        settle?.call();
        rethrow;
      }
  }
};

/// The journal as a file tool of this run asks and tells it: with the names the file tools of its
/// workspace are mounted under.
class _MountedRoom implements UndoRoom, MountedFileNames {
  _MountedRoom(this._fits, this.fileTools);

  final bool Function(int size, UndoSubject of) _fits;

  @override
  final ({String? write, String? delete}) fileTools;

  @override
  bool fits(int size, UndoSubject of) => _fits(size, of);
}

class _MountedUndo extends _MountedRoom implements ToolUndo {
  _MountedUndo(this._kept, ({String? write, String? delete}) names) : super(_kept.fits, names);

  final ToolUndo _kept;

  @override
  UndoRecord record(TaskUndoItem change, [bool? told]) => _kept.record(change, told);
}

/// [execution] of a call the journal keeps: its end is told when it is over.
FutureOr<Object?> _recorded(ToolUndoCall kept, FutureOr<Object?> Function() execution) {
  void failed() => kept.end(UndoCallEnd.failed);
  try {
    final out = execution();
    if (out is! Future<Object?>) {
      kept.end(UndoCallEnd.done);
      return out;
    }
    return out.then<Object?>(
      (value) {
        kept.end(UndoCallEnd.done);
        return value;
      },
      onError: (Object err, StackTrace stack) {
        failed();
        Error.throwWithStackTrace(err, stack);
      },
    );
  } catch (_) {
    failed();
    rethrow;
  }
}

/// Wrap every tool for one run: the consent gate, the tool-call budget, the model-facing output
/// cap, and the run context passed as `options.agentRun`.
ToolSet wrapToolsForRun(ToolSet tools, WrapToolsOptions o) {
  final refusals = _Refusals();
  final sites = o.sites ?? SiteRun();
  final approvalEvents = ApprovalEvents(
    requested: (req) => o.emit(
      ToolApprovalRequestedEvent(
        id: req.id,
        name: req.toolName,
        input: req.input,
        readOnly: req.readOnly,
        step: req.step,
        subagent: req.subagent,
        rule: req.rule,
        summary: req.summary,
        mcpSkills: req.mcpSkills,
        skill: req.skill,
        change: req.change,
        site: req.site,
        siteWrite: req.siteWrite,
        undoable: req.undoable,
      ),
    ),
    resolved:
        ({
          required String id,
          required String name,
          required bool approved,
          String? reason,
          required bool automatic,
        }) => o.emit(
          ToolApprovalResolvedEvent(
            id: id,
            name: name,
            approved: approved,
            reason: reason,
            automatic: automatic,
          ),
        ),
    wait: o.clock?.pause,
  );
  // The site of a call of a tool that asks for sites. One question covers the site and the call's
  // own consent: a rule or a mode that refuses the call is left to the gate, and nobody is asked
  // about the site.
  Future<({bool covered, SiteVerdict? verdict})> approveSite(
    String toolName,
    SiteConsent consent,
    Object? input,
    bool readOnly, {
    AbortSignal? signal,
    String? toolCallId,
  }) async {
    const untouched = (covered: false, verdict: null);
    if (consent.question(input) == null) return untouched;
    final permission = decideToolPermission(
      toolName: toolName,
      readOnly: readOnly,
      mode: o.approval.modeFor(readOnly),
      rules: o.approval.config.rules,
      remembered: o.approval.remembered,
    );
    if (permission == ToolPermission.deny) return untouched;
    final stop = signal ?? o.signal;
    final settled = await settleSite(
      run: sites,
      consent: consent,
      input: input,
      signal: stop,
      wait: o.clock?.pause,
      ask: (site) => askSiteConsent(
        o.approval,
        toolName: toolName,
        input: input,
        readOnly: readOnly,
        step: o.step(),
        subagent: o.subagent,
        toolCallId: toolCallId,
        site: site,
        events: approvalEvents,
        signal: stop,
      ),
    );
    final verdict = settled.verdict;
    if (verdict == null) return untouched;
    // Answered by this call's own question, or refused: no other card. A yes given to another
    // call's question is for the site alone, and this call still passes the gate.
    return (covered: settled.asked || verdict.refused != null, verdict: verdict);
  }

  // The names the file tools are mounted under, by file system: what a way back is judged by.
  final fileNames = Map<VirtualFileSystem, ({String? write, String? delete})>.identity();
  for (final MapEntry(key: name, value: t) in tools.entries) {
    final binding = fileToolBindingOf(t);
    if (binding == null || (binding.op != 'write' && binding.op != 'delete')) continue;
    final names = fileNames[binding.vfs] ?? (write: null, delete: null);
    fileNames[binding.vfs] = (
      write: names.write ?? (binding.op == 'write' ? name : null),
      delete: names.delete ?? (binding.op == 'delete' ? name : null),
    );
  }
  ({String? write, String? delete}) fileToolsOf(AgentTool? t) {
    final vfs = t == null ? null : fileToolBindingOf(t)?.vfs;
    return (vfs == null ? null : fileNames[vfs]) ?? (write: null, delete: null);
  }

  Future<void> gate(
    String toolName,
    Object? input,
    bool readOnly, {
    AbortSignal? signal,
    String? toolCallId,
    ApprovalSummarizer? summarize,
    bool codeExecution = false,
    bool everyTime = false,
    ToolChangeView? change,
    // The way back of a change to the app (`everyTime`).
    UndoableChange? back,
    CallConsent? call,
    // The caller tells the journal of what it changes: without that nothing is called undoable.
    bool records = false,
    void Function()? allowedUndoable,
  }) {
    final journal = readOnly || !records ? null : o.control?.undo;
    // A way back that takes a tool the rules refuse is none.
    bool denies(String tool) =>
        decideToolPermission(
          toolName: tool,
          readOnly: false,
          mode: o.approval.modeFor(false),
          rules: o.approval.config.rules,
        ) ==
        ToolPermission.deny;
    FutureOr<bool> Function()? canUndo;
    if (journal != null) {
      if (everyTime) {
        if (back != null) canUndo = () => journal.fits(back.size, back, denies);
      } else {
        final check = undoCheckOf(tools[toolName]);
        if (check != null) {
          bool fits(int size, UndoSubject of) => journal.fits(size, of, denies);
          final names = fileToolsOf(tools[toolName]);
          canUndo = () => check(input, _MountedRoom(fits, names));
        }
      }
    }
    return gateToolCall(
      o.approval,
      toolName: toolName,
      input: input,
      readOnly: readOnly,
      step: o.step(),
      subagent: o.subagent,
      toolCallId: toolCallId,
      summarize: summarize,
      // A call that runs code while the run acts on an MCP server's skill is always asked.
      codeExecution: codeExecution,
      mcpSkills: codeExecution ? o.mcpSkills?.call() : null,
      everyTime: everyTime,
      change: change,
      call: call,
      canUndo: canUndo,
      allowedUndoable: allowedUndoable,
      events: approvalEvents,
      signal: signal ?? o.signal,
    );
  }

  final out = <String, AgentTool>{};
  for (final entry in tools.entries) {
    final name = entry.key;
    final t = entry.value;
    final execute = t.execute;
    final builtin = o.builtins.contains(name);
    final readOnly = builtin || t.readOnly;
    // A tool that says it call by call (`web_fetch` with a site to write to).
    final perCall = builtin ? null : callConsentSourceOf(t);
    final consent = consentEveryTimeOf(t);
    if (consent != null) {
      out[name] = t.copyWith(
        toModelOutput: o.maxToolOutputChars > 0
            ? limitModelOutput(t.toModelOutput, o.maxToolOutputChars)
            : null,
        execute: _consented(
          o,
          name,
          readOnly,
          consent,
          (input, change, signal, toolCallId, back, allowedUndoable) => gate(
            name,
            input,
            readOnly,
            signal: signal,
            toolCallId: toolCallId,
            everyTime: true,
            change: change,
            back: back,
            records: true,
            allowedUndoable: allowedUndoable,
          ),
          refusals,
        ),
      );
      continue;
    }
    ToolExecute? wrapped;
    if (execute != null) {
      // `site`: what `approveSite` found - the verdict for `execute`, and whether the gate is
      // still to be passed.
      FutureOr<Object?> gated(
        Object? input,
        ToolCallOptions options, [
        ({bool covered, SiteVerdict? verdict})? site,
      ]) {
        final own = perCall?.call(input);
        final reads = own?.readOnly ?? readOnly;
        // A read-only or built-in call is never held back or recorded.
        final writes = reads ? null : o.stepWrites?.call();
        // Before the gate and the budget: a call that is not made costs neither.
        final earlier = replayedWrite(writes, name, input);
        if (earlier != null) return replayOutput(earlier.output);
        FutureOr<Object?> call(bool told) {
          if (!builtin) o.countCall();
          final journal = reads ? null : o.control?.undo;
          final kept = journal?.begin(name, undoCheckOf(t) != null, told);
          final agentRun = ToolRunContext(
            emit: o.emit,
            step: o.step(),
            signal: o.signal,
            addUsage: o.addUsage,
            usage: o.usage,
            approve: (toolName, toolInput, ro, [summarize]) =>
                gate(toolName, toolInput, ro, summarize: summarize),
            approveCall: (toolName, toolInput, ro, call) =>
                gate(toolName, toolInput, ro, call: call),
            runId: o.runId,
            sessionId: o.sessionId,
            clock: o.clock,
            holdForTurn: o.holdForTurn,
            runKey: o.runKey,
            askUser: o.askUser,
            control: o.control,
            spawn: o.spawn,
            subagent: o.subagent,
            delegated: o.delegated,
            elicitations: o.elicitations,
            mcpSkills: o.mcpSkills,
            fetched: o.fetched,
            sessionLocks: o.sessionLocks,
            pictures: o.pictures,
            sites: sites,
            approveSite: approveSite,
            approveRecorded: kept == null
                ? null
                : (toolName, toolInput, ro) async {
                    var told = false;
                    await gate(
                      toolName,
                      toolInput,
                      ro,
                      records: true,
                      allowedUndoable: () => told = true,
                    );
                    return told;
                  },
            undo: kept == null ? null : _MountedUndo(kept, fileToolsOf(t)),
          );
          final forTool = options.withRun(agentRun);
          final verdict = site?.verdict;
          if (verdict != null) markSiteVerdict(forTool, verdict);
          if (kept == null) return execute(input, forTool);
          return _recorded(kept, () => execute(input, forTool));
        }

        FutureOr<Object?> run([bool told = false]) {
          if (writes == null) return call(told);
          final signal = options.abortSignal;
          final settle = beginWrite(writes, name, input);
          return Future.sync(() => call(told)).then(
            (value) {
              settle((output: value));
              return value;
            },
            onError: (Object err, StackTrace stack) {
              // A call the step was stopped under has an unknown outcome.
              settle(null, signal?.aborted ?? false);
              Error.throwWithStackTrace(err, stack);
            },
          );
        }

        if (builtin) return run();
        final permission = decideToolPermission(
          toolName: name,
          readOnly: reads,
          mode: o.approval.modeFor(reads),
          rules: o.approval.config.rules,
          remembered: o.approval.remembered,
          grant: own?.grant,
          codeExecution: t.codeExecution,
          mcpSkills: t.codeExecution ? o.mcpSkills?.call() : null,
        );
        if (permission == ToolPermission.allow || (site?.covered ?? false)) return run();
        var told = false;
        return gate(
          name,
          input,
          reads,
          signal: options.abortSignal,
          toolCallId: options.toolCallId,
          summarize: t.approvalSummary,
          codeExecution: t.codeExecution,
          call: own,
          records: true,
          allowedUndoable: () => told = true,
        ).then((_) => run(told));
      }

      final consentOfSite = builtin ? null : siteConsentOf(t);
      wrapped = consentOfSite == null
          ? gated
          : (input, options) {
              if (consentOfSite.question(input) == null) return gated(input, options);
              return approveSite(
                name,
                consentOfSite,
                input,
                perCall?.call(input).readOnly ?? readOnly,
                signal: options.abortSignal,
                toolCallId: options.toolCallId,
              ).then((site) => gated(input, options, site));
            };
    }
    out[name] = t.copyWith(
      toModelOutput: o.maxToolOutputChars > 0
          ? limitModelOutput(t.toModelOutput, o.maxToolOutputChars)
          : null,
      execute: wrapped,
    );
  }
  return out;
}

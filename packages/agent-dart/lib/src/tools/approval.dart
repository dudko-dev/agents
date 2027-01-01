// Tool consent (`tools/approval.ts`). Every tool call passes a gate that decides allow / ask /
// deny:
//
// - `autopilot`   - run everything (default; explicit `rules` still apply);
// - `ask-writes`  - run read-only tools, ask before anything that may change state;
// - `ask-all`     - ask before every call;
// - `read-only`   - run read-only tools, refuse the rest without asking.
//
// A tool is read-only when the host marked it. Unknown = may write: the safe assumption.
// A security boundary: every rule here has a test (test/approval_test.dart) and a mutation check.

import 'dart:async';

import '../abort.dart';
import '../loop_types.dart';
import '../mcp/skills.dart' show McpSkillGrants;
import 'consent_mark.dart';
import 'site_consent.dart';
import 'site_keys.dart' show EgressSiteWrite;
import 'tool.dart';

enum ToolApprovalMode {
  autopilot('autopilot'),
  askWrites('ask-writes'),
  askAll('ask-all'),
  readOnly('read-only');

  const ToolApprovalMode(this.wire);
  final String wire;

  static ToolApprovalMode parse(String v) => ToolApprovalMode.values.firstWhere(
    (m) => m.wire == v,
    orElse: () => throw ArgumentError('unknown tool approval mode "$v"'),
  );
}

/// 'allow' | 'ask' | 'deny'
enum ToolPermission { allow, ask, deny }

class ToolApprovalRequest {
  ToolApprovalRequest({
    required this.id,
    required this.toolName,
    required this.input,
    required this.readOnly,
    this.step,
    this.subagent,
    this.rule,
    this.toolCallId,
    this.summary,
    this.mcpSkills,
    this.skill,
    this.app,
    this.change,
    this.site,
    this.siteWrite,
    this.undoable,
  });

  /// Unique per request - echo it back from a UI.
  final String id;
  final String toolName;
  final Object? input;
  final bool readOnly;
  final PlanStep? step;
  final ({String id, int depth})? subagent;

  /// Set when an explicit `'ask'` rule asked: its name or pattern. Asked EVERY time.
  final String? rule;
  final String? toolCallId;

  /// The tool's own summary of the call, cleaned and capped.
  final String? summary;

  /// Set when the call runs code while the run acts on skills an MCP server served: those skills,
  /// by name. Such a call is ALWAYS asked, whatever the mode, a rule or an "always allow" say.
  final List<String>? mcpSkills;

  /// Set when the request is not about a tool call but about an MCP server's skill that is about
  /// to enter the model's context (`toolName` is `load_skill`): the TypeScript
  /// `McpSkillConsentView` as JSON - the SERVER's words, to show as plain text.
  final Map<String, Object?>? skill;

  /// Set when the call comes from an MCP App (`Agent.approveAppToolCall`), not the model: the
  /// app's server, the tool's own name there and the app's `ui://` resource. A UI says so.
  final ({String server, String tool, String resourceUri})? app;

  /// Set for a tool that changes the app itself (`createHostSettings`): what would change, built
  /// from the host's own data at the moment of asking - never from the model's words. Show it in
  /// place of the input, and offer no "always allow": such a call is asked EVERY time, whatever
  /// the mode, a rule or `remember` say, so your handler must put it to a person.
  final ToolChangeView? change;

  /// Set when `web_fetch` wants a site that is not on the allow list (`egress.ask`): its host and
  /// full address, from the validated URL. Show these, not the input. `approved` is this call
  /// alone, `remember` is this host from now on (never "always allow web_fetch"), a denial stands
  /// for the run. Asked in every mode, so your handler must put it to a person.
  final EgressSite? site;

  /// Set when the question is about a write by `web_fetch` to a site with access set up
  /// (`egress.siteHeaders`): the method, the full address, the host, the body and the NAMES of
  /// the headers that hold a key (never their values). Approve with `remember: true` for
  /// "Always" - writes to this host, for the agent's life, and nothing else.
  final EgressSiteWrite? siteWrite;

  /// True when the call can be undone: the run is a task of a board with undo
  /// (`createTaskBoard(undo: true)`), the tool says so (`withUndo`) and there is room to keep what
  /// that takes. A card may say so.
  final bool? undoable;
}

/// What one call of a tool means for the gate, where that depends on the input (internal:
/// `web_fetch` with a site it can write to). The tool's own `readOnly` mark says false then.
class CallConsent {
  const CallConsent({this.readOnly, this.refused = false, this.grant, this.siteWrite});

  /// This call changes nothing. Null: the tool's mark says.
  final bool? readOnly;

  /// The tool refuses this call whatever anybody says, and does nothing for it: nobody is asked.
  final bool refused;

  /// What "Always" is remembered under, in place of the tool's name.
  final String? grant;

  /// What the request says of the call ([ToolApprovalRequest.siteWrite]). Throws when the call
  /// cannot be made, and then nobody is asked.
  final Future<EgressSiteWrite> Function(AbortSignal? signal)? siteWrite;
}

typedef CallConsentSource = CallConsent Function(Object? input);

/// Give a tool a per-call consent. A copy (`AgentTool.copyWith`) keeps it. Returns it.
T withCallConsent<T extends AgentTool>(T tool, CallConsentSource of) => tool..callConsent = of;

CallConsentSource? callConsentSourceOf(AgentTool? tool) {
  final of = tool?.callConsent;
  return of is CallConsentSource ? of : null;
}

/// Whether this call of [tool] changes nothing: what the tool says of it, else its mark.
bool isReadOnlyCall(AgentTool? tool, Object? input) =>
    callConsentSourceOf(tool)?.call(input).readOnly ?? (tool?.readOnly ?? false);

/// What the gate hands `onRequest` beside the request: [signal] aborts when the question ends
/// without the host's answer (the bound, a stop, a failed handler).
class ToolApprovalContext {
  const ToolApprovalContext(this.signal);
  final AbortSignal signal;
}

/// A decision: approved or not, why, and "always allow" (`remember`).
class ToolApprovalDecision {
  const ToolApprovalDecision(this.approved, {this.reason, this.remember = false});
  const ToolApprovalDecision.allow({bool remember = false}) : this(true, remember: remember);
  const ToolApprovalDecision.deny([String? reason]) : this(false, reason: reason);
  final bool approved;
  final String? reason;
  final bool remember;
}

typedef ToolApprovalHandler =
    FutureOr<ToolApprovalDecision> Function(ToolApprovalRequest req, ToolApprovalContext ctx);

class ToolApprovalConfig {
  const ToolApprovalConfig({
    this.mode = ToolApprovalMode.autopilot,
    this.rules,
    this.onRequest,
    this.timeoutMs,
  });
  final ToolApprovalMode mode;

  /// Per-tool overrides by exact name or `*` glob. They win over the mode - an explicit 'ask'
  /// still asks under autopilot.
  final Map<String, ToolPermission>? rules;
  final ToolApprovalHandler? onRequest;

  /// No decision within this many ms -> deny. Default 300 000. `0`: no bound. Negative: an error.
  final int? timeoutMs;
}

/// How long a question waits for a decision when `toolApproval.timeoutMs` is not set: 5 minutes.
const toolApprovalTimeoutMs = 300000;
const _maxTimerMs = 2147483647;

/// `toolApproval.timeoutMs` as the gate uses it: absent = 5 minutes; 0 or more than a timer holds
/// = no bound (0); negative = a configuration error.
int resolveApprovalTimeout(int? value) {
  if (value == null) return toolApprovalTimeoutMs;
  if (value < 0) {
    throw ArgumentError(
      'toolApproval.timeoutMs must be a number of milliseconds of at least 0 (0 or Infinity: no limit), got: $value',
    );
  }
  return value == 0 || value > _maxTimerMs ? 0 : value;
}

/// Raised by a denied tool call; recorded as a failed call the replanner sees.
class ToolDeniedError extends NamedError {
  ToolDeniedError([this.reason]);
  final String? reason;
  @override
  String get name => 'ToolDeniedError';
  @override
  String get message =>
      'Tool call denied by the user${reason != null ? ': $reason' : ''}. Do not retry it; continue without it, or report what is blocked.';
}

/// Characters of a summary shown.
const approvalSummaryChars = 4000;

final _invisible = RegExp(
  r'[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]',
);

/// Control characters (newlines and tabs kept) out, capped; null for nothing.
String? cleanApprovalSummary(Object? text) {
  if (text is! String) return null;
  final clean = text.replaceAll(RegExp(r'\r\n?'), '\n').replaceAll(_invisible, '').trim();
  return clean.isEmpty
      ? null
      : (clean.length > approvalSummaryChars ? clean.substring(0, approvalSummaryChars) : clean);
}

RegExp _globToRegExp(String glob) => RegExp('^${glob.split('*').map(RegExp.escape).join('.*')}\$');

/// The most specific matching rule - an exact name, else the longest glob. Pure.
({String pattern, ToolPermission permission})? matchRuleEntry(
  Map<String, ToolPermission>? rules,
  String toolName,
) {
  if (rules == null) return null;
  if (rules.containsKey(toolName)) return (pattern: toolName, permission: rules[toolName]!);
  ({int len, String pattern, ToolPermission permission})? best;
  for (final e in rules.entries) {
    if (!e.key.contains('*')) continue;
    if (!_globToRegExp(e.key).hasMatch(toolName)) continue;
    final len = e.key.replaceAll('*', '').length;
    if (best == null || len > best.len) best = (len: len, pattern: e.key, permission: e.value);
  }
  return best == null ? null : (pattern: best.pattern, permission: best.permission);
}

ToolPermission? matchRule(Map<String, ToolPermission>? rules, String toolName) =>
    matchRuleEntry(rules, toolName)?.permission;

ToolPermission _modeDecision(ToolApprovalMode mode, bool readOnly) => switch (mode) {
  ToolApprovalMode.autopilot => ToolPermission.allow,
  ToolApprovalMode.readOnly => readOnly ? ToolPermission.allow : ToolPermission.deny,
  ToolApprovalMode.askWrites => readOnly ? ToolPermission.allow : ToolPermission.ask,
  ToolApprovalMode.askAll => ToolPermission.ask,
};

/// What the gate does for one call, before any human is involved. Pure. Order: the most
/// specific RULE ('deny' refuses, 'ask' asks every time, 'allow' runs); the MODE refusing the
/// call (no grant outranks it); a remembered "always allow"; the mode's default. Then two rules
/// that only ever tighten: a tool that changes the app itself ([everyTime], the tools of
/// `createHostSettings`), and a call that runs code while the run acts on an MCP server's skill,
/// are asked when they would have been allowed - by the mode, a rule or an "always allow" alike.
/// A deny stays a deny.
ToolPermission decideToolPermission({
  required String toolName,
  required bool readOnly,
  required ToolApprovalMode mode,
  Map<String, ToolPermission>? rules,
  Set<String>? remembered,
  String? grant,
  bool codeExecution = false,
  List<String>? mcpSkills,
  bool everyTime = false,
}) {
  final permission = _decideByPolicy(
    toolName: toolName,
    readOnly: readOnly,
    mode: mode,
    rules: rules,
    remembered: remembered,
    grant: grant,
  );
  if (permission != ToolPermission.allow) return permission;
  return everyTime || (codeExecution && (mcpSkills?.isNotEmpty ?? false))
      ? ToolPermission.ask
      : permission;
}

ToolPermission _decideByPolicy({
  required String toolName,
  required bool readOnly,
  required ToolApprovalMode mode,
  Map<String, ToolPermission>? rules,
  Set<String>? remembered,
  String? grant,
}) {
  final rule = matchRule(rules, toolName);
  if (rule != null) return rule;
  final byMode = _modeDecision(mode, readOnly);
  if (byMode == ToolPermission.deny) return ToolPermission.deny;
  return remembered?.contains(grant ?? toolName) == true ? ToolPermission.allow : byMode;
}

/// Mutable approval state shared by every run of one agent.
class ApprovalState {
  ApprovalState(ToolApprovalConfig? config)
    : config = config ?? const ToolApprovalConfig(),
      mode = config?.mode ?? ToolApprovalMode.autopilot,
      timeoutMs = resolveApprovalTimeout(config?.timeoutMs);
  ToolApprovalMode mode;
  final ToolApprovalConfig config;

  /// The mode one call is judged by: a run's may judge reads by another mode than writes
  /// (`run_approval.dart`).
  ToolApprovalMode modeFor(bool readOnly) => mode;

  /// The wait's bound: 0 = none.
  final int timeoutMs;

  /// Tools the user chose to "always allow".
  final Set<String> remembered = {};

  /// What a person allowed of MCP servers' skills for the agent's life (helpers share it).
  final McpSkillGrants mcpSkillGrants = McpSkillGrants();
}

int _seq = 0;

/// The gate's events, and the run's clock to pause while a person decides.
class ApprovalEvents {
  ApprovalEvents({required this.requested, required this.resolved, this.wait});
  final void Function(ToolApprovalRequest req) requested;
  final void Function({
    required String id,
    required String name,
    required bool approved,
    String? reason,
    required bool automatic,
  })
  resolved;
  final void Function() Function()? wait;
}

/// Run the gate for one call. Completes when the call may proceed; throws [ToolDeniedError]
/// otherwise. [canUndo] is asked only when a person is: the request then says `undoable`, and
/// [allowedUndoable] is told when that request was allowed.
Future<void> gateToolCall(
  ApprovalState state, {
  required String toolName,
  required Object? input,
  required bool readOnly,
  PlanStep? step,
  ({String id, int depth})? subagent,
  String? toolCallId,
  ApprovalSummarizer? summarize,
  bool codeExecution = false,
  List<String>? mcpSkills,
  ({String server, String tool, String resourceUri})? app,
  bool everyTime = false,
  ToolChangeView? change,
  CallConsent? call,
  FutureOr<bool> Function()? canUndo,
  void Function()? allowedUndoable,
  required ApprovalEvents events,
  AbortSignal? signal,
}) async {
  final mode = state.modeFor(readOnly);
  final permission = decideToolPermission(
    toolName: toolName,
    readOnly: readOnly,
    mode: mode,
    rules: state.config.rules,
    remembered: state.remembered,
    grant: call?.grant,
    codeExecution: codeExecution,
    mcpSkills: mcpSkills,
    everyTime: everyTime,
  );
  // A call the tool refuses anyway is left to it: a question about it would promise it.
  if (permission == ToolPermission.allow ||
      (permission == ToolPermission.ask && (call?.refused ?? false))) {
    return;
  }
  // Asked only because the run acts on an MCP server's skill: the request says which.
  final bySkill =
      codeExecution &&
      (mcpSkills?.isNotEmpty ?? false) &&
      _decideByPolicy(
            toolName: toolName,
            readOnly: readOnly,
            mode: mode,
            rules: state.config.rules,
            remembered: state.remembered,
            grant: call?.grant,
          ) ==
          ToolPermission.allow;
  _seq += 1;
  final id = 'approval-${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}-$_seq';
  if (permission == ToolPermission.deny) {
    final reason =
        state.mode == ToolApprovalMode.readOnly && matchRule(state.config.rules, toolName) == null
        ? 'the agent is in read-only mode'
        : 'blocked by policy';
    events.resolved(id: id, name: toolName, approved: false, reason: reason, automatic: true);
    throw ToolDeniedError(reason);
  }
  final onRequest = state.config.onRequest;
  if (onRequest == null) {
    final reason = bySkill
        ? "code runs only with a person's approval while the run acts on an MCP server's skill, and no approval handler is configured"
        : 'no approval handler configured';
    events.resolved(id: id, name: toolName, approved: false, reason: reason, automatic: true);
    throw ToolDeniedError(reason);
  }
  final byRule = matchRuleEntry(state.config.rules, toolName);
  String? summary;
  if (summarize != null) {
    try {
      summary = cleanApprovalSummary(await summarize(input));
    } catch (_) {
      summary = null;
    }
  }
  // Unlike the summary, part of what is decided: without it the call is not put at all.
  final siteWrite = await call?.siteWrite?.call(signal);
  var undoable = false;
  // Not awaited at all where there is no journal: nothing of the gate's timing changes then.
  if (canUndo != null) {
    try {
      undoable = await canUndo();
    } catch (_) {
      undoable = false;
    }
  }
  final req = ToolApprovalRequest(
    id: id,
    toolName: toolName,
    input: input,
    readOnly: readOnly,
    step: step,
    subagent: subagent,
    rule: byRule?.permission == ToolPermission.ask ? byRule!.pattern : null,
    toolCallId: toolCallId,
    summary: summary,
    mcpSkills: bySkill ? mcpSkills : null,
    app: app,
    change: change,
    siteWrite: siteWrite,
    undoable: undoable ? true : null,
  );
  events.requested(req);
  final asked = AbortController();
  final resume = events.wait?.call();
  ToolApprovalDecision decision;
  try {
    decision = await withDeadline(
      Future.sync(() => onRequest(req, ToolApprovalContext(asked.signal))),
      state.timeoutMs,
      signal,
    );
  } catch (err) {
    asked.abort(err);
    resume?.call();
    final reason = errorMessage(err);
    events.resolved(id: id, name: toolName, approved: false, reason: reason, automatic: true);
    throw ToolDeniedError(reason);
  }
  resume?.call();
  if (decision.approved && decision.remember) state.remembered.add(call?.grant ?? toolName);
  events.resolved(
    id: id,
    name: toolName,
    approved: decision.approved,
    reason: decision.reason,
    automatic: false,
  );
  if (!decision.approved) throw ToolDeniedError(decision.reason);
  if (undoable) allowedUndoable?.call();
}

/// Put a question no policy answers to `onRequest`, under the same `timeoutMs` and events as a tool
/// call. Answers with who gave the answer; throws only when the run was stopped.
Future<SiteDecision> _askPerson(
  ApprovalState state,
  String name,
  ToolApprovalRequest Function(String id) request,
  ApprovalEvents events,
  AbortSignal? signal,
) async {
  _seq += 1;
  final id = 'approval-${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}-$_seq';
  final onRequest = state.config.onRequest;
  if (onRequest == null) {
    const reason = 'no approval handler configured';
    events.resolved(id: id, name: name, approved: false, reason: reason, automatic: true);
    return (approved: false, remember: false, reason: reason, by: 'no-handler');
  }
  final req = request(id);
  events.requested(req);
  final asked = AbortController();
  final resume = events.wait?.call();
  ToolApprovalDecision decision;
  try {
    decision = await withDeadline(
      Future.sync(() => onRequest(req, ToolApprovalContext(asked.signal))),
      state.timeoutMs,
      signal,
    );
  } catch (err) {
    asked.abort(err);
    resume?.call();
    final reason = errorMessage(err);
    events.resolved(id: id, name: name, approved: false, reason: reason, automatic: true);
    if (signal?.aborted == true) rethrow;
    return (approved: false, remember: false, reason: reason, by: 'no-answer');
  }
  resume?.call();
  events.resolved(
    id: id,
    name: name,
    approved: decision.approved,
    reason: decision.reason,
    automatic: false,
  );
  return (
    approved: decision.approved,
    remember: decision.remember,
    reason: decision.reason,
    by: 'person',
  );
}

/// Ask the person whether an MCP server's skill may enter the model's context (the request carries
/// `skill`, `toolName` is `load_skill`): no mode, no rule and no "always allow" of the tools' - a
/// yes with `remember` is "Always for this server", kept by the caller.
Future<({bool approved, bool remember, String? reason, String by})> askMcpSkillConsent(
  ApprovalState state, {
  required Object? input,
  required Map<String, Object?> skill,
  PlanStep? step,
  ({String id, int depth})? subagent,
  required ApprovalEvents events,
  AbortSignal? signal,
}) => _askPerson(
  state,
  'load_skill',
  (id) => ToolApprovalRequest(
    id: id,
    toolName: 'load_skill',
    input: input,
    readOnly: true,
    step: step,
    subagent: subagent,
    skill: skill,
  ),
  events,
  signal,
);

/// Ask the person about a site that is not on the allow list (`egress.ask`; the request carries
/// `site`, `toolName` is the tool's): no mode, no rule and no "always allow" of the tool's answers
/// it. A yes with `remember` is "Always for this host", kept by the caller.
Future<SiteDecision> askSiteConsent(
  ApprovalState state, {
  required String toolName,
  required Object? input,
  required bool readOnly,
  PlanStep? step,
  ({String id, int depth})? subagent,
  String? toolCallId,
  required EgressSite site,
  required ApprovalEvents events,
  AbortSignal? signal,
}) => _askPerson(
  state,
  toolName,
  (id) => ToolApprovalRequest(
    id: id,
    toolName: toolName,
    input: input,
    readOnly: readOnly,
    step: step,
    subagent: subagent,
    toolCallId: toolCallId,
    site: site,
  ),
  events,
  signal,
);

/// [p] bounded by [timeoutMs] (0 = no bound) and [signal]: a TimeoutError / AbortError named
/// like the Web's.
Future<T> withDeadline<T>(Future<T> p, int timeoutMs, AbortSignal? signal) {
  if (!(timeoutMs > 0) && signal == null) return p;
  final c = Completer<T>();
  Timer? timer;
  void Function()? remove;
  void done() {
    timer?.cancel();
    remove?.call();
  }

  if (signal?.aborted == true) {
    p.ignore();
    return Future.error(AbortError('the run was stopped while waiting for approval'));
  }
  remove = signal?.addListener(() {
    done();
    if (!c.isCompleted) {
      c.completeError(AbortError('the run was stopped while waiting for approval'));
    }
  });
  if (timeoutMs > 0) {
    timer = Timer(Duration(milliseconds: timeoutMs), () {
      done();
      if (!c.isCompleted) {
        c.completeError(TimeoutError('no approval decision within $timeoutMs ms'));
      }
    });
  }
  p.then(
    (v) {
      done();
      if (!c.isCompleted) c.complete(v);
    },
    onError: (Object e, StackTrace st) {
      done();
      if (!c.isCompleted) c.completeError(e, st);
    },
  );
  return c.future;
}

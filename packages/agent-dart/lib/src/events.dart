// The agent's event stream (`events.ts`): every event is a class of a sealed hierarchy whose
// `toJson()` is exactly the object the TypeScript core emits - `type` first, optional fields left
// out when absent - so a UI, a log or a conformance runner reads the two cores the same way.

import 'json.dart';
import 'limits.dart';
import 'loop_types.dart';
import 'tools/consent_mark.dart';
import 'tools/site_consent.dart' show EgressSite;
import 'tools/site_keys.dart' show EgressSiteWrite;

typedef ReplanMode = String; // 'continue' | 'revise' | 'finish'

/// The four stages (`Phase`).
enum Phase { plan, execute, replan, synthesize }

/// What a `usage` event is charged to (`UsagePhase`): the stages plus compaction, subagents,
/// the decision model, media, search, and `'app'`: a call outside any run - an MCP App's completion
/// (`sampleForApp`), `decide`.
typedef UsagePhase = String;

/// An event of a run. `seq` / `attempt` order a run's events (set by the runner when it emits:
/// `attempt` 1 for a fresh run, `seq` from 1).
sealed class AgentEvent {
  AgentEvent();

  String get type;
  int? seq;
  int? attempt;

  /// The event's own fields, without `type`, `seq` and `attempt`.
  Map<String, Object?> body();

  Map<String, Object?> toJson() =>
      compact({'type': type, ...body(), 'seq': seq, 'attempt': attempt});

  @override
  String toString() => jsonStringify(toJson());
}

class RunStartEvent extends AgentEvent {
  RunStartEvent({required this.goal, this.runId, this.resumed});
  final String goal;
  final String? runId;

  /// `{ completedSteps, remainingSteps }` when it continues a checkpointed run.
  final ({int completedSteps, int remainingSteps})? resumed;
  @override
  String get type => 'run.start';
  @override
  Map<String, Object?> body() => compact({
    'goal': goal,
    'runId': runId,
    'resumed': resumed == null
        ? null
        : {'completedSteps': resumed!.completedSteps, 'remainingSteps': resumed!.remainingSteps},
  });
}

class PlanCreatedEvent extends AgentEvent {
  PlanCreatedEvent(this.plan);
  final Plan plan;
  @override
  String get type => 'plan.created';
  @override
  Map<String, Object?> body() => {'plan': plan.toJson()};
}

class PlanStepAddedEvent extends AgentEvent {
  PlanStepAddedEvent(this.step, this.index);
  final PlanStep step;
  final int index;
  @override
  String get type => 'plan.step-added';
  @override
  Map<String, Object?> body() => {'step': step.toJson(), 'index': index};
}

class PlanRevisedEvent extends AgentEvent {
  PlanRevisedEvent(this.plan, this.reason);
  final Plan plan;
  final String reason;
  @override
  String get type => 'plan.revised';
  @override
  Map<String, Object?> body() => {'plan': plan.toJson(), 'reason': reason};
}

class TriageDecidedEvent extends AgentEvent {
  TriageDecidedEvent({required this.planning, required this.reason, required this.by, this.mode});
  final bool planning;
  final String reason;

  /// 'decision-model' | 'model' | 'fallback'
  final String by;

  /// `mode: 'auto'` only: 'orchestrator' when the request is laid out as a graph.
  final String? mode;
  @override
  String get type => 'triage.decided';
  @override
  Map<String, Object?> body() =>
      compact({'planning': planning, 'reason': reason, 'by': by, 'mode': mode});
}

class StepStartEvent extends AgentEvent {
  StepStartEvent({
    required this.step,
    required this.index,
    required this.total,
    this.tier,
    this.model,
    this.tierReason,
  });
  final PlanStep step;
  final int index;
  final int total;
  final ModelTier? tier;
  final String? model;
  final TierReason? tierReason;
  @override
  String get type => 'step.start';
  @override
  Map<String, Object?> body() => compact({
    'step': step.toJson(),
    'index': index,
    'total': total,
    'tier': tier?.name,
    'model': model,
    'tierReason': tierReason == null ? null : tierReasonName(tierReason!),
  });
}

class StepEscalatedEvent extends AgentEvent {
  StepEscalatedEvent({
    required this.step,
    required this.from,
    required this.to,
    required this.model,
    required this.reason,
  });
  final PlanStep step;
  final ModelTier from;
  final ModelTier to;
  final String model;
  final EscalationReason reason;
  @override
  String get type => 'step.escalated';
  @override
  Map<String, Object?> body() => {
    'step': step.toJson(),
    'from': from.name,
    'to': to.name,
    'model': model,
    'reason': reason.wire,
  };
}

class StepTextDeltaEvent extends AgentEvent {
  StepTextDeltaEvent(this.step, this.delta);
  final PlanStep step;
  final String delta;
  @override
  String get type => 'step.text-delta';
  @override
  Map<String, Object?> body() => {'step': step.toJson(), 'delta': delta};
}

class StepReasoningDeltaEvent extends AgentEvent {
  StepReasoningDeltaEvent(this.step, this.delta);
  final PlanStep step;
  final String delta;
  @override
  String get type => 'step.reasoning-delta';
  @override
  Map<String, Object?> body() => {'step': step.toJson(), 'delta': delta};
}

class StepToolCallEvent extends AgentEvent {
  StepToolCallEvent(this.step, this.name, this.input, {this.callId});
  final PlanStep step;
  final String name;
  final Object? input;

  /// The id the tool is called with (`toolCallId`), the same in the call's result. Null in the
  /// prompted tool mode, where a call has none.
  final String? callId;
  @override
  String get type => 'step.tool-call';
  @override
  Map<String, Object?> body() => {
    'step': step.toJson(),
    'name': name,
    'input': toJsonValue(input),
    'callId': ?callId,
  };
}

class StepToolResultEvent extends AgentEvent {
  StepToolResultEvent(this.step, this.name, this.output, this.ok, {this.callId});
  final PlanStep step;
  final String name;
  final Object? output;
  final bool ok;

  /// The call's ([StepToolCallEvent.callId]).
  final String? callId;
  @override
  String get type => 'step.tool-result';
  @override
  Map<String, Object?> body() => {
    'step': step.toJson(),
    'name': name,
    'output': toJsonValue(output),
    'ok': ok,
    'callId': ?callId,
  };
}

class StepCompleteEvent extends AgentEvent {
  StepCompleteEvent(this.step, this.result);
  final PlanStep step;
  final StepResult result;
  @override
  String get type => 'step.complete';
  @override
  Map<String, Object?> body() => {'step': step.toJson(), 'result': result.toJson()};
}

/// Why the replanner was consulted.
enum ReplanCause {
  llmDecision('llm-decision'),
  userMessage('user-message'),
  userAnswer('user-answer'),
  decisionModel('decision-model');

  const ReplanCause(this.wire);
  final String wire;
}

class ReplanDecisionEvent extends AgentEvent {
  ReplanDecisionEvent({
    required this.mode,
    required this.reason,
    this.byUser = false,
    this.cause,
    this.failed = false,
    this.confidence,
  });
  final ReplanMode mode;
  final String reason;
  final bool byUser;
  final ReplanCause? cause;
  final bool failed;
  final double? confidence;
  @override
  String get type => 'replan.decision';
  @override
  Map<String, Object?> body() => compact({
    'mode': mode,
    'reason': reason,
    'byUser': byUser ? true : null,
    'cause': cause?.wire,
    'failed': failed ? true : null,
    'confidence': confidence,
  });
}

class FinalTextDeltaEvent extends AgentEvent {
  FinalTextDeltaEvent(this.delta);
  final String delta;
  @override
  String get type => 'final.text-delta';
  @override
  Map<String, Object?> body() => {'delta': delta};
}

class FinalReasoningDeltaEvent extends AgentEvent {
  FinalReasoningDeltaEvent(this.delta);
  final String delta;
  @override
  String get type => 'final.reasoning-delta';
  @override
  Map<String, Object?> body() => {'delta': delta};
}

class FinalEvent extends AgentEvent {
  FinalEvent(this.text);
  final String text;
  @override
  String get type => 'final';
  @override
  Map<String, Object?> body() => {'text': text};
}

class UsageEvent extends AgentEvent {
  UsageEvent(this.phase, this.usage);
  final UsagePhase phase;
  final Usage usage;
  @override
  String get type => 'usage';
  @override
  Map<String, Object?> body() => {'phase': phase, 'usage': usage.toJson()};
}

class RetryEvent extends AgentEvent {
  RetryEvent(this.phase, this.attemptNo, this.error);
  final Phase phase;

  /// The retry's attempt (`attempt` in the TypeScript event - here named apart from the run's
  /// attempt number the runner stamps on every event).
  final int attemptNo;
  final String error;
  @override
  String get type => 'retry';
  @override
  Map<String, Object?> body() => {'phase': phase.name, 'attempt': attemptNo, 'error': error};

  // The TypeScript runner numbers an event with `{ ...event, seq, attempt }`: the RUN's attempt
  // overwrites the retry's own, so that is what a consumer reads there. Kept the same.
  @override
  Map<String, Object?> toJson() =>
      compact({'type': type, ...body(), 'seq': seq, 'attempt': attempt ?? attemptNo});
}

class BudgetExceededEvent extends AgentEvent {
  BudgetExceededEvent(this.breach);
  final LimitBreach breach;
  @override
  String get type => 'budget.exceeded';
  @override
  Map<String, Object?> body() => breach.toJson();
}

class ContextCompactedEvent extends AgentEvent {
  ContextCompactedEvent({
    required this.scope,
    required this.beforeTokens,
    required this.afterTokens,
    this.fallback = false,
  });

  /// 'history' | 'trace' | 'tool-results'
  final String scope;
  final int beforeTokens;
  final int afterTokens;

  /// No summary could be written: the older part was shortened without one.
  final bool fallback;
  @override
  String get type => 'context.compacted';
  @override
  Map<String, Object?> body() => {
    'scope': scope,
    'beforeTokens': beforeTokens,
    'afterTokens': afterTokens,
    if (fallback) 'fallback': true,
  };
}

class ToolsDiscoveredEvent extends AgentEvent {
  ToolsDiscoveredEvent({this.step, required this.query, required this.names});
  final PlanStep? step;
  final String query;
  final List<String> names;
  @override
  String get type => 'tools.discovered';
  @override
  Map<String, Object?> body() => compact({'step': step?.toJson(), 'query': query, 'names': names});
}

class ToolApprovalRequestedEvent extends AgentEvent {
  ToolApprovalRequestedEvent({
    required this.id,
    required this.name,
    required this.input,
    required this.readOnly,
    this.step,
    this.subagent,
    this.rule,
    this.summary,
    this.mcpSkills,
    this.skill,
    this.app,
    this.change,
    this.site,
    this.siteWrite,
    this.undoable,
  });
  final String id;
  final String name;
  final Object? input;
  final bool readOnly;
  final PlanStep? step;
  final ({String id, int depth})? subagent;
  final String? rule;
  final String? summary;

  /// See `ToolApprovalRequest.mcpSkills`.
  final List<String>? mcpSkills;

  /// Set when the request is about an MCP server's skill about to enter the model's context, not
  /// a tool call (see `ToolApprovalRequest.skill`): the server's words, as plain text.
  final Map<String, Object?>? skill;

  /// Set when an MCP App asks (`Agent.approveAppToolCall`), not the model.
  final ({String server, String tool, String resourceUri})? app;

  /// Set when the call would change the app itself: what and how, from the host's data (see
  /// `ToolApprovalRequest.change`). Asked every time.
  final ToolChangeView? change;

  /// Set when `web_fetch` wants a site that is not on the allow list (see
  /// `ToolApprovalRequest.site`).
  final EgressSite? site;

  /// Set when `web_fetch` wants to write to a site with access set up (see
  /// `ToolApprovalRequest.siteWrite`).
  final EgressSiteWrite? siteWrite;

  /// True when the call can be undone (see `ToolApprovalRequest.undoable`).
  final bool? undoable;
  @override
  String get type => 'tool.approval-requested';
  @override
  Map<String, Object?> body() => compact({
    'id': id,
    'name': name,
    'input': toJsonValue(input),
    'readOnly': readOnly,
    'step': step?.toJson(),
    'subagent': subagent == null ? null : {'id': subagent!.id, 'depth': subagent!.depth},
    'app': app == null
        ? null
        : {'server': app!.server, 'tool': app!.tool, 'resourceUri': app!.resourceUri},
    'mcpSkills': mcpSkills,
    'skill': skill,
    'rule': rule,
    'summary': summary,
    'change': change?.toJson(),
    'site': site?.toJson(),
    'siteWrite': siteWrite?.toJson(),
    'undoable': undoable,
  });
}

class ToolApprovalResolvedEvent extends AgentEvent {
  ToolApprovalResolvedEvent({
    required this.id,
    required this.name,
    required this.approved,
    this.reason,
    required this.automatic,
  });
  final String id;
  final String name;
  final bool approved;
  final String? reason;
  final bool automatic;
  @override
  String get type => 'tool.approval-resolved';
  @override
  Map<String, Object?> body() => compact({
    'id': id,
    'name': name,
    'approved': approved,
    'reason': reason,
    'automatic': automatic,
  });
}

/// One option of an `ask_user` question.
class AskUserOption {
  const AskUserOption({required this.label, this.description});
  final String label;
  final String? description;
  Map<String, Object?> toJson() => compact({'label': label, 'description': description});
}

class UserQuestionAskedEvent extends AgentEvent {
  UserQuestionAskedEvent({
    required this.id,
    required this.question,
    required this.options,
    required this.multiple,
    required this.allowOther,
    this.step,
    this.subagent,
  });
  final String id;
  final String question;
  final List<AskUserOption> options;
  final bool multiple;
  final bool allowOther;
  final PlanStep? step;
  final ({String id, int depth})? subagent;
  @override
  String get type => 'user.question-asked';
  @override
  Map<String, Object?> body() => compact({
    'id': id,
    'question': question,
    'options': [for (final o in options) o.toJson()],
    'multiple': multiple,
    'allowOther': allowOther,
    'step': step?.toJson(),
    'subagent': subagent == null ? null : {'id': subagent!.id, 'depth': subagent!.depth},
  });
}

class UserQuestionAnsweredEvent extends AgentEvent {
  UserQuestionAnsweredEvent({
    required this.id,
    required this.action,
    required this.automatic,
    this.choice,
    this.reason,
  });
  final String id;

  /// 'choice' | 'other' | 'declined' | 'timeout' | 'stopped'
  final String action;
  final bool automatic;
  final List<String>? choice;

  /// 'handler-error' | 'invalid-answer' | 'cannot-park'
  final String? reason;
  @override
  String get type => 'user.question-answered';
  @override
  Map<String, Object?> body() => compact({
    'id': id,
    'action': action,
    'automatic': automatic,
    'choice': choice,
    'reason': reason,
  });
}

class MessageQueuedEvent extends AgentEvent {
  MessageQueuedEvent(this.id, this.text, {this.origin});
  final String id;
  final String text;

  /// 'another-tab': another instance of the app sent it (the session relay), not this host.
  final String? origin;
  @override
  String get type => 'message.queued';
  @override
  Map<String, Object?> body() => {'id': id, 'text': text, 'origin': ?origin};
}

class MessageDeliveredEvent extends AgentEvent {
  MessageDeliveredEvent(this.id, this.text, this.at, {this.origin});
  final String id;
  final String text;

  /// 'round' | 'step' | 'final'. In a graph 'step' is the end of a wave, once the graph editor's
  /// decision about the message is on record.
  final String at;

  /// 'another-tab': another instance of the app sent it (the session relay), not this host.
  final String? origin;
  @override
  String get type => 'message.delivered';
  @override
  Map<String, Object?> body() => {'id': id, 'text': text, 'at': at, 'origin': ?origin};
}

/// `sessionLock: 'wait'`: the run's session is running already - in another instance of the app
/// ('another-tab'), or in another run of this one ('this-tab') - and this run waits for it. It
/// has not started: nothing of the session was read. Comes before `run.start`, without `seq` /
/// `attempt`. Stopping the run ends the wait (`stopped`, no `run.start`).
class SessionBusyEvent extends AgentEvent {
  SessionBusyEvent(this.sessionId, this.heldBy);
  final String sessionId;

  /// 'another-tab' | 'this-tab'
  final String heldBy;
  @override
  String get type => 'session.busy';
  @override
  Map<String, Object?> body() => {'sessionId': sessionId, 'heldBy': heldBy};
}

/// The wait is over: the run has the session and starts ([waitedMs] it waited). Unnumbered too.
class SessionAcquiredEvent extends AgentEvent {
  SessionAcquiredEvent(this.sessionId, this.waitedMs);
  final String sessionId;
  final int waitedMs;
  @override
  String get type => 'session.acquired';
  @override
  Map<String, Object?> body() => {'sessionId': sessionId, 'waitedMs': waitedMs};
}

/// A page context reached the run (`page.context`): with the run (`'run'`) or with a message sent
/// while it went (`'message'`, when that message is delivered). The KEYS only, never the values;
/// [dropped] = entries the caps, the cleaning or `config.pageContext` left out.
class PageContextEvent extends AgentEvent {
  PageContextEvent({required this.keys, required this.at, this.dropped = 0});
  final List<String> keys;

  /// 'run' | 'message'
  final String at;
  final int dropped;
  @override
  String get type => 'page.context';
  @override
  Map<String, Object?> body() => {'keys': keys, 'at': at, if (dropped > 0) 'dropped': dropped};
}

/// A media tool wrote a file (`media.generated`): an image or spoken audio. Paths and a count of
/// reference pictures - never the bytes.
class MediaGeneratedEvent extends AgentEvent {
  MediaGeneratedEvent({
    required this.kind,
    required this.path,
    required this.mediaType,
    required this.bytes,
    required this.model,
    this.references,
    this.step,
  });

  /// 'image' | 'speech'
  final String kind;
  final String path;
  final String mediaType;
  final int bytes;
  final String model;

  /// `{ used, count, paths, fitted? }` (`IReferenceUse`).
  final Map<String, Object?>? references;
  final PlanStep? step;
  @override
  String get type => 'media.generated';
  @override
  Map<String, Object?> body() => {
    'kind': kind,
    'path': path,
    'mediaType': mediaType,
    'bytes': bytes,
    'model': model,
    if (references != null) 'references': references,
    if (step != null) 'step': step!.toJson(),
  };
}

/// An audio file was transcribed (`media.transcribed`): one the user attached to the run
/// (`'attachment'`) or one the model asked about (`'tool'`). [text] is what the model reads of it
/// (cleaned and capped).
class MediaTranscribedEvent extends AgentEvent {
  MediaTranscribedEvent({
    required this.source,
    required this.name,
    required this.text,
    this.language,
    this.durationInSeconds,
    required this.model,
  });

  /// 'attachment' | 'tool'
  final String source;
  final String name;
  final String text;
  final String? language;
  final num? durationInSeconds;
  final String model;
  @override
  String get type => 'media.transcribed';
  @override
  Map<String, Object?> body() => compact({
    'source': source,
    'name': name,
    'text': text,
    'language': language,
    'durationInSeconds': durationInSeconds,
    'model': model,
  });
}

/// A file tool (`fs_write`) wrote a file of the workspace: emitted after a successful write.
class FileWrittenEvent extends AgentEvent {
  FileWrittenEvent({required this.path, required this.mediaType, required this.bytes, this.step});
  final String path;
  final String mediaType;
  final int bytes;
  final PlanStep? step;
  @override
  String get type => 'file.written';
  @override
  Map<String, Object?> body() => {
    'path': path,
    'mediaType': mediaType,
    'bytes': bytes,
    if (step != null) 'step': step!.toJson(),
  };
}

/// A file tool (`fs_delete`) deleted a file that existed.
class FileDeletedEvent extends AgentEvent {
  FileDeletedEvent({required this.path, this.step});
  final String path;
  final PlanStep? step;
  @override
  String get type => 'file.deleted';
  @override
  Map<String, Object?> body() => {'path': path, if (step != null) 'step': step!.toJson()};
}

/// A request of the `web_fetch` tool, or of `web_search` to its search API, allowed or refused by
/// the egress policy. [url] is origin and path only (a query string can carry a secret).
class EgressRequestEvent extends AgentEvent {
  EgressRequestEvent({required this.url, required this.allowed, this.status, this.reason});
  final String url;
  final bool allowed;
  final int? status;
  final String? reason;
  @override
  String get type => 'egress.request';
  @override
  Map<String, Object?> body() =>
      compact({'url': url, 'allowed': allowed, 'status': status, 'reason': reason});
}

class StoppedEvent extends AgentEvent {
  StoppedEvent();
  @override
  String get type => 'stopped';
  @override
  Map<String, Object?> body() => {};
}

class ErrorEvent extends AgentEvent {
  ErrorEvent({required this.phase, required this.error, this.code});

  /// A [Phase] name or 'run'.
  final String phase;
  final String error;

  /// 'no-plan' | 'no-answer'
  final String? code;
  @override
  String get type => 'error';
  @override
  Map<String, Object?> body() => compact({'phase': phase, 'error': error, 'code': code});
}

/// A subagent started (`subagent.start`). `profile` is set when the parent chose one of the
/// subagent's named profiles. The tree: `parentId` is the id of the subagent that made the call,
/// or the `runId` of the run when the run itself made it; `depth` is 1 for the run's own
/// subagents, 2 for theirs, ... `dynamic` marks a helper the model started with
/// `spawn_subagent`: `role` is what the model wrote for it, `tools` the tool names it was given.
class SubagentStartEvent extends AgentEvent {
  SubagentStartEvent({
    required this.id,
    required this.name,
    required this.task,
    this.profile,
    this.parentId,
    this.depth,
    this.dynamic = false,
    this.role,
    this.tools,
  });
  final String id;
  final String name;
  final String task;
  final String? profile;
  final String? parentId;
  final int? depth;
  final bool dynamic;
  final String? role;
  final List<String>? tools;
  @override
  String get type => 'subagent.start';
  @override
  Map<String, Object?> body() => compact({
    'id': id,
    'name': name,
    'task': task,
    'profile': profile,
    'parentId': parentId,
    'depth': depth,
    'dynamic': dynamic ? true : null,
    'role': role,
    'tools': tools,
  });

  /// A copy with another parent / depth, numbered as this one.
  SubagentStartEvent adopted({String? parentId, required int depth}) =>
      SubagentStartEvent(
          id: id,
          name: name,
          task: task,
          profile: profile,
          parentId: parentId ?? this.parentId,
          depth: depth,
          dynamic: dynamic,
          role: role,
          tools: tools,
        )
        ..seq = seq
        ..attempt = attempt;
}

/// An event of a running subagent, forwarded verbatim (`subagent.event`).
class SubagentEventEvent extends AgentEvent {
  SubagentEventEvent({required this.id, required this.name, required this.event});
  final String id;
  final String name;
  final AgentEvent event;
  @override
  String get type => 'subagent.event';
  @override
  Map<String, Object?> body() => {'id': id, 'name': name, 'event': event.toJson()};

  /// A copy carrying [inner], numbered as this one.
  SubagentEventEvent withEvent(AgentEvent inner) =>
      SubagentEventEvent(id: id, name: name, event: inner)
        ..seq = seq
        ..attempt = attempt;
}

class SubagentCompleteEvent extends AgentEvent {
  SubagentCompleteEvent({
    required this.id,
    required this.name,
    required this.text,
    required this.usage,
  });
  final String id;
  final String name;
  final String text;
  final Usage usage;
  @override
  String get type => 'subagent.complete';
  @override
  Map<String, Object?> body() => {'id': id, 'name': name, 'text': text, 'usage': usage.toJson()};
}

/// A subagent failed (`subagent.error`). `stopped` is set when the user stopped it
/// (`RunControl.stopSubagent`); `usage` is what a dynamic helper had spent when it failed
/// (already charged to the parent).
class SubagentErrorEvent extends AgentEvent {
  SubagentErrorEvent({
    required this.id,
    required this.name,
    required this.error,
    this.stopped = false,
    this.usage,
  });
  final String id;
  final String name;
  final String error;
  final bool stopped;
  final Usage? usage;
  @override
  String get type => 'subagent.error';
  @override
  Map<String, Object?> body() => compact({
    'id': id,
    'name': name,
    'error': error,
    'stopped': stopped ? true : null,
    'usage': usage?.toJson(),
  });
}

/// What a consumer sees of one question (`decision`).
class DecisionEvent extends AgentEvent {
  DecisionEvent({
    required this.point,
    required this.accepted,
    this.choice,
    this.confidence,
    required this.threshold,
    this.reason,
    this.error,
    required this.durationMs,
    this.model,
  });

  /// 'replan' | 'route' | 'triage'
  final String point;

  /// true = the decision model's choice was used; false = the ordinary model call ran.
  final bool accepted;
  final String? choice;
  final double? confidence;
  final double threshold;
  final String? reason;
  final String? error;
  final int durationMs;
  final String? model;
  @override
  String get type => 'decision';
  @override
  Map<String, Object?> body() => compact({
    'point': point,
    'accepted': accepted,
    'choice': choice,
    'confidence': confidence,
    'threshold': threshold,
    'reason': reason,
    'error': error,
    'durationMs': durationMs,
    'model': model,
  });
}

/// The Orchestrator mode laid the work out as a graph (`orchestrator.graph`; `plan.created`
/// follows with the nodes as steps, for consumers that do not know graphs). [version] is 1 for
/// the planner's graph; a resume announces it again. [definition] is what the engine runs.
class OrchestratorGraphEvent extends AgentEvent {
  OrchestratorGraphEvent({
    required this.version,
    required this.graph,
    required this.definition,
    required this.thought,
    this.maxEdits,
  });
  final int version;
  final Map<String, Object?> graph;
  final Map<String, Object?> definition;
  final String thought;

  /// `orchestrator.maxEdits`: the edits the graph editor may make in this run, at most.
  final int? maxEdits;
  @override
  String get type => 'orchestrator.graph';
  @override
  Map<String, Object?> body() => compact({
    'version': version,
    'graph': graph,
    'definition': definition,
    'thought': thought,
    'maxEdits': maxEdits,
  });
}

/// The Orchestrator mode could not lay out a graph that runs (`orchestrator.fallback`): the run
/// goes on in the plan mode. [issues]: what was wrong.
class OrchestratorFallbackEvent extends AgentEvent {
  OrchestratorFallbackEvent({required this.reason, this.issues});
  final String reason;
  final List<String>? issues;
  @override
  String get type => 'orchestrator.fallback';
  @override
  Map<String, Object?> body() => compact({'reason': reason, 'issues': issues});
}

/// The graph editor decided at a pause between waves (`orchestrator.edit`): an edit that was
/// `applied` (the graph is now [version]), `refused` (it broke a rule - [issues] - or the person
/// said no), or `pending-approval` (it widens what the run does, or follows untrusted input, and
/// waits for the person). [mode] 'finish' ends the graph. A replay of a resumed run announces its
/// applied edits again.
class OrchestratorEditEvent extends AgentEvent {
  OrchestratorEditEvent({
    required this.version,
    required this.mode,
    required this.ops,
    required this.reason,
    required this.trigger,
    required this.status,
    this.graph,
    this.definition,
    this.diff,
    this.issues,
    this.widens,
    this.tainted,
  });
  final int version;

  /// 'edit' | 'finish'
  final String mode;
  final List<Object?> ops;
  final String reason;

  /// 'failure' | 'review' | 'message' | 'wave'
  final String trigger;

  /// 'applied' | 'refused' | 'pending-approval'
  final String status;
  final Map<String, Object?>? graph;
  final Map<String, Object?>? definition;
  final List<String>? diff;
  final List<String>? issues;
  final List<String>? widens;
  final bool? tainted;
  @override
  String get type => 'orchestrator.edit';
  @override
  Map<String, Object?> body() => compact({
    'version': version,
    'mode': mode,
    'ops': ops,
    'reason': reason,
    'trigger': trigger,
    'status': status,
    'graph': graph,
    'definition': definition,
    'diff': diff,
    'issues': issues,
    'widens': widens,
    'tainted': tainted,
  });
}

/// An event that reaches a run as JSON: the pipeline engine's own (`pipeline.*`) and what a node
/// of a graph forwards (its helper's `subagent.*` events), with `nodeId` and `visit` set - the
/// browser core's `AgentEvent & { nodeId, visit }`. [json] is the object as it is.
class JsonAgentEvent extends AgentEvent {
  JsonAgentEvent(Map<String, Object?> json) : json = Map.unmodifiable(json);
  final Map<String, Object?> json;
  @override
  String get type => '${json['type']}';

  /// The node the event is about, when it is a graph's.
  String? get nodeId => json['nodeId'] as String?;
  int? get visit => (json['visit'] as num?)?.toInt();
  @override
  Map<String, Object?> body() => {
    for (final e in json.entries)
      if (e.key != 'type' && e.key != 'seq' && e.key != 'attempt') e.key: e.value,
  };
}

typedef AgentEventHandler = void Function(AgentEvent event);

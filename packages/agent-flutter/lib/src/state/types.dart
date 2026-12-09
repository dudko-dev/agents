// Typed views over the state's JSON: what a widget reads. Each wraps the very object the reducer
// keeps (`json`), so nothing is copied; the names are the web UI's (`types.ts`).

import 'json.dart';

/// A view of one JSON object.
abstract class JsonView {
  const JsonView(this.json);
  final Json json;

  String? s(String k) => str(json, k);
  bool b(String k) => json[k] == true;
  int i(String k) => numOf(json, k)?.toInt() ?? 0;
  int? iOrNull(String k) => numOf(json, k)?.toInt();

  @override
  bool operator ==(Object other) =>
      other is JsonView && other.runtimeType == runtimeType && identical(other.json, json);

  @override
  int get hashCode => identityHashCode(json);
}

/// Tokens by kind (`IUsage`).
class UsageView extends JsonView {
  const UsageView(super.json);
  int get inputTokens => i('inputTokens');
  int get outputTokens => i('outputTokens');
  int get totalTokens => i('totalTokens');
  int get reasoningTokens => i('reasoningTokens');
  int get cachedInputTokens => i('cachedInputTokens');
  int get cacheWriteTokens => i('cacheWriteTokens');
  bool get isEmpty => totalTokens == 0 && inputTokens == 0 && outputTokens == 0;
}

/// A step of a plan (`IPlanStep`).
class PlanStepView extends JsonView {
  const PlanStepView(super.json);
  String get id => s('id') ?? '';
  String get description => s('description') ?? '';
  String? get expectedOutcome => s('expectedOutcome');
  bool get direct => b('direct');
}

/// A plan (`IPlan`).
class PlanView extends JsonView {
  const PlanView(super.json);
  String get thought => s('thought') ?? '';
  List<PlanStepView> get steps => [for (final x in objs(json, 'steps')) PlanStepView(x)];
}

/// One tool call in a step (`ToolCallView`).
class ToolCallView extends JsonView {
  const ToolCallView(super.json);
  String get name => s('name') ?? '';
  Object? get input => json['input'];
  bool get hasOutput => json.containsKey('output');
  Object? get output => json['output'];

  /// null while it runs.
  bool? get ok => json['ok'] is bool ? json['ok'] as bool : null;
  bool get calling => json['status'] == 'calling';
  int? get startedAt => iOrNull('startedAt');
  int? get durationMs => iOrNull('durationMs');
  int? get inputTokens => iOrNull('inputTokens');
  int? get outputTokens => iOrNull('outputTokens');
  int? get attempt => iOrNull('attempt');
  bool get replayed => b('replayed');
}

/// An execution step with its text and tool calls (`StepView`).
class StepView extends JsonView {
  const StepView(super.json);
  String get id => s('id') ?? '';
  int? get index => iOrNull('index');
  int? get total => iOrNull('total');
  PlanStepView get step => PlanStepView(obj(json, 'step') ?? const {});
  String get text => s('text') ?? '';
  bool get asAnswer => b('asAnswer');
  String get reasoning => s('reasoning') ?? '';
  List<ToolCallView> get toolCalls => [for (final x in objs(json, 'toolCalls')) ToolCallView(x)];
  bool get running => json['status'] == 'running';
  String? get summary => s('summary');
  bool get blocked => b('blocked');
  String? get tier => s('tier');
  String? get model => s('model');
  String? get replanFailed => s('replanFailed');
}

/// A tool call waiting for (or decided by) the person's consent (`ApprovalView`).
class ApprovalView extends JsonView {
  const ApprovalView(super.json);
  String get id => s('id') ?? '';
  String get name => s('name') ?? '';
  Object? get input => json['input'];
  bool get readOnly => b('readOnly');
  String? get stepId => s('stepId');

  /// `pending` | `approved` | `denied`.
  String get status => s('status') ?? 'pending';
  bool get pending => status == 'pending';
  String? get reason => s('reason');
  bool get automatic => b('automatic');
  bool get remote => b('remote');

  /// An explicit `ask` rule asked: no "Always allow" (the core asks it every time).
  String? get rule => s('rule');

  /// The tool's own words about the call: shown as plain text in place of the input.
  String? get summary => s('summary');

  /// A helper the model started asks: its name / role.
  Json? get subagent => obj(json, 'subagent');
}

/// An option of a question (`AskUserOption`).
class QuestionOption extends JsonView {
  const QuestionOption(super.json);
  String get label => s('label') ?? '';
  String? get description => s('description');
}

/// A question the model put to the person (`QuestionView`): the model's text, cleaned - shown as
/// plain text, never markup.
class QuestionView extends JsonView {
  const QuestionView(super.json);
  String get id => s('id') ?? '';
  String get question => s('question') ?? '';
  List<QuestionOption> get options => [for (final x in objs(json, 'options')) QuestionOption(x)];
  bool get multiple => b('multiple');
  bool get allowOther => b('allowOther');
  String? get stepId => s('stepId');
  Json? get subagent => obj(json, 'subagent');
  bool get remote => b('remote');

  /// `pending`, or how it ended (`choice`, `other`, `declined`, `timeout`, `stopped`).
  String get status => s('status') ?? 'pending';
  bool get automatic => b('automatic');
  List<String> get choice => [for (final x in list(json, 'choice')) '$x'];
  String? get reason => s('reason');
}

/// A delegated task in a subagent (`SubagentView`).
class SubagentView extends JsonView {
  const SubagentView(super.json);
  String get id => s('id') ?? '';
  String get name => s('name') ?? '';
  String get task => s('task') ?? '';
  String? get parentId => s('parentId');
  int get depth => i('depth');
  String? get role => s('role');

  /// `running` | `done` | `error` | `stopped`.
  String get status => s('status') ?? 'running';
  String get activity => s('activity') ?? '';
  String get text => s('text') ?? '';
  String? get stepId => s('stepId');
  UsageView get usage => UsageView(obj(json, 'usage') ?? const {});
  String? get error => s('error');

  /// The profile the parent chose for this call.
  String? get profile => s('profile');

  /// A helper the model started (`spawn_subagent`).
  bool get dynamic => b('dynamic');

  /// The tools a helper was given (null when the event did not say).
  List<String>? get tools {
    final t = json['tools'];
    return t is List ? [for (final x in t) '$x'] : null;
  }

  /// The model and tier its last step ran on.
  String? get model => s('model');
  String? get tier => s('tier');
  int get toolCalls => i('toolCalls');
  int? get startedAt => iOrNull('startedAt');
  int? get durationMs => iOrNull('durationMs');

  /// The subagents this one started, when built by `subagentTree`.
  List<SubagentView> get children => [for (final x in objs(json, 'children')) SubagentView(x)];
}

/// A message sent while the run goes, not yet shown to the model.
class QueuedMessageView extends JsonView {
  const QueuedMessageView(super.json);
  String get id => s('id') ?? '';
  String get text => s('text') ?? '';
}

/// A message the person sent while the run went, after it reached the agent.
class UserNoteView extends JsonView {
  const UserNoteView(super.json);
  String get id => s('id') ?? '';
  String get text => s('text') ?? '';

  /// `round` | `step` | `final`.
  String get at => s('at') ?? '';
  String? get stepId => s('stepId');
}

/// A file or image shown with a message.
class ChatAttachmentView extends JsonView {
  const ChatAttachmentView(super.json);
  String get name => s('name') ?? '';
  String get mediaType => s('mediaType') ?? '';
  int? get size => iOrNull('size');
}

/// One turn of the transcript (`ChatMessage`).
class ChatMessageView extends JsonView {
  const ChatMessageView(super.json);
  String get id => s('id') ?? '';
  bool get isUser => json['role'] == 'user';
  String get role => s('role') ?? '';
  String get content => s('content') ?? '';
  bool get pending => b('pending');
  int? get startedAt => iOrNull('startedAt');
  List<ChatAttachmentView> get attachments => [
    for (final x in objs(json, 'attachments')) ChatAttachmentView(x),
  ];
  List<StepView> get steps => [for (final x in objs(json, 'steps')) StepView(x)];
  List<ApprovalView> get approvals => [for (final x in objs(json, 'approvals')) ApprovalView(x)];
  List<SubagentView> get subagents => [for (final x in objs(json, 'subagents')) SubagentView(x)];
  List<UserNoteView> get notes => [for (final x in objs(json, 'notes')) UserNoteView(x)];
  String get reasoning => s('reasoning') ?? '';
  UsageView? get usage => obj(json, 'usage') == null ? null : UsageView(obj(json, 'usage')!);
  int? get durationMs => iOrNull('durationMs');
  List<String> get skills => [for (final x in list(json, 'skills')) '$x'];
  bool get error => b('error');
  bool get stopped => b('stopped');
}

/// One compaction of the context.
class CompactionView extends JsonView {
  const CompactionView(super.json);
  String get scope => s('scope') ?? '';
  int get beforeTokens => i('beforeTokens');
  int get afterTokens => i('afterTokens');
}

/// The most recent replan decision.
class ReplanStateView extends JsonView {
  const ReplanStateView(super.json);
  String get mode => s('mode') ?? '';
  String get reason => s('reason') ?? '';
  bool get byUser => b('byUser');
  bool get failed => b('failed');
}

/// The whole view of the agent (`AgentUiState`), over the reducer's JSON.
class AgentUiState extends JsonView {
  const AgentUiState(super.json);

  /// `idle` | `initializing` | `ready` | `running` | `error`.
  String get status => s('status') ?? 'idle';
  String? get goal => s('goal');
  PlanView? get plan => obj(json, 'plan') == null ? null : PlanView(obj(json, 'plan')!);
  String get planThought => s('planThought') ?? '';
  List<StepView> get steps => [for (final x in objs(json, 'steps')) StepView(x)];
  String get finalText => s('finalText') ?? '';
  String get finalReasoning => s('finalReasoning') ?? '';
  List<ApprovalView> get approvals => [for (final x in objs(json, 'approvals')) ApprovalView(x)];
  List<SubagentView> get subagents => [for (final x in objs(json, 'subagents')) SubagentView(x)];
  List<QuestionView> get questions => [for (final x in objs(json, 'questions')) QuestionView(x)];
  List<QueuedMessageView> get queued => [
    for (final x in objs(json, 'queued')) QueuedMessageView(x),
  ];
  List<UserNoteView> get notes => [for (final x in objs(json, 'notes')) UserNoteView(x)];
  List<String> get undelivered => [for (final x in list(json, 'undelivered')) '$x'];
  List<String> get skills => [for (final x in list(json, 'skills')) '$x'];
  List<CompactionView> get compactions => [
    for (final x in objs(json, 'compactions')) CompactionView(x),
  ];
  Json? get budget => obj(json, 'budget');
  UsageView get usage => UsageView(obj(json, 'usage') ?? const {});
  UsageView get totalUsage => UsageView(obj(json, 'totalUsage') ?? const {});
  int? get runStartedAt => iOrNull('runStartedAt');
  String? get runMessageId => s('runMessageId');
  ReplanStateView? get replan =>
      obj(json, 'replan') == null ? null : ReplanStateView(obj(json, 'replan')!);
  String? get error => s('error');
  String? get errorCode => s('errorCode');
  bool get stopped => b('stopped');
  List<ChatMessageView> get messages => [
    for (final x in objs(json, 'messages')) ChatMessageView(x),
  ];
  List<Json> get events => objs(json, 'events');
  int get seq => i('seq');
}

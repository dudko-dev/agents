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

  /// Pictures the media models made, and calls to the decision model.
  int get imagesGenerated => i('imagesGenerated');
  int get decisionCalls => i('decisionCalls');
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

  /// Its run was gone before it had a result: a call still `calling` in a chat read again
  /// (`asLoaded`; `ok` is then false). Whether it took effect is not known.
  bool get unfinished => b('unfinished');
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

/// A change to a site with access set up, as it is asked about ([ApprovalView.siteWrite]).
typedef SiteWriteView = ({
  String method,
  String url,
  String host,
  String? body,
  String? contentType,
  List<String> headers,
  bool once,
});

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

  /// Nobody answered it and its run is gone: what a request still waiting reads as in a chat read
  /// again (`asLoaded`; `status` is then `denied` - the call did not run).
  bool get unanswered => b('unanswered');

  /// An explicit `ask` rule asked: no "Always allow" (the core asks it every time).
  String? get rule => s('rule');

  /// Set when the core asks because code would run while the run acts on an MCP server's skill
  /// (the core's `ToolApprovalRequest.mcpSkills`): a person decides, whatever the mode says.
  List<String> get mcpSkills => [for (final x in list(json, 'mcpSkills')) '$x'];

  /// The tool's own words about the call: shown as plain text in place of the input.
  String? get summary => s('summary');

  /// A helper the model started asks: its name / role.
  Json? get subagent => obj(json, 'subagent');

  /// Set when the call would change the app itself (the core's `change`): the card shows it in
  /// place of the input, and offers no "always allow" - such a call is asked every time.
  ApprovalChangeView? get change {
    final v = obj(json, 'change');
    return v == null ? null : ApprovalChangeView(v);
  }

  /// Set when `web_fetch` wants a site that is not on the allow list (the core's `site`,
  /// `egress.ask`): the host as it will be connected to and the full address. The card shows these
  /// in place of the input; "Once" is a yes, "Always" a yes with `remember` - this host, never
  /// "always allow web_fetch" - and "No" a no.
  ({String host, String url})? get site {
    final v = obj(json, 'site');
    return v == null ? null : (host: '${v['host']}', url: '${v['url']}');
  }

  /// Set when `web_fetch` wants to write to a site the host set up access for (the core's
  /// `siteWrite`, `egress.siteHeaders`): the method, the full address, the host, the body and the
  /// NAMES of the headers that hold a key - never a value. "Always" is a yes with `remember`:
  /// writes to this host, never "always allow web_fetch". [once] is set by an agent on a server,
  /// which keeps no "Always": a view offers none.
  SiteWriteView? get siteWrite {
    final v = obj(json, 'siteWrite');
    if (v == null) return null;
    final headers = v['headers'];
    final body = v['body'];
    final contentType = v['contentType'];
    return (
      method: '${v['method']}',
      url: '${v['url']}',
      host: '${v['host']}',
      body: body is String ? body : null,
      contentType: contentType is String ? contentType : null,
      headers: headers is List ? [for (final h in headers) '$h'] : const [],
      once: v['once'] == true,
    );
  }

  /// Set when an MCP App asks (not the agent): `server`, `tool` (the server's own name),
  /// `resourceUri` and the asking frame (`frame`, its app id).
  Json? get app => obj(json, 'app');

  /// Set on a request about an MCP server's skill about to enter the agent's context, not a tool
  /// call (the core's `McpSkillConsentView`): the SERVER's words, shown as plain text. A decided
  /// request keeps who and what, not the text (`body`).
  SkillConsentView? get skill {
    final v = obj(json, 'skill');
    return v == null ? null : SkillConsentView(v);
  }
}

/// A change of the app the assistant asks for (`createHostSettings`): the host's own data, taken
/// at the moment of asking.
class ApprovalChangeView extends JsonView {
  const ApprovalChangeView(super.json);

  /// `setting` | `action`.
  String get kind => s('kind') ?? '';
  String get id => s('id') ?? '';
  String get label => s('label') ?? '';

  /// A setting: now, and as it would be (`value`, and the host's words as `text`).
  Map<String, Object?>? get from => obj(json, 'from');
  Map<String, Object?>? get to => obj(json, 'to');

  /// An action: what it would use.
  List<({String label, String value})> get lines => [
    for (final l in list(json, 'lines'))
      if (l is Map) (label: '${l['label']}', value: '${l['value']}'),
  ];

  /// An address the action would reach, in full.
  String? get url => s('url');
  String? get note => s('note');
}

/// What a person is shown before a server's skill enters the agent's context.
class SkillConsentView extends JsonView {
  const SkillConsentView(super.json);
  String get server => s('server') ?? '';
  String get name => s('name') ?? '';
  String get skill => s('skill') ?? '';
  String get uri => s('uri') ?? '';
  String get description => s('description') ?? '';
  int get size => (json['size'] as num?)?.toInt() ?? 0;
  int get totalSize => (json['totalSize'] as num?)?.toInt() ?? 0;
  List<String> get files => [for (final x in list(json, 'files')) '$x'];
  int get fileCount => (json['fileCount'] as num?)?.toInt() ?? 0;

  /// The very text the model would read (absent once decided).
  String? get body => s('body');
  bool get byUri => b('byUri');
  String? get nestedIn => s('nestedIn');
  bool get dynamic => b('dynamic');
  bool get noFileListing => b('noFileListing');

  /// `ask` | `once-per-skill`.
  String get consent => s('consent') ?? 'once-per-skill';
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

/// A server's question as the reducer keeps it (`ElicitationView`): never a value the person
/// typed - the names of the fields an accepted form had, at most.
class ElicitationView extends JsonView {
  const ElicitationView(super.json);
  String get id => s('id') ?? '';
  String get server => s('server') ?? '';
  String get tool => s('tool') ?? '';
  String get mode => s('mode') ?? 'form';
  String get message => s('message') ?? '';
  String? get stepId => s('stepId');
  Json? get subagent => obj(json, 'subagent');

  /// `pending`, `accepted`, `declined` or `cancelled`.
  String get status => s('status') ?? 'pending';
  bool get automatic => b('automatic');
  String? get reason => s('reason');
  List<String> get fields => [for (final x in list(json, 'fields')) '$x'];
}

/// A lesson of the agent's notebook (`LessonView`): its name, when it applies, its revision, its
/// size, where it came from. Never its instructions.
class LessonView extends JsonView {
  const LessonView(super.json);
  String get name => s('name') ?? '';
  String get description => s('description') ?? '';
  int get revision => iOrNull('revision') ?? 1;
  int get chars => i('chars');
  List<String> get sources => [for (final x in list(json, 'sources')) '$x'];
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

  /// What it is doing, in English ("step 2: ...", "→ tool").
  String get activity => s('activity') ?? '';

  /// The same in parts while it runs, for a front end to word itself: `kind` is `starting`,
  /// `step` (with `place` and `text`), `tool` (with `name`) or `writing`.
  Json? get doing => obj(json, 'doing');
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

/// A file a media tool made (`MediaView`): a picture (`image`) or speech (`speech`), in the
/// workspace at [path].
class MediaView extends JsonView {
  const MediaView(super.json);

  /// `image` | `speech`.
  String get kind => s('kind') ?? '';
  String get path => s('path') ?? '';
  String get mediaType => s('mediaType') ?? '';

  /// The file's size.
  int get bytes => i('bytes');

  /// The media model that made it.
  String get model => s('model') ?? '';

  /// The reference pictures of a `generate_image` call that had some: whether the image model was
  /// given them, how many, their paths (never their bytes). Null: the call had none.
  MediaReferencesView? get references =>
      obj(json, 'references') == null ? null : MediaReferencesView(obj(json, 'references')!);

  /// The step whose tool call made it, when the event named one.
  String? get stepId => s('stepId');
}

/// The reference pictures of a generated image ([MediaView.references]).
class MediaReferencesView extends JsonView {
  const MediaReferencesView(super.json);
  bool get used => b('used');
  int get count => i('count');
  List<String> get paths => [for (final x in list(json, 'paths')) '$x'];
}

/// What an audio file said (`TranscriptView`): the run transcribed it.
class TranscriptView extends JsonView {
  const TranscriptView(super.json);

  /// `attachment` | `tool`.
  String get source => s('source') ?? '';

  /// The file's name.
  String get name => s('name') ?? '';
  String get text => s('text') ?? '';
  String? get language => s('language');
  String get model => s('model') ?? '';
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

  /// The person's words of this message were recognized from their voice (voice turn by turn).
  bool get byVoice => b('byVoice');

  /// The chat's language (BCP-47) when this message was produced: reading it aloud takes it. Null
  /// where the chat had none.
  String? get lang => s('lang');

  /// Reading this answer aloud was stopped here, an offset into [content]: "Finish reading".
  int? get heardUpTo => iOrNull('heardUpTo');

  /// The run of its turn (`run.start`'s `runId`), on the user message and the answer.
  String? get runId => s('runId');

  /// An answer saved while it was written and read again with its run gone.
  bool get interrupted => b('interrupted');

  /// An answer of a voice conversation, cut by the person speaking over it: [content] is what was
  /// said aloud, this is the whole answer as it was written (the agent's memory has it too).
  String? get written => s('written');

  /// An answer of a voice conversation, spoken over before any of it was heard: the next run is
  /// told so.
  bool get unheard => b('unheard');

  /// Said to its run and never reached the model - yet, while the run goes (the composer shows it),
  /// or ever: a chat read again offers it as not delivered. Never drawn with the turn.
  List<QueuedMessageView> get queued => [
    for (final x in objs(json, 'queued')) QueuedMessageView(x),
  ];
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

  /// The MCP Apps its tool calls came with (`AgentUiState.apps` entries).
  List<Json> get apps => objs(json, 'apps');

  /// The lessons the agent wrote down while it produced this answer (`learned: a, b`).
  List<String> get learned => [for (final x in list(json, 'learned')) '$x'];

  /// What the run generated (`config.media`): pictures and speech, files of the workspace.
  List<MediaView> get media => [for (final x in objs(json, 'media')) MediaView(x)];

  /// The audio the run transcribed (`config.media`).
  List<TranscriptView> get transcripts => [
    for (final x in objs(json, 'transcripts')) TranscriptView(x),
  ];

  /// The files the answer's run wrote (`file.written`, minus the ones it deleted later).
  List<Json> get writtenFiles => objs(json, 'writtenFiles');
  bool get error => b('error');
  bool get stopped => b('stopped');

  /// A run in the Orchestrator mode: its graph of agents.
  GraphView? get graph => obj(json, 'graph') == null ? null : GraphView(obj(json, 'graph')!);
}

/// One compaction of the context.
class CompactionView extends JsonView {
  const CompactionView(super.json);
  String get scope => s('scope') ?? '';
  int get beforeTokens => i('beforeTokens');
  int get afterTokens => i('afterTokens');

  /// No summary could be written: the older part was shortened without one.
  bool get fallback => b('fallback');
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
  List<ElicitationView> get elicitations => [
    for (final x in objs(json, 'elicitations')) ElicitationView(x),
  ];
  List<QueuedMessageView> get queued => [
    for (final x in objs(json, 'queued')) QueuedMessageView(x),
  ];
  List<UserNoteView> get notes => [for (final x in objs(json, 'notes')) UserNoteView(x)];
  List<String> get undelivered => [for (final x in list(json, 'undelivered')) '$x'];
  List<String> get skills => [for (final x in list(json, 'skills')) '$x'];

  /// The agent's own lessons (the notebook): what its store holds, updated by the run's events.
  List<LessonView> get learned => [for (final x in objs(json, 'learned')) LessonView(x)];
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

  /// The run's graph of agents (the Orchestrator mode), while it runs.
  GraphView? get graph => obj(json, 'graph') == null ? null : GraphView(obj(json, 'graph')!);
}

// ── the graph of agents (the Orchestrator mode) ─────────────────────────────

/// One version of a run's graph (`GraphVersionView`): the planner's, then each applied edit.
class GraphVersionView extends JsonView {
  const GraphVersionView(super.json);
  int get version => i('version');
  Json get graph => obj(json, 'graph') ?? const {};
  Json get definition => obj(json, 'definition') ?? const {};

  /// 'planner' | 'editor'
  String get by => s('by') ?? 'planner';
  String? get reason => s('reason');

  /// 'failure' | 'review' | 'message' | 'wave'
  String? get trigger => s('trigger');
  List<String> get diff => [for (final x in list(json, 'diff')) '$x'];
  List<Json> get nodes => objs(definition, 'nodes');
  List<Json> get edges => objs(definition, 'edges');
  Json? get limits => obj(definition, 'limits');
}

/// An edit that was not applied (`GraphEditView`): refused, or waiting for the person.
class GraphEditView extends JsonView {
  const GraphEditView(super.json);
  int get version => i('version');

  /// 'refused' | 'pending-approval'
  String get status => s('status') ?? 'refused';
  String get reason => s('reason') ?? '';
  String get trigger => s('trigger') ?? 'failure';
  List<String> get issues => [for (final x in list(json, 'issues')) '$x'];
  List<String> get widens => [for (final x in list(json, 'widens')) '$x'];
}

/// A tool call of a node's visit (`PipelineToolCallView`): its input and result as clipped JSON.
class PipelineToolCallView extends JsonView {
  const PipelineToolCallView(super.json);
  String get name => s('name') ?? '';
  String get input => s('input') ?? '';
  String? get output => s('output');
  bool? get ok => json['ok'] is bool ? json['ok'] as bool : null;
}

/// One step of a visit's agent (`PipelineVisitStepView`).
class PipelineVisitStepView extends JsonView {
  const PipelineVisitStepView(super.json);
  String get description => s('description') ?? '';
  String? get summary => s('summary');
  bool get blocked => b('blocked');
}

/// One node visit (`PipelineVisitView`): the run as a timeline.
class PipelineVisitView extends JsonView {
  const PipelineVisitView(super.json);
  String get nodeId => s('nodeId') ?? '';
  int get visit => i('visit');
  List<String> get from => [for (final x in list(json, 'from')) '$x'];

  /// The visits whose outputs it was handed (`visit` null: from outside the run).
  List<({String nodeId, int? visit})> get inputs => json.containsKey('inputs')
      ? [
          for (final x in objs(json, 'inputs'))
            (nodeId: str(x, 'nodeId') ?? '', visit: numOf(x, 'visit')?.toInt()),
        ]
      : [for (final id in from) (nodeId: id, visit: null)];

  /// 'running' | 'done' | 'failed' | 'stopped'
  String get status => s('status') ?? 'running';
  String? get text => s('text');
  String? get route => s('route');
  String? get reason => s('reason');
  String? get error => s('error');
  UsageView? get usage => obj(json, 'usage') == null ? null : UsageView(obj(json, 'usage')!);
  List<PipelineToolCallView> get tools => [
    for (final x in objs(json, 'tools')) PipelineToolCallView(x),
  ];
  List<PipelineVisitStepView> get steps => [
    for (final x in objs(json, 'steps')) PipelineVisitStepView(x),
  ];
  int? get startedAt => iOrNull('startedAt');
  int? get endedAt => iOrNull('endedAt');
}

/// A graph's run as the pipeline view folds it (`PipelineUiState`).
class PipelineRunView extends JsonView {
  const PipelineRunView(super.json);

  /// 'idle' | 'running' | 'done' | 'failed' | 'stopped'
  String get status => s('status') ?? 'idle';
  List<PipelineVisitView> get visits => [
    for (final x in objs(json, 'visits')) PipelineVisitView(x),
  ];

  /// A node's status: 'idle' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped'.
  String nodeStatus(String id) => str(obj(obj(json, 'nodes'), id), 'status') ?? 'idle';

  /// How many visits a node started.
  int nodeVisits(String id) => numOf(obj(obj(json, 'nodes'), id), 'visits')?.toInt() ?? 0;

  /// The decisions on the edges, by edge id: `{ from, to, fired, count, live }`.
  Json get edges => obj(json, 'edges') ?? const {};
  int get runs => i('runs');
  String? get error => s('error');
  String? get failedNode => s('failedNode');
}

/// The graph of agents of a run in the Orchestrator mode (`GraphView`).
class GraphView extends JsonView {
  const GraphView(super.json);
  List<GraphVersionView> get versions => [
    for (final x in objs(json, 'versions')) GraphVersionView(x),
  ];
  List<GraphEditView> get edits => [for (final x in objs(json, 'edits')) GraphEditView(x)];
  int? get maxEdits => iOrNull('maxEdits');
  PipelineRunView get run => PipelineRunView(obj(json, 'run') ?? const {});
  GraphVersionView? get latest => versions.lastOrNull;
}

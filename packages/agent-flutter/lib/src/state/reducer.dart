// The reducer that turns the agent's event stream into the chat's state: a line-for-line port of
// @dudko.dev/agent-web-ui's `agentStateReducer` (`src/state.ts`). A pure function of
// (state, action): no clock (times come in on the action as `at`), no randomness (ids from the
// monotonic `seq`), no I/O - so the same events give the same state as the web UI, field by field
// (`test/traces_test.dart` replays agent-protocol's client traces and compares).
//
// The state is the web UI's `AgentUiState` as JSON (`Json`); `AgentUiState` (types.dart) is the
// typed view a widget reads. The Orchestrator mode's graph (`orchestrator.*`, the engine's
// `pipeline.*` events, a node's helper events) is folded by `pipeline_state.dart`'s port of the
// web UI's `pipelineStateReducer` into `graph`.

import 'json.dart';
import 'pipeline_state.dart';
import 'questions.dart';

// ── actions ──────────────────────────────────────────────────────────────

/// What the reducer is told (`AgentAction`).
sealed class AgentAction {
  const AgentAction();
}

/// Clear the whole conversation (transcript + current run), keeping status.
class ResetAction extends AgentAction {
  const ResetAction();
}

/// Set the lifecycle status (`idle` | `initializing` | `ready` | `running` | `error`).
class StatusAction extends AgentAction {
  const StatusAction(this.status, [this.error]);
  final String status;
  final String? error;
}

/// Fold one agent event (its JSON: the core's `toJson()`, or a frame of a gateway's stream).
class EventAction extends AgentAction {
  const EventAction(
    this.event, {
    this.maxEvents,
    this.at,
    this.attachments,
    this.byVoice = false,
    this.remote = false,
    this.goal,
    this.lang,
  });
  final Json event;
  final int? maxEvents;

  /// ms epoch, from the controller's clock.
  final int? at;

  /// What the user turn a `run.start` opens shows as attached.
  final List<Json>? attachments;

  /// With the run's own `run.start`: its words were recognized from the person's voice.
  final bool byVoice;

  /// The event is another tab's run of this conversation.
  final bool remote;

  /// With `session.busy`: the goal that waits.
  final String? goal;

  /// With `run.start`: the chat's language, kept on the turn's messages.
  final String? lang;
}

/// Another tab's run of this conversation (`running`, `runId`, `ended`), or null: none in view.
class RemoteAction extends AgentAction {
  const RemoteAction(this.remote);
  final Json? remote;
}

/// The agent's notebook as it is now.
class NotebookAction extends AgentAction {
  const NotebookAction(this.lessons);
  final List<Json> lessons;
}

/// Replace the transcript with a saved conversation.
class LoadAction extends AgentAction {
  const LoadAction(this.messages, [this.totalUsage]);
  final List<Json> messages;
  final Json? totalUsage;
}

/// Words said and answered that no run made (a live voice model): two finished messages.
class ExchangeAction extends AgentAction {
  const ExchangeAction({this.user = '', this.assistant = '', required this.at, this.lang});
  final String user;
  final String assistant;
  final int at;
  final String? lang;
}

/// The chat's language was changed (null: nothing said of it). The answer being written takes it;
/// what is written keeps its own.
class ChatLanguageAction extends AgentAction {
  const ChatLanguageAction(this.lang);
  final String? lang;
}

/// The voice was cut on this answer: show [spoken], keep the whole in `written`.
class SpokenAction extends AgentAction {
  const SpokenAction(this.id, this.spoken);
  final String id;
  final String spoken;
}

/// The run is over and these messages never reached the model.
class UndeliveredAction extends AgentAction {
  const UndeliveredAction(this.texts, {this.keepQueued = false, this.settle = false});
  final List<String> texts;
  final bool keepQueued;

  /// The messages are dealt with - sent again, discarded, or taken by a follow-up run - and are no
  /// longer kept with the turn they were said to (`ChatMessage.queued`).
  final bool settle;
}

/// The text went to the conversation's run in another tab, which has not answered yet.
class RemoteSendAction extends AgentAction {
  const RemoteSendAction(this.id, this.text);
  final String id;
  final String text;
}

/// That tab's answer to [RemoteSendAction]: `taken`, `refused` or `unknown`.
class RemoteAnswerAction extends AgentAction {
  const RemoteAnswerAction(this.id, this.text, this.answer);
  final String id;
  final String text;
  final String answer;
}

/// The user sent a goal: its turn is shown at once until the run's `run.start` replaces it.
class SubmittedAction extends AgentAction {
  const SubmittedAction(this.goal, {this.attachments, this.runId, this.byVoice = false, this.lang});
  final String goal;
  final String? lang;

  /// The id the run will have (`RunOptions.runId`), when the caller names it.
  final String? runId;
  final List<Json>? attachments;
  final bool byVoice;
}

/// Reading this answer aloud was stopped at [offset] of its text (null: it is not, any more): kept
/// on the message, for the view to show and to read on from.
class HeardAction extends AgentAction {
  const HeardAction(this.id, this.offset);
  final String id;
  final int? offset;
}

class _Ctx {
  const _Ctx({
    this.at,
    this.attachments,
    this.byVoice = false,
    this.remote = false,
    this.goal,
    this.lang,
  });
  final String? lang;
  final int? at;
  final List<Json>? attachments;
  final bool byVoice;
  final bool remote;
  final String? goal;
}

// ── helpers ──────────────────────────────────────────────────────────────

/// ≈ tokens of a value as the model sees it (chars / 4).
int approxTokens(Object? value) {
  if (identical(value, undef)) return 0;
  final text = value is String ? value : jsStringify(value);
  return (text.length / 4).ceil();
}

/// The six-field usage record, all zero.
Json emptyUsage() => {
  'inputTokens': 0,
  'outputTokens': 0,
  'totalTokens': 0,
  'reasoningTokens': 0,
  'cachedInputTokens': 0,
  'cacheWriteTokens': 0,
};

const _usageCounts = [
  'mediaCalls',
  'imagesGenerated',
  'speechCharacters',
  'transcriptionSeconds',
  'decisionCalls',
];

num _n(Object? m, String k) => numOf(m, k) ?? 0;

/// Two usage records added (`addUsage`).
Json addUsage(Json a, Json b) {
  final sum = <String, Object?>{
    'inputTokens': _n(a, 'inputTokens') + _n(b, 'inputTokens'),
    'outputTokens': _n(a, 'outputTokens') + _n(b, 'outputTokens'),
    'totalTokens': _n(a, 'totalTokens') + _n(b, 'totalTokens'),
    'reasoningTokens': _n(a, 'reasoningTokens') + _n(b, 'reasoningTokens'),
    'cachedInputTokens': _n(a, 'cachedInputTokens') + _n(b, 'cachedInputTokens'),
    'cacheWriteTokens': _n(a, 'cacheWriteTokens') + _n(b, 'cacheWriteTokens'),
  };
  for (final key in _usageCounts) {
    final n = _n(a, key) + _n(b, key);
    if (n != 0) sum[key] = n;
  }
  return sum;
}

/// The language of the chat in view (BCP-47), as its messages keep it; null: it has none of its
/// own, the app's is spoken.
String? chatLanguageOf(Json state) {
  final messages = objs(state, 'messages');
  for (var i = messages.length - 1; i >= 0; i--) {
    final lang = messages[i]['nextLang'] ?? messages[i]['lang'];
    if (lang is String && lang.isNotEmpty) return lang;
  }
  final language = state['language'];
  return language is String && language.isNotEmpty ? language : null;
}

/// A fresh, empty state (`createInitialAgentState`).
Json createInitialAgentState() => {
  'status': 'idle',
  'planThought': '',
  'steps': <Object?>[],
  'finalText': '',
  'finalReasoning': '',
  'totalUsage': emptyUsage(),
  'approvals': <Object?>[],
  'subagents': <Object?>[],
  'queued': <Object?>[],
  'notes': <Object?>[],
  'undelivered': <Object?>[],
  'skills': <Object?>[],
  'learned': <Object?>[],
  'learnedNow': <Object?>[],
  'fetches': <Object?>[],
  'discoveredTools': <Object?>[],
  'compactions': <Object?>[],
  'usage': emptyUsage(),
  'stopped': false,
  'messages': <Object?>[],
  'events': <Object?>[],
  'seq': 0,
};

/// The core's sentinel for a step the executor could not complete.
const _blockerMark = '[BLOCKER]';

/// The core's `REPLAY_NOTE` (`tiers.ts`).
const replayNoteOfCore =
    '[not run again: this exact call already succeeded in an earlier attempt at this step, and its effect is in place. Its result then:]';

bool _isReplayedOutput(Object? output) => output is String && output.startsWith(replayNoteOfCore);

List<Json> _l(Json state, String k) => objs(state, k);
int _seq(Json state) => (numOf(state, 'seq') ?? 0).toInt();

Json _resetRun(Json state) => spread(createInitialAgentState(), {
  'status': state['status'],
  'messages': state['messages'],
  'totalUsage': state['totalUsage'],
  'seq': state['seq'],
  'learned': state['learned'],
  'approvals': [
    for (final a in _l(state, 'approvals'))
      if (a['app'] != null && a['status'] == 'pending') a,
  ],
  'queued': _sentToOtherTab(_l(state, 'queued')),
});

List<Json> _sentToOtherTab(List<Json> queued) => [
  for (final q in queued)
    if (q['sentTo'] == 'another-tab') q,
];

int _sentEntryOf(List<Json> queued, String text) => queued.indexWhere((q) {
  if (q['sentTo'] != 'another-tab') return false;
  final t = '${q['text']}';
  return t == text ||
      (text.endsWith('…') &&
          t.length > text.length &&
          t.startsWith(text.substring(0, text.length - 1)));
});

List<Json> _patchById(List<Json> items, String? id, Json Function(Json) fn) => [
  for (final s in items) s['id'] == id ? fn(s) : s,
];

/// A change of the app a request is about (the core's `change`): only one that is whole.
Map<String, Object?> _changeOf(Object? change) =>
    change is Map &&
        (change['kind'] == 'setting' || change['kind'] == 'action') &&
        change['id'] is String &&
        change['label'] is String
    ? {'change': change}
    : const {};

/// The core's `site` (`egress.ask`): taken whole or not at all.
Map<String, Object?> _siteOf(Object? site) =>
    site is Map && site['host'] is String && site['url'] is String
    ? {
        'site': {'host': site['host'], 'url': site['url']},
      }
    : const {};

/// The core's `siteWrite` (`egress.siteHeaders`): taken whole or not at all.
Map<String, Object?> _siteWriteOf(Object? write) =>
    write is Map &&
        write['method'] is String &&
        write['url'] is String &&
        write['host'] is String &&
        write['headers'] is List &&
        (write['headers'] as List).every((h) => h is String) &&
        (write['body'] == null || write['body'] is String) &&
        (write['contentType'] == null || write['contentType'] is String)
    ? {'siteWrite': write}
    : const {};

/// The core's `beyondGrant` (a call outside what a schedule's run was allowed): read as data.
Map<String, Object?> _beyondGrantOf(Map<Object?, Object?> event) =>
    event['beyondGrant'] == true ? const {'beyondGrant': true} : const {};

Map<String, Object?> _summaryOf(Object? summary) => summary is String && summary.trim().isNotEmpty
    ? {'summary': summary.length > 4000 ? summary.substring(0, 4000) : summary}
    : const {};

Json _withoutSkillBody(Json a) {
  final skill = obj(a, 'skill');
  if (skill == null || !skill.containsKey('body')) return a;
  return spread(a, {
    'skill': without(skill, const ['body']),
  });
}

// A request still waiting is kept with its turn, without what `_withoutSkillBody` takes out; the
// same map for the same request, so that the turn changes only when the request does.
final _bodiless = Expando<Json>();

Json _keptApproval(Json a) {
  final skill = obj(a, 'skill');
  if (skill == null || !skill.containsKey('body')) return a;
  return _bodiless[a] ??= _withoutSkillBody(a);
}

/// The messages with what the person has dealt with - sent again, discarded, or taken by a
/// follow-up run - no longer kept as waiting: all of the last run's, and elsewhere what was offered
/// back.
List<Json> _withoutQueued(Json state) {
  final offered = {for (final t in list(state, 'undelivered')) '$t'};
  return _mapped(_l(state, 'messages'), (m) {
    if (m['queued'] == null || isTruthy(m['remote'])) return m;
    final had = objs(m, 'queued');
    final left = m['id'] == state['runMessageId'] && m['pending'] != true
        ? const <Json>[]
        : [
            for (final q in had)
              if (!offered.contains('${q['text']}')) q,
          ];
    if (left.length == had.length) return m;
    final rest = without(m, const ['queued']);
    return left.isEmpty ? rest : spread(rest, {'queued': left});
  });
}

const _statusOfAction = {'accept': 'accepted', 'decline': 'declined', 'cancel': 'cancelled'};

Json _addElicitation(Json state, Json event, Map<String, Object?> extra) {
  final list = _l(state, 'elicitations');
  if (list.any((e) => e['id'] == event['id'])) return state;
  return spread(state, {
    'elicitations': [
      ...list,
      {
        'id': event['id'],
        'server': event['server'],
        'tool': event['tool'],
        if (event.containsKey('mode')) 'mode': event['mode'],
        'message': event['message'],
        if (isTruthy(event['requestedSchema'])) 'requestedSchema': event['requestedSchema'],
        if (isTruthy(event['url'])) 'url': event['url'],
        if (isTruthy(extra['stepId'])) 'stepId': extra['stepId'],
        if (isTruthy(extra['subagent'])) 'subagent': extra['subagent'],
        if (extra['remote'] == true) 'remote': true,
        'status': 'pending',
      },
    ],
  });
}

Json _answerElicitation(Json state, Json event, String? stepId) {
  Json answered(Json e) => spread(e, {
    'status': _statusOfAction[event['action']],
    'automatic': val(event, 'automatic'),
    if (isTruthy(event['reason'])) 'reason': event['reason'],
    if (isTruthy(event['fields'])) 'fields': event['fields'],
  });
  final list = _l(state, 'elicitations');
  return spread(state, {
    'elicitations': list.any((e) => e['id'] == event['id'])
        ? [for (final e in list) e['id'] == event['id'] ? answered(e) : e]
        : [
            ...list,
            answered({
              'id': event['id'],
              'server': event['server'],
              'tool': event['tool'],
              'message': '',
              if (isTruthy(stepId)) 'stepId': stepId,
              'status': 'pending',
            }),
          ],
  });
}

Json _addQuestion(Json state, Json event, Map<String, Object?> extra) {
  final list = _l(state, 'questions');
  if (list.any((q) => q['id'] == event['id'])) return state;
  return spread(state, {
    'questions': [
      ...list,
      {
        'id': event['id'],
        'question': event['question'],
        'options': [for (final o in objs(event, 'options')) Json.of(o)],
        'multiple': val(event, 'multiple'),
        'allowOther': val(event, 'allowOther'),
        if (isTruthy(extra['stepId'])) 'stepId': extra['stepId'],
        if (isTruthy(extra['subagent'])) 'subagent': extra['subagent'],
        if (extra['remote'] == true) 'remote': true,
        'status': 'pending',
      },
    ],
  });
}

Json _answerQuestion(Json state, Json event) {
  final questions = _l(state, 'questions');
  if (!questions.any((q) => q['id'] == event['id'])) return state;
  return spread(state, {
    'questions': [
      for (final q in questions)
        q['id'] == event['id']
            ? spread(q, {
                'status': event['action'],
                'automatic': val(event, 'automatic'),
                if (event['action'] == 'choice' && isTruthy(event['choice']))
                  'choice': List<Object?>.of(list(event, 'choice')),
                if (isTruthy(event['reason'])) 'reason': event['reason'],
              })
            : q,
    ],
  });
}

String? _runningStepId(List<Json> steps) {
  for (final s in steps.reversed) {
    if (s['status'] == 'running') return s['id'] as String?;
  }
  return null;
}

bool _whole(Object? n) => n is int || (n is double && n == n.truncateToDouble() && n.isFinite);

String _stepPlace(Object? index, Object? total) {
  if (_whole(index) && _whole(total)) {
    final i = (index as num).toInt();
    final t = (total as num).toInt();
    if (i >= 1 && t >= i) return '$i/$t';
  }
  if (_whole(index) && (index as num) >= 0 && identical(total, undef)) {
    return '${index.toInt() + 1}';
  }
  if (_whole(index) && (index as num) >= 1) return '${index.toInt()}';
  return '?';
}

Json _applySubagentEvent(Json view, Json event) {
  switch (event['type']) {
    case 'step.start':
      final place = _stepPlace(val(event, 'index'), val(event, 'total'));
      return spread(view, {
        'steps': _n(view, 'steps') + 1,
        'activity': 'step $place: ${str(obj(event, 'step'), 'description')}',
        // The same in parts, for a front end that words it itself (the web's `doing`).
        'doing': {'kind': 'step', 'place': place, 'text': str(obj(event, 'step'), 'description')},
        if (event.containsKey('model')) 'model': event['model'],
        if (event.containsKey('tier')) 'tier': event['tier'],
      });
    case 'step.escalated':
      return spread(view, {
        'tier': event['to'],
        if (isTruthy(event['model'])) 'model': event['model'],
      });
    case 'step.tool-call':
      return spread(view, {
        'toolCalls': _n(view, 'toolCalls') + 1,
        'activity': '→ ${event['name']}',
        'doing': {'kind': 'tool', 'name': event['name']},
      });
    case 'final.text-delta':
      return spread(view, {
        'text': '${view['text'] ?? ''}${event['delta'] ?? ''}',
        'activity': 'writing the answer',
        'doing': {'kind': 'writing'},
      });
    case 'final':
      return spread(view, {'text': event['text']});
    case 'usage':
      return spread(view, {
        'usage': addUsage(obj(view, 'usage') ?? emptyUsage(), obj(event, 'usage') ?? emptyUsage()),
      });
    default:
      return view;
  }
}

/// A subagent that is over is doing nothing.
Json _settled(Json view) => <String, Object?>{...view}..remove('doing');

Json _newSubagentNode(String id, Map<String, Object?> told, String? stepId, _Ctx ctx) => {
  'id': id,
  ...told,
  'status': 'running',
  'stepId': ?stepId,
  'startedAt': ?ctx.at,
  'activity': 'starting',
  'doing': {'kind': 'starting'},
  'steps': 0,
  'toolCalls': 0,
  'text': '',
  'usage': emptyUsage(),
};

Json _ensureSubagent(Json state, String id, Object? name, List<String> ancestors, _Ctx ctx) {
  final subs = _l(state, 'subagents');
  if (subs.any((s) => s['id'] == id)) return state;
  final parentId = ancestors.isEmpty ? null : ancestors.last;
  final parent = parentId == null ? null : _find(subs, parentId);
  final stepId = parent != null ? str(parent, 'stepId') : _runningStepId(_l(state, 'steps'));
  final node = <String, Object?>{
    'id': id,
    'name': name,
    'task': '',
    'parentId': ?parentId,
    'depth': ancestors.length + 1,
    'status': 'running',
    if (isTruthy(stepId)) 'stepId': stepId,
    'startedAt': ?ctx.at,
    'activity': 'starting',
    'doing': {'kind': 'starting'},
    'steps': 0,
    'toolCalls': 0,
    'text': '',
    'usage': emptyUsage(),
  };
  return spread(state, {
    'subagents': [...subs, node],
  });
}

Json? _find(List<Json> items, Object? id) {
  for (final x in items) {
    if (x['id'] == id) return x;
  }
  return null;
}

Json _startSubagent(Json state, Json event, List<String> ancestors, _Ctx ctx) {
  final depthOfEvent = numOf(event, 'depth')?.toInt() ?? 1;
  final depth = depthOfEvent > ancestors.length + 1 ? depthOfEvent : ancestors.length + 1;
  final parentId = ancestors.isNotEmpty
      ? ancestors.last
      : (depth > 1 ? str(event, 'parentId') : null);
  final told = <String, Object?>{
    'name': event['name'],
    'task': event['task'],
    'depth': depth,
    if (isTruthy(parentId)) 'parentId': parentId,
    if (isTruthy(event['profile'])) 'profile': event['profile'],
    if (isTruthy(event['dynamic'])) 'dynamic': true,
    if (isTruthy(event['role'])) 'role': event['role'],
    if (isTruthy(event['tools'])) 'tools': event['tools'],
  };
  final subs = _l(state, 'subagents');
  if (subs.any((s) => s['id'] == event['id'])) {
    return spread(state, {'subagents': _patchById(subs, '${event['id']}', (s) => spread(s, told))});
  }
  final parent = isTruthy(parentId) ? _find(subs, parentId) : null;
  final stepId = parent != null ? str(parent, 'stepId') : _runningStepId(_l(state, 'steps'));
  // TypeScript writes `stepId` even when it is undefined - which JSON leaves out.
  final node = _newSubagentNode('${event['id']}', told, stepId, ctx);
  return spread(state, {
    'subagents': [...subs, node],
  });
}

Map<String, Object?> _subagentDuration(Json s, int? at) {
  final started = numOf(s, 'startedAt');
  if (at == null || started == null) return const {};
  final d = at - started;
  return {'durationMs': d < 0 ? 0 : d};
}

Json _addMedia(Json state, Json view) => spread(state, {
  'media': [..._l(state, 'media'), view],
  if (isTruthy(view['stepId']))
    'steps': _patchById(
      _l(state, 'steps'),
      view['stepId'] as String?,
      (s) => spread(s, {
        'media': [..._l(s, 'media'), view],
      }),
    ),
});

Json _mediaOf(Json event, bool withStep) {
  final refs = obj(event, 'references');
  return {
    'kind': event['kind'],
    'path': event['path'],
    'mediaType': event['mediaType'],
    'bytes': event['bytes'],
    'model': event['model'],
    if (refs != null)
      'references': {
        'used': refs['used'] == true,
        'count': refs['count'],
        'paths': List<Object?>.of(list(refs, 'paths')),
      },
    if (withStep && obj(event, 'step') != null) 'stepId': obj(event, 'step')!['id'],
  };
}

Json _addApp(Json state, Json event, [Json? by]) {
  if (_l(state, 'apps').any((a) => a['id'] == event['id'])) return state;
  final step = obj(event, 'step');
  final view = <String, Object?>{
    'id': event['id'],
    'server': event['server'],
    'tool': event['tool'],
    'toolName': event['toolName'],
    'resourceUri': event['resourceUri'],
    'input': event['input'],
    if (isTruthy(event['result'])) 'result': event['result'],
    if (by == null && step != null) 'stepId': step['id'],
    'by': ?by,
  };
  final steps = by == null && step != null
      ? _patchById(_l(state, 'steps'), step['id'] as String?, (s) {
          final calls = _l(s, 'toolCalls');
          var i = calls.length - 1;
          while (i >= 0 && !(calls[i]['name'] == event['tool'] && !isTruthy(calls[i]['app']))) {
            i -= 1;
          }
          if (i < 0) return s;
          final next = List<Json>.of(calls);
          next[i] = spread(next[i], {'app': event['id']});
          return spread(s, {'toolCalls': next});
        })
      : state['steps'];
  return spread(state, {
    'steps': steps,
    'apps': [..._l(state, 'apps'), view],
  });
}

Json _fileWritten(Json state, Json event, [Json? by]) {
  final files = _l(state, 'writtenFiles');
  final i = files.indexWhere((f) => f['path'] == event['path']);
  final step = obj(event, 'step');
  final view = <String, Object?>{
    'path': event['path'],
    'mediaType': event['mediaType'],
    'bytes': event['bytes'],
    'writes': (i >= 0 ? _n(files[i], 'writes') : 0) + 1,
    if (by == null && step != null) 'stepId': step['id'],
    'by': ?by,
  };
  return spread(state, {
    'writtenFiles': i >= 0
        ? [for (var k = 0; k < files.length; k++) k == i ? view : files[k]]
        : [...files, view],
  });
}

Json _fileDeleted(Json state, Object? path) {
  final files = _l(state, 'writtenFiles');
  if (!state.containsKey('writtenFiles') || !files.any((f) => f['path'] == path)) return state;
  return spread(state, {
    'writtenFiles': [
      for (final f in files)
        if (f['path'] != path) f,
    ],
  });
}

Json _transcriptOf(Json event) => {
  'source': event['source'],
  'name': event['name'],
  'text': event['text'],
  if (isTruthy(event['language'])) 'language': event['language'],
  if (event.containsKey('durationInSeconds')) 'durationInSeconds': event['durationInSeconds'],
  'model': event['model'],
};

Json _helperOf(Json? node, String id, int depth) => {
  'id': id,
  'depth': depth,
  if (node != null) 'name': node['name'],
  if (node != null && isTruthy(node['role'])) 'role': node['role'],
};

Json _applySubagent(Json state, Json event, List<String> ancestors, _Ctx ctx) {
  final id = '${event['id']}';
  switch (event['type']) {
    case 'subagent.start':
      return _startSubagent(state, event, ancestors, ctx);

    case 'subagent.event':
      final known = _ensureSubagent(state, id, event['name'], ancestors, ctx);
      final inner = obj(event, 'event') ?? const {};
      final subs = _l(known, 'subagents');
      Json? self() => _find(subs, id);
      switch (inner['type']) {
        case 'subagent.start':
        case 'subagent.event':
        case 'subagent.complete':
        case 'subagent.error':
          return _applySubagent(known, inner, [...ancestors, id], ctx);
        case 'tool.approval-requested':
          final helper = obj(inner, 'subagent');
          if (helper == null || _l(known, 'approvals').any((a) => a['id'] == inner['id'])) {
            return known;
          }
          final node = _find(subs, helper['id']);
          return spread(known, {
            'approvals': [
              ..._l(known, 'approvals'),
              {
                'id': inner['id'],
                'name': inner['name'],
                'input': val(inner, 'input'),
                'readOnly': val(inner, 'readOnly'),
                if (node != null && node.containsKey('stepId')) 'stepId': node['stepId'],
                'subagent': _helperOf(node, '${helper['id']}', _n(helper, 'depth').toInt()),
                if (isTruthy(inner['skill'])) 'skill': inner['skill'],
                if (isTruthy(inner['rule'])) 'rule': inner['rule'],
                if (list(inner, 'mcpSkills').isNotEmpty) 'mcpSkills': inner['mcpSkills'],
                ..._summaryOf(inner['summary']),
                ..._changeOf(inner['change']),
                ..._siteOf(inner['site']),
                ..._siteWriteOf(inner['siteWrite']),
                ..._beyondGrantOf(inner),
                if (ctx.remote) 'remote': true,
                'status': 'pending',
              }..removeWhere((_, v) => identical(v, undef)),
            ],
          });
        case 'tool.approval-resolved':
          if (!_l(known, 'approvals').any((a) => a['id'] == inner['id'])) return known;
          return spread(known, {
            'approvals': _patchById(
              _l(known, 'approvals'),
              '${inner['id']}',
              (a) => _withoutSkillBody(
                spread(a, {
                  'status': inner['approved'] == true ? 'approved' : 'denied',
                  'reason': val(inner, 'reason'),
                  'automatic': val(inner, 'automatic'),
                }),
              ),
            ),
          });
        case 'mcp.elicitation-requested':
          final helper = obj(inner, 'subagent');
          final node = helper != null ? _find(subs, helper['id']) : null;
          return _addElicitation(known, inner, {
            if (ctx.remote) 'remote': true,
            'stepId': str(node ?? self(), 'stepId'),
            if (helper != null)
              'subagent': _helperOf(node, '${helper['id']}', _n(helper, 'depth').toInt()),
          });
        case 'mcp.elicitation-answered':
          return _answerElicitation(known, inner, str(self(), 'stepId'));
        case 'user.question-asked':
          final asker = obj(inner, 'subagent') ?? {'id': id, 'depth': ancestors.length + 1};
          final node = _find(subs, asker['id']);
          return _addQuestion(known, inner, {
            if (ctx.remote) 'remote': true,
            'stepId': str(node ?? self(), 'stepId'),
            'subagent': _helperOf(node, '${asker['id']}', _n(asker, 'depth').toInt()),
          });
        case 'user.question-answered':
          return _answerQuestion(known, inner);
        case 'media.generated':
          return _addMedia(known, _mediaOf(inner, false));
        case 'media.transcribed':
          return spread(known, {
            'transcripts': [..._l(known, 'transcripts'), _transcriptOf(inner)],
          });
        case 'file.written':
          final node = self();
          return _fileWritten(known, inner, {
            'id': id,
            'name': node?['name'] ?? event['name'],
            if (node != null && isTruthy(node['role'])) 'role': node['role'],
          });
        case 'file.deleted':
          return _fileDeleted(known, inner['path']);
        case 'mcp.app':
          if (ctx.remote) return known;
          final node = self();
          return _addApp(known, inner, {
            'id': id,
            'name': node?['name'] ?? event['name'],
            if (node != null && isTruthy(node['role'])) 'role': node['role'],
          });
        default:
          return spread(known, {
            'subagents': _patchById(subs, id, (s) => _applySubagentEvent(s, inner)),
          });
      }

    case 'subagent.complete':
      final known = _ensureSubagent(state, id, event['name'], ancestors, ctx);
      return spread(known, {
        'subagents': _patchById(
          _l(known, 'subagents'),
          id,
          (s) => spread(_settled(s), {
            'status': 'done',
            'activity': 'done',
            'text': event['text'],
            'usage': event['usage'],
            ..._subagentDuration(s, ctx.at),
          }),
        ),
      });

    case 'subagent.error':
      final known = _ensureSubagent(state, id, event['name'], ancestors, ctx);
      final stopped = isTruthy(event['stopped']);
      return spread(known, {
        'subagents': _patchById(
          _l(known, 'subagents'),
          id,
          (s) => spread(_settled(s), {
            'status': stopped ? 'stopped' : 'error',
            'activity': stopped ? 'stopped' : 'failed',
            'error': val(event, 'error'),
            if (isTruthy(event['usage'])) 'usage': event['usage'],
            ..._subagentDuration(s, ctx.at),
          }),
        ),
      });
  }
  return state;
}

/// The flat `subagents` list as a tree: each node (a copy) with `children`, in start order. A
/// node whose parent is not in the list, or whose parents loop back to it, is a root.
List<Json> subagentTree(List<Json> subagents) {
  final nodes = <String, Json>{};
  for (final s in subagents) {
    nodes['${s['id']}'] = {...s, 'children': <Json>[]};
  }
  bool loops(Json node) {
    var up = node['parentId'];
    for (var i = 0; up != null && i <= nodes.length; i++) {
      if (up == node['id']) return true;
      up = nodes['$up']?['parentId'];
    }
    return false;
  }

  final roots = <Json>[];
  for (final node in nodes.values) {
    final parent = node['parentId'] != null && !loops(node) ? nodes['${node['parentId']}'] : null;
    if (parent != null) {
      (parent['children'] as List<Json>).add(node);
    } else {
      roots.add(node);
    }
  }
  return roots;
}

List<Json> _finalizeAssistant(
  List<Json> messages,
  String content, [
  Map<String, Object?> extra = const {},
]) {
  for (var i = messages.length - 1; i >= 0; i--) {
    final m = messages[i];
    if (m['role'] == 'assistant' && m['pending'] == true) {
      final next = List<Json>.of(messages);
      next[i] = spread(m, {
        'content': content.isNotEmpty ? content : m['content'],
        'pending': false,
        ...extra,
      });
      return next;
    }
  }
  return messages;
}

Map<String, Object?> _runDuration(Json state, int? at) {
  final started = numOf(state, 'runStartedAt');
  if (at == null || started == null) return const {};
  final d = at - started;
  return {'durationMs': d < 0 ? 0 : d};
}

Json _notAsAnswer(Json s) => s.containsKey('asAnswer') ? without(s, const ['asAnswer']) : s;

List<Json> _streamAssistant(List<Json> messages, String content) {
  for (var i = messages.length - 1; i >= 0; i--) {
    final m = messages[i];
    if (m['role'] == 'assistant' && m['pending'] == true) {
      final next = List<Json>.of(messages);
      next[i] = spread(m, {'content': content});
      return next;
    }
  }
  return messages;
}

const _waitingId = 'waiting-for-session';

Json _withoutBusy(Json state) {
  if (!isTruthy(state['sessionBusy'])) return state;
  final rest = without(state, const ['sessionBusy']);
  return spread(rest, {
    'queued': [
      for (final q in _l(rest, 'queued'))
        if (q['id'] != _waitingId) q,
    ],
  });
}

Json _withoutSubmitted(Json state) {
  final submitted = obj(state, 'submitted');
  if (submitted == null) return state;
  final rest = without(state, const ['submitted']);
  final ids = {submitted['userId'], submitted['assistantId']};
  return spread(rest, {
    'messages': [
      for (final m in _l(rest, 'messages'))
        if (!ids.contains(m['id'])) m,
    ],
  });
}

/// [list] through [fn]; the very list when nothing changed.
List<Json> _mapped(List<Json> list, Json Function(Json) fn) {
  final out = [for (final x in list) fn(x)];
  for (var i = 0; i < out.length; i++) {
    if (!identical(out[i], list[i])) return out;
  }
  return list;
}

Json _settledCall(Json c) =>
    c['status'] == 'calling' ? spread(c, {'status': 'done', 'ok': false, 'unfinished': true}) : c;

Json _settledStep(Json s) {
  final calls = objs(s, 'toolCalls');
  final settled = _mapped(calls, _settledCall);
  final running = s['status'] == 'running';
  if (!running && identical(settled, calls)) return s;
  return spread(s, {
    if (!identical(settled, calls)) 'toolCalls': settled,
    if (running) ...{'status': 'done', 'blocked': true},
  });
}

Json _settledSubagent(Json s) => s['status'] == 'running' ? spread(s, {'status': 'stopped'}) : s;

Json _settledApproval(Json a) => a['status'] == 'pending'
    ? spread(a, {'status': 'denied', 'automatic': true, 'unanswered': true})
    : a;

bool _sameValue(Object? a, Object? b) {
  if (a is Map && b is Map) {
    return a.length == b.length && a.keys.every((k) => _sameValue(a[k], b[k]));
  }
  if (a is List && b is List) {
    return a.length == b.length &&
        Iterable<int>.generate(a.length).every((i) => _sameValue(a[i], b[i]));
  }
  return a == b;
}

/// Whether a request can be about this row's call: what both say of it is the same.
bool _asksAbout(Json c, Json a) {
  if (c['status'] != 'calling' || c['name'] != a['name']) return false;
  final said = c['input'];
  final asked = a['input'];
  if (said is! Map || asked is! Map) return _sameValue(said, asked);
  // A tool's schema may drop or add a name between the two (a model on the device writes its own).
  return asked.keys.every((k) => !said.containsKey(k) || _sameValue(said[k], asked[k]));
}

/// The steps without the rows of calls still waiting to be allowed: those had not begun. The row
/// and the request are told apart, so a chat saved as the request came may or may not hold the
/// row, and read again it said "not finished" beside "not answered". A request made from inside a
/// call that was running (a skill it reads, a file a program writes: another name, or other
/// arguments) leaves that call's row, and a helper's or an app's calls have no rows here.
List<Json> _withoutUnbegun(List<Json> steps, List<Json> approvals) {
  var all = steps;
  for (final a in approvals) {
    if (a['status'] != 'pending') continue;
    if (a['app'] != null || a['skill'] != null || a['subagent'] != null) continue;
    all = _mapped(all, (s) {
      if (s['id'] != a['stepId']) return s;
      final calls = objs(s, 'toolCalls');
      final at = calls.lastIndexWhere((c) => _asksAbout(c, a));
      if (at < 0) return s;
      return spread(s, {
        'toolCalls': [...calls.sublist(0, at), ...calls.sublist(at + 1)],
      });
    });
  }
  return all;
}

/// A message as a saved chat is shown: nothing of its run goes on. An answer saved while it was
/// being written was interrupted; a step still running did not finish, a helper was stopped, a tool
/// call has no result and a request for consent was not answered - nor had the call it was for
/// begun. A message with nothing of that kind as it is (the very map).
Json asLoaded(Json m) {
  final pending = m['pending'] == true;
  if (m['role'] != 'assistant') return pending ? spread(m, {'pending': false}) : m;
  final changed = <String, Object?>{};
  void settle(String key, Json Function(Json) fn, [List<Json> Function(List<Json>)? first]) {
    if (m[key] == null) return;
    final had = objs(m, key);
    final now = _mapped(first == null ? had : first(had), fn);
    if (!identical(now, had)) changed[key] = now;
  }

  settle('steps', _settledStep, (steps) => _withoutUnbegun(steps, objs(m, 'approvals')));
  settle('subagents', _settledSubagent);
  settle('approvals', _settledApproval);
  if (!pending && changed.isEmpty) return m;
  return spread(m, {
    if (pending) ...{'pending': false, 'interrupted': true},
    ...changed,
  });
}

Json _keepSubmitted(Json state) =>
    obj(state, 'submitted') == null ? state : without(state, const ['submitted']);

// The Orchestrator mode: the graph's versions and edits, and its run as the pipeline view folds it.
// A node's agent speaks as a helper (`subagent.event` with `nodeId`): its inner event is the
// pipeline view's, the envelope (and the helper's start / end) the transcript's as ever.
Json? _applyGraphEvent(Json? graph, Json event, int? at) {
  final type = event['type'];
  if (type == 'orchestrator.graph') {
    // Announced again on a resume: the versions so far stay.
    if (graph != null && list(graph, 'versions').isNotEmpty) return graph;
    return {
      'versions': [
        {
          'version': event['version'],
          'graph': event['graph'],
          'definition': event['definition'],
          'by': 'planner',
        },
      ],
      'edits': const <Object?>[],
      if (event['maxEdits'] is num) 'maxEdits': event['maxEdits'],
      'run': pipelineStateReducer(createInitialPipelineState(), const PipelineRunStart('')),
    };
  }
  if (graph == null) return null;
  final run = obj(graph, 'run') ?? createInitialPipelineState();
  if (type == 'orchestrator.edit') {
    final status = event['status'];
    final versions = objs(graph, 'versions');
    final pending = [
      for (final e in objs(graph, 'edits'))
        if (e['status'] != 'pending-approval') e,
    ];
    if (status == 'applied' &&
        event['mode'] == 'edit' &&
        isTruthy(event['graph']) &&
        isTruthy(event['definition'])) {
      if (versions.any((v) => v['version'] == event['version'])) return graph;
      final before = versions.lastOrNull;
      final diff =
          event['diff'] ??
          (before != null
              ? renderGraphVersionDiff(
                  graphVersionDiff(
                    obj(before, 'definition') ?? const {},
                    obj(event, 'definition')!,
                  ),
                )
              : const <String>[]);
      return spread(graph, {
        'versions': [
          ...versions,
          {
            'version': event['version'],
            'graph': event['graph'],
            'definition': event['definition'],
            'by': 'editor',
            'reason': event['reason'],
            'trigger': event['trigger'],
            'ops': event['ops'],
            'diff': diff,
          },
        ],
        // The edit that waited is not waiting any more.
        'edits': pending,
      });
    }
    if (status == 'refused' || status == 'pending-approval') {
      return spread(graph, {
        'edits': [
          ...pending,
          {
            'version': event['version'],
            'status': status,
            'reason': event['reason'],
            'trigger': event['trigger'],
            if (isTruthy(event['diff'])) 'diff': event['diff'],
            if (isTruthy(event['issues'])) 'issues': event['issues'],
            if (isTruthy(event['widens'])) 'widens': event['widens'],
            if (isTruthy(event['tainted'])) 'tainted': true,
          },
        ],
      });
    }
    return graph;
  }
  // The run is over, and its graph's run with it: a graph still "running" when its run ended is
  // settled - failed at the visit that failed, stopped, or done. A view never shows a graph at
  // work after its run.
  if (run['status'] == 'running' &&
      (type == 'final' || type == 'stopped' || (type == 'error' && event['phase'] == 'run'))) {
    final failedVisit = objs(
      run,
      'visits',
    ).reversed.where((v) => v['status'] == 'failed').firstOrNull;
    final next = type == 'stopped'
        ? pipelineStateReducer(
            run,
            PipelineEventAction({
              'type': 'pipeline.finished',
              'stoppedBy': 'aborted',
              'runs': run['runs'],
            }),
          )
        : failedVisit != null
        ? pipelineStateReducer(
            run,
            PipelineRunError(
              '${failedVisit['error'] ?? (type == 'error' ? event['error'] : '')}',
              failedVisit['nodeId'] as String?,
            ),
          )
        : type == 'error'
        ? pipelineStateReducer(run, PipelineRunError('${event['error']}'))
        : pipelineStateReducer(
            run,
            PipelineEventAction({'type': 'pipeline.finished', 'runs': run['runs']}),
          );
    return spread(graph, {'run': next});
  }
  Json? inner;
  if (type is String && type.startsWith('pipeline.')) {
    inner = event;
  } else if (type == 'subagent.event' && event['nodeId'] != null) {
    inner = spread(obj(event, 'event') ?? const {}, {
      'nodeId': event['nodeId'],
      'visit': val(event, 'visit'),
    });
  }
  if (inner == null) return graph;
  final next = pipelineStateReducer(run, PipelineEventAction(inner, at));
  return identical(next, run) ? graph : spread(graph, {'run': next});
}

Json _applyEvent(Json state, Json event, _Ctx ctx) {
  final graph = _applyGraphEvent(obj(state, 'graph'), event, ctx.at);
  if (!identical(graph, obj(state, 'graph')) && graph != null) {
    state = spread(state, {'graph': graph});
  }
  final type = event['type'];
  if (type == 'orchestrator.graph' || type == 'orchestrator.edit') return state;
  final steps = _l(state, 'steps');
  switch (type) {
    case 'run.start':
      // The turn shown at submit IS this run's turn: its two messages keep their ids and their
      // place (the web reducer's rule: the person's message is never drawn again at the start).
      final own = ctx.remote ? null : obj(state, 'submitted');
      final shownIds = {for (final m in _l(state, 'messages')) m['id']};
      final kept =
          own != null && shownIds.contains(own['userId']) && shownIds.contains(own['assistantId'])
          ? own
          : null;
      final base = _resetRun(ctx.remote || kept != null ? state : _withoutSubmitted(state));
      final seq = _seq(base);
      final userId = kept != null ? kept['userId'] : 'msg-$seq';
      final assistantId = kept != null ? kept['assistantId'] : 'msg-${seq + 1}';
      final began = ctx.at != null ? {'startedAt': ctx.at} : const <String, Object?>{};
      final runId = event['runId'];
      final of = isTruthy(runId) ? {'runId': runId} : const <String, Object?>{};
      // A copy of this run's turn already in view (read from a saved chat while the run goes on
      // elsewhere, or the interrupted turn a resume takes up again) gives way to this one.
      final transcript = isTruthy(runId)
          ? [
              for (final m in _l(base, 'messages'))
                if (m['runId'] != runId || m['id'] == userId || m['id'] == assistantId) m,
            ]
          : _l(base, 'messages');
      final hasAttachments = ctx.attachments != null && ctx.attachments!.isNotEmpty;
      final Json user = {
        'id': userId,
        'role': 'user',
        'content': event['goal'],
        'pending': false,
        if (ctx.remote) 'remote': true,
        ...began,
        ...of,
        if (hasAttachments) 'attachments': ctx.attachments,
        if (ctx.byVoice) 'byVoice': true,
        'lang': ?ctx.lang,
      };
      final Json assistant = {
        'id': assistantId,
        'role': 'assistant',
        'content': '',
        'pending': true,
        if (ctx.remote) 'remote': true,
        ...began,
        ...of,
        'lang': ?ctx.lang,
      };
      return spread(base, {
        if (ctx.remote && isTruthy(state['remote'])) 'remote': state['remote'],
        if (ctx.remote && isTruthy(state['submitted'])) 'submitted': state['submitted'],
        'goal': val(event, 'goal'),
        'runStartedAt': ctx.at ?? undef,
        'runMessageId': assistantId,
        'messages': kept != null
            ? [
                for (final m in transcript)
                  if (m['id'] == userId)
                    {
                      ...user,
                      if (!hasAttachments && m['attachments'] != null)
                        'attachments': m['attachments'],
                      if (m['byVoice'] == true) 'byVoice': true,
                      // Said in the language of when it was sent.
                      if (m['lang'] != null) 'lang': m['lang'],
                    }
                  else if (m['id'] == assistantId)
                    {...assistant, if (m['lang'] != null) 'lang': m['lang']}
                  else
                    m,
              ]
            : [...transcript, user, assistant],
        'seq': kept != null ? seq : seq + 2,
      });

    case 'model.load':
      return spread(state, {
        'modelLoad': {'progress': event['progress'], 'text': event['text']},
      });

    case 'plan.thought-delta':
      return spread(state, {'planThought': '${state['planThought'] ?? ''}${event['delta'] ?? ''}'});

    case 'plan.created':
      final plan = obj(event, 'plan') ?? const {};
      final firstSteps = objs(plan, 'steps');
      final thought = '${state['planThought'] ?? ''}';
      return spread(state, {
        'plan': val(event, 'plan'),
        'planThought': thought.isNotEmpty
            ? thought
            : (firstSteps.isNotEmpty && firstSteps.first['direct'] == true
                  ? ''
                  : val(plan, 'thought')),
      });

    case 'plan.revised':
      return spread(state, {
        'plan': val(event, 'plan'),
        'replan': {
          'mode': 'revise',
          'reason': val(event, 'reason'),
          if (truthy(obj(state, 'replan'), 'byUser')) 'byUser': true,
        }..removeWhere((_, v) => identical(v, undef)),
      });

    case 'plan.step-added':
      return state;

    case 'step.start':
      final step = obj(event, 'step') ?? const {};
      final total = val(event, 'total');
      final view = <String, Object?>{
        'id': step['id'],
        'index': val(event, 'index'),
        'total': total,
        'step': step,
        'text': '',
        'reasoning': '',
        'toolCalls': <Object?>[],
        'status': 'running',
        'blocked': false,
        if (event.containsKey('tier')) 'tier': event['tier'],
        if (event.containsKey('model')) 'model': event['model'],
        if (event.containsKey('tierReason')) 'tierReason': event['tierReason'],
      }..removeWhere((_, v) => identical(v, undef));
      final renumbered = [
        for (final s in steps) jsonEquals(val(s, 'total'), total) ? s : spread(s, {'total': total}),
      ];
      return spread(state, {
        'steps': [...renumbered, view],
      });

    case 'step.escalated':
      final stepId = str(obj(event, 'step'), 'id');
      return spread(state, {
        'steps': _patchById(steps, stepId, (s) {
          final attempt = _l(s, 'escalations').length + 1;
          final text = '${s['text'] ?? ''}';
          return spread(s, {
            'tier': event['to'],
            if (isTruthy(event['model'])) 'model': event['model'],
            'text': '',
            'reasoning': '',
            'toolCalls': [
              for (final c in _l(s, 'toolCalls'))
                c.containsKey('attempt') ? c : spread(c, {'attempt': attempt}),
            ],
            'escalations': [
              ..._l(s, 'escalations'),
              {
                'from': event['from'],
                'to': event['to'],
                'reason': event['reason'],
                if (isTruthy(event['model'])) 'model': event['model'],
                if (text.trim().isNotEmpty) 'text': text,
              },
            ],
          });
        }),
      });

    case 'step.reasoning-delta':
      return spread(state, {
        'steps': _patchById(
          steps,
          str(obj(event, 'step'), 'id'),
          (s) => spread(s, {'reasoning': '${s['reasoning'] ?? ''}${event['delta'] ?? ''}'}),
        ),
      });

    case 'step.text-delta':
      final step = obj(event, 'step');
      final stepId = str(step, 'id');
      final asAnswer = step?['direct'] == true && state['finalText'] == '';
      final next = _patchById(
        steps,
        stepId,
        (s) => spread(s, {
          'text': '${s['text'] ?? ''}${event['delta'] ?? ''}'.split(_blockerMark).join(),
          if (asAnswer) 'asAnswer': true,
        }),
      );
      final said = asAnswer ? str(_find(next, stepId), 'text') : null;
      return spread(state, {
        'steps': next,
        if (said != null) 'messages': _streamAssistant(_l(state, 'messages'), said),
      });

    case 'step.tool-call':
      final stepId = str(obj(event, 'step'), 'id');
      final tagged = {
        for (final s in steps)
          for (final c in _l(s, 'toolCalls'))
            if (isTruthy(c['app'])) c['app'],
      };
      Json? early;
      for (final a in _l(state, 'apps')) {
        if (a['stepId'] == stepId && a['tool'] == event['name'] && !tagged.contains(a['id'])) {
          early = a;
          break;
        }
      }
      final call = <String, Object?>{
        'name': event['name'],
        'input': val(event, 'input'),
        'status': 'calling',
        'inputTokens': approxTokens(val(event, 'input')),
        'startedAt': ?ctx.at,
        if (early != null) 'app': early['id'],
      }..removeWhere((_, v) => identical(v, undef));
      return spread(state, {
        'steps': _patchById(
          steps,
          stepId,
          (s) => spread(s, {
            'toolCalls': [..._l(s, 'toolCalls'), call],
          }),
        ),
      });

    case 'step.tool-result':
      final stepId = str(obj(event, 'step'), 'id');
      final output = val(event, 'output');
      return spread(state, {
        'steps': _patchById(steps, stepId, (s) {
          var done = false;
          final calls = _l(s, 'toolCalls');
          final out = List<Json>.of(calls);
          for (var i = out.length - 1; i >= 0; i--) {
            final c = out[i];
            if (!done && c['status'] == 'calling' && c['name'] == event['name']) {
              done = true;
              final started = numOf(c, 'startedAt');
              out[i] = spread(c, {
                'output': output,
                'ok': val(event, 'ok'),
                'status': 'done',
                'outputTokens': approxTokens(output),
                if (_isReplayedOutput(output)) 'replayed': true,
                if (ctx.at != null && started != null)
                  'durationMs': ctx.at! - started < 0 ? 0 : ctx.at! - started,
              });
            }
          }
          return spread(s, {'toolCalls': out});
        }),
      });

    case 'step.complete':
      final stepId = str(obj(event, 'step'), 'id');
      final result = obj(event, 'result') ?? const {};
      return spread(state, {
        'steps': _patchById(steps, stepId, (s) {
          final streamedCalls = _l(s, 'toolCalls');
          final seen = <Object?, int>{};
          final liveEsc = _l(s, 'escalations');
          final resultEsc = objs(result, 'escalations');
          return spread(s, {
            'status': 'done',
            'summary': val(result, 'summary'),
            if (result.containsKey('tier')) 'tier': result['tier'],
            if (result.containsKey('model')) 'model': result['model'],
            if (resultEsc.isNotEmpty)
              'escalations': [
                for (var i = 0; i < resultEsc.length; i++)
                  i < liveEsc.length &&
                          liveEsc[i]['from'] == resultEsc[i]['from'] &&
                          liveEsc[i]['to'] == resultEsc[i]['to']
                      ? spread(liveEsc[i], {'reason': resultEsc[i]['reason']})
                      : {
                          'from': resultEsc[i]['from'],
                          'to': resultEsc[i]['to'],
                          'reason': resultEsc[i]['reason'],
                        },
              ],
            'blocked': val(result, 'blocked'),
            'toolCalls': [
              for (final c in objs(result, 'toolCalls'))
                () {
                  final nth = seen[c['name']] ?? 0;
                  seen[c['name']] = nth + 1;
                  final sameName = [
                    for (final t in streamedCalls)
                      if (t['name'] == c['name']) t,
                  ];
                  final streamed = nth < sameName.length ? sameName[nth] : null;
                  return <String, Object?>{
                    'name': c['name'],
                    'input': val(c, 'input'),
                    'output': val(c, 'output'),
                    'ok': val(c, 'ok'),
                    'status': 'done',
                    'inputTokens': approxTokens(val(c, 'input')),
                    'outputTokens': approxTokens(val(c, 'output')),
                    if (streamed != null && streamed.containsKey('startedAt'))
                      'startedAt': streamed['startedAt'],
                    if (streamed != null && streamed.containsKey('durationMs'))
                      'durationMs': streamed['durationMs'],
                    if (streamed != null && streamed.containsKey('attempt'))
                      'attempt': streamed['attempt'],
                    if (_isReplayedOutput(val(c, 'output'))) 'replayed': true,
                    if (streamed != null && streamed.containsKey('app')) 'app': streamed['app'],
                  }..removeWhere((_, v) => identical(v, undef));
                }(),
            ],
          });
        }),
      });

    case 'replan.decision':
      if (!isTruthy(event['failed'])) {
        return spread(state, {
          'replan': {
            'mode': val(event, 'mode'),
            'reason': val(event, 'reason'),
            if (isTruthy(event['byUser'])) 'byUser': true,
            if (event.containsKey('confidence')) 'confidence': event['confidence'],
          }..removeWhere((_, v) => identical(v, undef)),
        });
      }
      final replan = obj(state, 'replan');
      final error = truthy(replan, 'failed') ? replan!['error'] : null;
      final last = steps.isEmpty ? null : steps.last;
      return spread(state, {
        'replan': {
          'mode': val(event, 'mode'),
          'reason': val(event, 'reason'),
          if (isTruthy(event['byUser'])) 'byUser': true,
          'failed': true,
          if (isTruthy(error)) 'error': error,
        }..removeWhere((_, v) => identical(v, undef)),
        'steps': last != null
            ? _patchById(
                steps,
                last['id'] as String?,
                (s) => spread(s, {'replanFailed': isTruthy(error) ? error : val(event, 'reason')}),
              )
            : steps,
      });

    case 'decision':
      final view = <String, Object?>{
        'point': event['point'],
        'accepted': event['accepted'],
        if (event.containsKey('choice')) 'choice': event['choice'],
        if (event.containsKey('confidence')) 'confidence': event['confidence'],
        'threshold': event['threshold'],
        if (isTruthy(event['reason'])) 'reason': event['reason'],
        'durationMs': event['durationMs'],
        if (isTruthy(event['model'])) 'model': event['model'],
      };
      final last = steps.isEmpty ? null : steps.last;
      return last != null
          ? spread(state, {
              'steps': _patchById(
                steps,
                last['id'] as String?,
                (s) => spread(s, {
                  'decisions': [..._l(s, 'decisions'), view],
                }),
              ),
            })
          : spread(state, {
              'decisions': [..._l(state, 'decisions'), view],
            });

    case 'media.generated':
      return _addMedia(state, _mediaOf(event, true));

    case 'media.transcribed':
      return spread(state, {
        'transcripts': [..._l(state, 'transcripts'), _transcriptOf(event)],
      });

    case 'file.written':
      return _fileWritten(state, event);

    case 'file.deleted':
      return _fileDeleted(state, event['path']);

    case 'mcp.app':
      return ctx.remote ? state : _addApp(state, event);

    case 'message.queued':
      final queued = _l(state, 'queued');
      if (queued.any((q) => q['id'] == event['id'])) return state;
      final entry = <String, Object?>{
        'id': val(event, 'id'),
        'text': val(event, 'text'),
        if (isTruthy(event['origin'])) 'origin': event['origin'],
      }..removeWhere((_, v) => identical(v, undef));
      final mine = ctx.remote && event['origin'] == 'another-tab'
          ? _sentEntryOf(queued, '${event['text']}')
          : -1;
      if (mine < 0) {
        return spread(state, {
          'queued': [...queued, entry],
        });
      }
      return spread(state, {
        'queued': [for (var i = 0; i < queued.length; i++) i == mine ? entry : queued[i]],
      });

    case 'message.delivered':
      final at = event['at'];
      final anchor = at == 'round'
          ? _runningStepId(steps)
          : at == 'step'
          ? (steps.isEmpty ? null : str(steps.last, 'id'))
          : null;
      return spread(state, {
        'queued': [
          for (final q in _l(state, 'queued'))
            if (q['id'] != event['id']) q,
        ],
        'notes': [
          ..._l(state, 'notes'),
          {
            'id': val(event, 'id'),
            'text': val(event, 'text'),
            'at': at,
            if (isTruthy(anchor)) 'stepId': anchor,
            if (isTruthy(event['origin'])) 'origin': event['origin'],
          }..removeWhere((_, v) => identical(v, undef)),
        ],
      });

    case 'final.text-delta':
      final finalText = '${state['finalText'] ?? ''}${event['delta'] ?? ''}';
      return spread(state, {
        if (steps.any((s) => isTruthy(s['asAnswer'])))
          'steps': [for (final s in steps) _notAsAnswer(s)],
        'finalText': finalText,
        'messages': _streamAssistant(_l(state, 'messages'), finalText),
      });

    case 'final':
      final text = '${event['text'] ?? ''}';
      bool repeats(Json s) {
        final t = '${s['text'] ?? ''}'.trim();
        return t.isNotEmpty && text.contains(t);
      }
      return spread(state, {
        if (steps.any((s) => repeats(s) || isTruthy(s['asAnswer'])))
          'steps': [
            for (final s in steps) _notAsAnswer(repeats(s) ? spread(s, {'text': ''}) : s),
          ],
        'finalText': val(event, 'text'),
        'messages': _finalizeAssistant(_l(state, 'messages'), text, _runDuration(state, ctx.at)),
      });

    case 'final.reasoning-delta':
      return spread(state, {
        'finalReasoning': '${state['finalReasoning'] ?? ''}${event['delta'] ?? ''}',
      });

    case 'usage':
      final usage = obj(event, 'usage') ?? emptyUsage();
      if (event['phase'] == 'app') {
        return spread(state, {
          'totalUsage': addUsage(obj(state, 'totalUsage') ?? emptyUsage(), usage),
        });
      }
      return spread(state, {
        'usage': addUsage(obj(state, 'usage') ?? emptyUsage(), usage),
        'totalUsage': addUsage(obj(state, 'totalUsage') ?? emptyUsage(), usage),
      });

    case 'mcp.elicitation-requested':
      return _addElicitation(state, event, {
        if (ctx.remote) 'remote': true,
        'stepId': str(obj(event, 'step'), 'id'),
        if (isTruthy(event['subagent'])) 'subagent': event['subagent'],
      });

    case 'mcp.elicitation-answered':
      return _answerElicitation(state, event, _runningStepId(steps));

    case 'user.question-asked':
      return _addQuestion(state, event, {
        if (ctx.remote) 'remote': true,
        'stepId': str(obj(event, 'step'), 'id'),
        if (isTruthy(event['subagent'])) 'subagent': event['subagent'],
      });

    case 'user.question-answered':
      return _answerQuestion(state, event);

    case 'tool.approval-requested':
      // Once per id: a run that resumes after a park asks the same request again (an agent on a
      // server: the resumed attempt replays the call up to its answer) - one card, not two.
      if (_l(state, 'approvals').any((a) => a['id'] == event['id'])) return state;
      final step = obj(event, 'step');
      return spread(state, {
        'approvals': [
          ..._l(state, 'approvals'),
          {
            'id': val(event, 'id'),
            'name': val(event, 'name'),
            'input': val(event, 'input'),
            'readOnly': val(event, 'readOnly'),
            if (step != null && step.containsKey('id')) 'stepId': step['id'],
            if (isTruthy(event['subagent'])) 'subagent': event['subagent'],
            if (isTruthy(event['app'])) 'app': event['app'],
            if (isTruthy(event['skill'])) 'skill': event['skill'],
            if (isTruthy(event['rule'])) 'rule': event['rule'],
            if (list(event, 'mcpSkills').isNotEmpty) 'mcpSkills': event['mcpSkills'],
            ..._summaryOf(event['summary']),
            ..._changeOf(event['change']),
            ..._siteOf(event['site']),
            ..._siteWriteOf(event['siteWrite']),
            ..._beyondGrantOf(event),
            if (ctx.remote) 'remote': true,
            'status': 'pending',
          }..removeWhere((_, v) => identical(v, undef)),
        ],
      });

    case 'tool.approval-resolved':
      final approvals = _l(state, 'approvals');
      final known = approvals.any((a) => a['id'] == event['id']);
      Json decided(Json a) => _withoutSkillBody(
        spread(a, {
          'status': event['approved'] == true ? 'approved' : 'denied',
          'reason': val(event, 'reason'),
          'automatic': val(event, 'automatic'),
        }),
      );
      final running = _runningStepId(steps);
      return spread(state, {
        'approvals': known
            ? _patchById(approvals, '${event['id']}', decided)
            : [
                ...approvals,
                decided(
                  {
                    'id': val(event, 'id'),
                    'name': val(event, 'name'),
                    'readOnly': false,
                    'stepId': ?running,
                    'status': 'pending',
                  }..removeWhere((_, v) => identical(v, undef)),
                ),
              ],
      });

    case 'subagent.start':
    case 'subagent.event':
    case 'subagent.complete':
    case 'subagent.error':
      return _applySubagent(state, event, const [], ctx);

    case 'skill.activated':
      final skills = list(state, 'skills');
      return skills.contains(event['name'])
          ? state
          : spread(state, {
              'skills': [...skills, event['name']],
            });

    case 'skill.learned':
      final learned = _l(state, 'learned');
      Json? before;
      for (final l in learned) {
        if (l['name'] == event['name']) {
          before = l;
          break;
        }
      }
      final lesson = <String, Object?>{
        'name': event['name'],
        'description': event['description'],
        'revision': isTruthy(event['update']) ? (numOf(before, 'revision') ?? 1) + 1 : 1,
        'chars': event['chars'],
        'sources': event['sources'],
      };
      final now = list(state, 'learnedNow');
      return spread(state, {
        'learned': before != null
            ? [for (final l in learned) l['name'] == event['name'] ? lesson : l]
            : [...learned, lesson],
        'learnedNow': now.contains(event['name']) ? now : [...now, event['name']],
      });

    case 'skill.forgotten':
      return spread(state, {
        'learned': [
          for (final l in _l(state, 'learned'))
            if (l['name'] != event['name']) l,
        ],
      });

    case 'egress.request':
      return spread(state, {
        'fetches': [
          ..._l(state, 'fetches'),
          {
            'url': event['url'],
            'allowed': event['allowed'],
            if (event.containsKey('status')) 'status': event['status'],
            if (isTruthy(event['reason'])) 'reason': event['reason'],
          },
        ],
      });

    case 'tools.discovered':
      final names = <Object?>{...list(state, 'discoveredTools'), ...list(event, 'names')};
      return spread(state, {'discoveredTools': names.toList()});

    case 'context.compacted':
      return spread(state, {
        'compactions': [
          ..._l(state, 'compactions'),
          {
            'scope': event['scope'],
            'beforeTokens': event['beforeTokens'],
            'afterTokens': event['afterTokens'],
            if (event['fallback'] == true) 'fallback': true,
          },
        ],
      });

    case 'budget.exceeded':
      return spread(state, {
        'budget': {'kind': event['kind'], 'tokens': event['tokens'], 'cap': event['cap']},
      });

    case 'session.busy':
      final s = _withoutSubmitted(state);
      final goal = ctx.goal;
      return spread(s, {
        'sessionBusy': {'heldBy': event['heldBy'], if (isTruthy(goal)) 'goal': goal},
        if (isTruthy(goal))
          'queued': [
            for (final q in _l(s, 'queued'))
              if (q['id'] != _waitingId) q,
            {'id': _waitingId, 'text': goal, 'session': event['heldBy']},
          ],
      });

    case 'session.acquired':
      return _withoutBusy(state);

    case 'stopped':
      if (!ctx.remote && isTruthy(state['sessionBusy'])) return _withoutBusy(state);
      if (!ctx.remote && isTruthy(state['submitted'])) return _withoutSubmitted(state);
      return spread(_withoutBusy(state), {
        'stopped': true,
        'approvals': [
          for (final a in _l(state, 'approvals'))
            a['status'] == 'pending' && !isTruthy(a['app'])
                ? _withoutSkillBody(spread(a, {'status': 'denied', 'reason': 'stopped'}))
                : a,
        ],
        if (state.containsKey('elicitations'))
          'elicitations': [
            for (final e in _l(state, 'elicitations'))
              e['status'] == 'pending'
                  ? spread(e, {'status': 'cancelled', 'automatic': true, 'reason': 'stopped'})
                  : e,
          ],
        if (state.containsKey('questions'))
          'questions': [
            for (final q in _l(state, 'questions'))
              q['status'] == 'pending'
                  ? spread(q, {'status': 'stopped', 'automatic': true, 'reason': 'stopped'})
                  : q,
          ],
        'messages': _finalizeAssistant(_l(state, 'messages'), '${state['finalText'] ?? ''}', {
          ..._runDuration(state, ctx.at),
          'stopped': true,
        }),
      });

    case 'error':
      if (event['phase'] == 'replan') {
        return spread(state, {
          'replan': {'mode': 'continue', 'reason': '', 'failed': true, 'error': event['error']},
        });
      }
      if (event['phase'] == 'run') {
        final finalText = '${state['finalText'] ?? ''}';
        return spread(_withoutBusy(_keepSubmitted(state)), {
          'error': val(event, 'error'),
          'errorCode': val(event, 'code'),
          'messages': _finalizeAssistant(
            _l(state, 'messages'),
            finalText.isNotEmpty ? finalText : 'Error: ${event['error']}',
            {..._runDuration(state, ctx.at), 'error': true},
          ),
        });
      }
      return spread(state, {'error': val(event, 'error')});

    default:
      return state;
  }
}

/// Mirror the current run's activity onto its assistant message (`syncRunMessage`). Compares
/// by identity, as the web UI does: only a part that changed is copied.
Json _syncRunMessage(Json state, {bool said = false}) {
  final id = state['runMessageId'];
  if (!isTruthy(id)) return state;
  final messages = _l(state, 'messages');
  final i = messages.indexWhere((m) => m['id'] == id);
  if (i < 0) return state;
  final m = messages[i];
  // An app's requests are not the run's decisions: they are never kept on its message. A request
  // still waiting is: a chat saved meanwhile says what was asked.
  final asked = [
    for (final a in _l(state, 'approvals'))
      if (!isTruthy(a['app'])) _keptApproval(a),
  ];
  final patch = <String, Object?>{};
  void same(String key, [String? stateKey]) {
    final v = state[stateKey ?? key];
    if (!identical(m[key], v)) patch[key] = v;
  }

  same('steps');
  same('subagents');
  if (list(state, 'notes').isNotEmpty && !identical(m['notes'], state['notes'])) {
    patch['notes'] = state['notes'];
  }
  same('usage');
  if ('${m['reasoning'] ?? ''}' != '${state['finalReasoning'] ?? ''}') {
    patch['reasoning'] = state['finalReasoning'];
  }
  same('skills');
  if (list(state, 'learnedNow').isNotEmpty && !identical(m['learned'], state['learnedNow'])) {
    patch['learned'] = state['learnedNow'];
  }
  if (list(state, 'fetches').isNotEmpty && !identical(m['fetches'], state['fetches'])) {
    patch['fetches'] = state['fetches'];
  }
  for (final k in const ['media', 'transcripts', 'writtenFiles', 'apps', 'graph', 'decisions']) {
    if (state[k] != null && !identical(m[k], state[k])) patch[k] = state[k];
  }
  bool differs(List<Json> had, List<Json> now) {
    if (had.length != now.length) return true;
    for (var k = 0; k < now.length; k++) {
      if (!identical(had[k], now[k])) return true;
    }
    return false;
  }

  if (differs(objs(m, 'approvals'), asked)) patch['approvals'] = asked;
  // What was said to the run and has not reached it: kept with the turn while the run goes (and
  // when said as it ends), so that a chat saved meanwhile holds it.
  if (m['pending'] == true || said) {
    final waiting = [
      for (final q in _l(state, 'queued'))
        if (!isTruthy(q['sentTo']) && !isTruthy(q['session'])) q,
    ];
    if (differs(objs(m, 'queued'), waiting)) patch['queued'] = waiting;
  }
  if (patch.isEmpty) return state;
  final merged = spread(m, patch);
  final next = List<Json>.of(messages);
  next[i] = merged['queued'] != null && list(merged, 'queued').isEmpty
      ? without(merged, const ['queued'])
      : merged;
  return spread(state, {'messages': next});
}

/// The consent requests this view can answer: pending, and not asked in another tab.
List<Json> pendingApprovalsOf(Json state) => [
  for (final a in objs(state, 'approvals'))
    if (a['status'] == 'pending' && !isTruthy(a['remote'])) a,
];

/// The status to show: `running` while another tab runs this conversation and this view is
/// otherwise ready or idle.
String agentStatusOf(Json state) {
  final status = '${state['status']}';
  return truthy(obj(state, 'remote'), 'running') && (status == 'ready' || status == 'idle')
      ? 'running'
      : status;
}

final _msgId = RegExp(r'^msg-(\d+)$');

/// The reducer (`agentStateReducer`).
Json agentStateReducer(Json state, AgentAction action) {
  switch (action) {
    case ResetAction():
      return spread(createInitialAgentState(), {
        'status': state['status'],
        'seq': state['seq'],
        'learned': state['learned'],
      });
    case NotebookAction(:final lessons):
      return spread(state, {'learned': lessons});
    case SubmittedAction(
      :final goal,
      :final attachments,
      :final runId,
      :final byVoice,
      :final lang,
    ):
      if (isTruthy(state['submitted'])) return state;
      final seq = _seq(state);
      final userId = 'msg-$seq';
      final assistantId = 'msg-${seq + 1}';
      return spread(state, {
        'submitted': {'userId': userId, 'assistantId': assistantId},
        'messages': [
          ..._l(state, 'messages'),
          {
            'id': userId,
            'role': 'user',
            'content': goal,
            'pending': false,
            'runId': ?runId,
            if (attachments != null && attachments.isNotEmpty) 'attachments': attachments,
            if (byVoice) 'byVoice': true,
            'lang': ?lang,
          },
          {
            'id': assistantId,
            'role': 'assistant',
            'content': '',
            'pending': true,
            'runId': ?runId,
            'lang': ?lang,
          },
        ],
        'seq': seq + 2,
      });
    case StatusAction(:final status, :final error):
      return spread(state, {
        'status': status,
        'error': status == 'error' && error != null ? error : undef,
        'errorCode': undef,
      });
    case RemoteAction(:final remote):
      if (remote == null) return without(state, const ['remote']);
      if (remote['ended'] == 'gone' && truthy(obj(state, 'remote'), 'running')) {
        return _syncRunMessage(
          spread(state, {
            'remote': remote,
            'messages': _finalizeAssistant(
              _l(state, 'messages'),
              '${state['finalText'] ?? ''}',
              const {'error': true},
            ),
          }),
        );
      }
      return spread(state, {'remote': remote});
    case EventAction():
      final event = withoutOwnWords(action.event);
      final next = _syncRunMessage(
        _applyEvent(
          state,
          event,
          _Ctx(
            at: action.at,
            attachments: action.attachments,
            byVoice: action.byVoice,
            remote: action.remote,
            goal: isTruthy(action.goal) ? action.goal : null,
            lang: action.lang,
          ),
        ),
        said: event['type'] == 'message.queued',
      );
      final cap = action.maxEvents ?? 200;
      final all = [...list(state, 'events'), event];
      return spread(next, {
        'events': cap > 0 && all.length > cap ? all.sublist(all.length - cap) : all,
      });
    case UndeliveredAction(:final texts, :final keepQueued, :final settle):
      return spread(state, {
        'queued': keepQueued ? state['queued'] : _sentToOtherTab(_l(state, 'queued')),
        'undelivered': texts,
        if (settle) 'messages': _withoutQueued(state),
      });
    case RemoteSendAction(:final id, :final text):
      final queued = _l(state, 'queued');
      if (queued.any((q) => q['id'] == id)) return state;
      return spread(state, {
        'queued': [
          ...queued,
          {'id': id, 'text': text, 'sentTo': 'another-tab'},
        ],
      });
    case RemoteAnswerAction(:final id, :final text, :final answer):
      final queued = [
        for (final q in _l(state, 'queued'))
          if (q['id'] != id) q,
      ];
      return answer == 'refused'
          ? spread(state, {
              'queued': queued,
              'undelivered': [...list(state, 'undelivered'), text],
            })
          : spread(state, {'queued': queued});
    case LoadAction(:final messages, :final totalUsage):
      var maxSeq = _seq(state);
      for (final m in messages) {
        final match = _msgId.firstMatch('${m['id']}');
        final k = match == null ? -1 : int.parse(match.group(1)!);
        if (k + 1 > maxSeq) maxSeq = k + 1;
      }
      final loaded = [for (final m in messages) asLoaded(m)];
      // Said to the last turn's run, which never took it: offered back, as at that run's end.
      final last = loaded.reversed
          .where((m) => m['role'] == 'assistant' && !isTruthy(m['remote']))
          .firstOrNull;
      return spread(createInitialAgentState(), {
        'status': state['status'],
        'messages': loaded,
        'undelivered': [if (last != null) ...objs(last, 'queued').map((q) => '${q['text']}')],
        'totalUsage': totalUsage ?? emptyUsage(),
        'seq': maxSeq,
        'learned': state['learned'],
      });
    case ChatLanguageAction(:final lang):
      final messages = _l(state, 'messages');
      final bare = without(state, const ['language']);
      if (messages.isEmpty) return lang == null ? bare : spread(bare, {'language': lang});
      final last = messages.last;
      final Json changed;
      // The answer still being written is produced in the new one.
      if (last['role'] == 'assistant' && isTruthy(last['pending'])) {
        final rest = without(last, const ['lang', 'nextLang']);
        changed = lang == null ? rest : spread(rest, {'lang': lang});
      } else {
        // What is written stays in its own: the language after it is kept beside.
        final rest = without(last, const ['nextLang']);
        changed = lang != null && lang != last['lang'] ? spread(rest, {'nextLang': lang}) : rest;
      }
      return spread(bare, {
        'messages': [...messages.sublist(0, messages.length - 1), changed],
      });
    case ExchangeAction(:final user, :final assistant, :final at, :final lang):
      var seq = _seq(state);
      final added = [
        for (final (role, content) in [('user', user), ('assistant', assistant)])
          if (content.isNotEmpty)
            {
              'id': 'msg-${seq++}',
              'role': role,
              'content': content,
              'pending': false,
              'startedAt': at,
              'lang': ?lang,
            },
      ];
      if (added.isEmpty) return state;
      return spread(state, {
        'messages': [..._l(state, 'messages'), ...added],
        'seq': seq,
      });
    case SpokenAction(:final id, :final spoken):
      final before = _l(state, 'messages');
      final messages = _mapped(before, (m) {
        if (m['id'] != id || m['role'] != 'assistant' || isTruthy(m['pending'])) return m;
        // Nothing of it was heard: it stays as it is, not an empty message, and the agent is told.
        if (spoken.isEmpty) {
          return isTruthy(m['unheard']) || m['written'] != null ? m : spread(m, {'unheard': true});
        }
        final content = '${m['content'] ?? ''}';
        if (spoken.trim().isEmpty ||
            spoken.length >= content.length ||
            !content.startsWith(spoken)) {
          return m;
        }
        return spread(without(m, const ['unheard']), {
          'content': spoken,
          'written': m['written'] ?? content,
        });
      });
      return identical(messages, before) ? state : spread(state, {'messages': messages});
    case HeardAction(:final id, :final offset):
      final before = _l(state, 'messages');
      final messages = _mapped(before, (m) {
        if (m['id'] != id || m['role'] != 'assistant' || isTruthy(m['pending'])) return m;
        final at = offset?.clamp(0, '${m['content'] ?? ''}'.length);
        if (m['heardUpTo'] == at) return m;
        final rest = without(m, const ['heardUpTo']);
        return at == null ? rest : spread(rest, {'heardUpTo': at});
      });
      return identical(messages, before) ? state : spread(state, {'messages': messages});
  }
}

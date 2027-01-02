// The disclosure and consent before anything goes to a third party (App Store Review Guidelines
// 5.1.2(i), Google Play's prominent disclosure): the first time a provider - or an MCP server -
// would receive a message, the person is told what goes to whom and asked; a "no" sends nothing.
//
// A consent is kept per recipient (a provider by its id, an MCP server by its origin) in the
// demo's database, until the person withdraws it (Settings → App and data → Your data) or deletes
// everything. It is ENFORCED in the send path, not only in the UI: `ConsentedAgentController`
// asks [ConsentGate.ensure] before every run, resume and compaction, and before an MCP App's tool
// call or sampling request, and nothing reaches the
// agent while one is missing - a GUARD, tested in `test/privacy_test.dart`.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart'
    show
        AbortSignal,
        AppSamplingView,
        AppToolCallRequest,
        ClosedQuestion,
        RunOptions,
        RunResult,
        TaskAgent,
        ToolCatalogEntry;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';

import '../app/runs.dart';
import '../storage/records.dart' show Records;
import 'contact.dart';

/// Who receives what the agent sends: a provider of the app, the person's own OpenAI-compatible
/// server, an MCP server.
enum RecipientKind { provider, server, mcp }

/// A third party a run sends to: a provider (its id), or a server the person typed (your own
/// OpenAI-compatible server, an MCP server: its origin).
@immutable
class Recipient {
  const Recipient._(this.kind, this.id, this.name, this.policy);

  /// A provider of the app, by its id (`providers.g.dart`).
  factory Recipient.provider(String id, String name) =>
      Recipient._(RecipientKind.provider, id, name, providerPolicies[id]);

  /// An MCP server, by the origin of its address (null: not an address a message may go to).
  static Recipient? mcp(String name, String url) => _at(RecipientKind.mcp, name, url);

  /// One of your own OpenAI-compatible servers, by the origin of its address ([name]: the one
  /// you gave it).
  static Recipient? server(String url, [String name = '']) => _at(RecipientKind.server, name, url);

  static Recipient? _at(RecipientKind kind, String name, String url) {
    final uri = Uri.tryParse(url.trim());
    if (uri == null || uri.host.isEmpty || !(uri.scheme == 'https' || uri.scheme == 'http')) {
      return null;
    }
    return Recipient._(kind, uri.origin, name.trim().isEmpty ? uri.host : name.trim(), null);
  }

  final RecipientKind kind;

  /// The provider's id, or the MCP server's origin.
  final String id;

  /// The name shown to the person.
  final String name;

  /// The provider's privacy policy (none for an MCP server: the person added it themselves).
  final String? policy;

  /// What the consent is kept under.
  String get key => '${kind.name}:$id';

  /// A server's host (its address, as the dialog names it); '' for a provider.
  String get host => kind == RecipientKind.provider ? '' : Uri.parse(id).host;

  @override
  bool operator ==(Object other) => other is Recipient && other.key == key;

  @override
  int get hashCode => key.hashCode;
}

/// A consent given: its key and the name it was given under (for the list in Settings).
typedef GivenConsent = ({String key, String name});

/// The consents on this device (`AppStorage.settings`, the record `consent`).
class ConsentStore extends ChangeNotifier {
  ConsentStore(this.records);
  final Records records;
  static const _key = 'consent';
  List<GivenConsent> _given = const [];

  /// The consents, in the order they were given.
  List<GivenConsent> get given => _given;

  bool has(Recipient r) => _given.any((g) => g.key == r.key);

  Future<void> load() async {
    final raw = await records.get(_key);
    final list = raw is Map ? raw['given'] : null;
    _given = [
      if (list is List)
        for (final g in list)
          if (g is Map && g['key'] is String && g['name'] is String)
            (key: g['key'] as String, name: g['name'] as String),
    ];
    notifyListeners();
  }

  Future<void> _save() async {
    await records.put(_key, {
      'v': 1,
      'given': [
        for (final g in _given) {'key': g.key, 'name': g.name},
      ],
    });
    notifyListeners();
  }

  Future<void> grant(Recipient r) async {
    if (has(r)) return;
    _given = [..._given, (key: r.key, name: r.name)];
    await _save();
  }

  /// Withdraw one ([key]): the next message to it asks again.
  Future<void> withdraw(String key) async {
    _given = [
      for (final g in _given)
        if (g.key != key) g,
    ];
    await _save();
  }
}

/// Asks the person about ONE recipient: true = Continue, false = Cancel.
typedef AskConsent = Future<bool> Function(Recipient recipient);

/// The check in the send path: every recipient of the next run consented, or nothing is sent.
class ConsentGate {
  ConsentGate({required this.store, required this.recipients, required this.ask});
  final ConsentStore store;

  /// Who the next run would send to (the config as it stands).
  final List<Recipient> Function() recipients;
  final AskConsent ask;
  Future<bool>? _asking;

  /// Every recipient of the next run consented already: nothing to ask.
  bool get allowed => recipients().every(store.has);

  /// True when every recipient consented - asking for the ones that have not, one at a time, and
  /// keeping each yes. A "no" stops there: false, and the caller sends nothing. Two calls at once
  /// share one round of questions.
  Future<bool> ensure() => _asking ??= _ensure().whenComplete(() => _asking = null);

  Future<bool> _ensure() async {
    for (final r in recipients()) {
      if (store.has(r)) continue;
      if (!await ask(r)) return false;
      await store.grant(r);
    }
    return true;
  }
}

/// The chat's agent with the consent in front of everything that sends: a run, a resume and a
/// compaction each wait for [gate]; a refused consent sends nothing (the run answers null, as one
/// the controller could not start).
class ConsentedAgentController extends LocalAgentController {
  ConsentedAgentController(
    super.config, {
    required this.gate,
    this.runs,
    super.autoStart,
    super.createAgentWith,
    super.pageContextOptions,
    super.backgroundRuns,
    super.appLanguage,
  }) : super(
         onEvent: runs?.observe,
         onRunEvent: runs == null ? null : (_, info) => runs.current?.session ??= info.sessionId,
       );

  final ConsentGate gate;

  /// Where each run of this controller is kept apart (the app's state that is one run's).
  final AppRuns? runs;

  final _own = <AppRun>{};

  Future<T> _asRun<T>(Future<T> Function() body) => runs?.track(body, own: _own) ?? body();

  @override
  void dispose() {
    super.dispose();
    // After the caller's frame of work: the app may be putting another agent in this one's place.
    if (runs case final shared? when _own.isNotEmpty) {
      scheduleMicrotask(() => [..._own].forEach(shared.drop));
    }
  }

  @override
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,
    String? mode,
    bool byVoice = false,
  }) async {
    // With nothing to ask, the run begins before this returns: a voice conversation reads from
    // the chat whether it did.
    if (!gate.allowed && !await gate.ensure()) return null;
    if (disposed) return null;
    return _asRun(
      () => super.run(
        goal,
        label: label,
        attachments: attachments,
        files: files,
        context: context,
        mode: mode,
        byVoice: byVoice,
      ),
    );
  }

  /// The words go with the question (a voice conversation asks about what it heard): to nobody
  /// who is not allowed yet. Nothing is asked for here; the run that follows asks.
  @override
  Future<String?> decide(ClosedQuestion question, {AbortSignal? signal, int? timeoutMs}) async =>
      gate.allowed ? super.decide(question, signal: signal, timeoutMs: timeoutMs) : null;

  @override
  Future<ChatRunResult?> resume(String runId) async {
    if (!await gate.ensure() || disposed) return null;
    return _asRun(() => super.resume(runId));
  }

  @override
  Future<CompactResult?> compact() async {
    if (!await gate.ensure() || disposed) return null;
    return super.compact();
  }

  /// A task beside the chat's run sends too (a voice conversation starts them): the same consent
  /// first.
  @override
  Future<void> beforeTask() async {
    if (!await gate.ensure() || disposed) throw StateError(_notAllowed);
  }

  /// The agent of a background task, asked at each start: the consent first ([beforeTask]), and
  /// each of its runs kept apart as a run of the chat is ([runs]).
  Future<TaskAgent> taskAgent() async => _TaskRuns(await taskHost.agentForTask(), _asRun);

  /// An MCP App's tool call goes to its server: the same consent first (refused: the app is told
  /// no, nothing is called).
  @override
  Future<void> approveAppToolCall(
    AppToolCallRequest call, {
    String? frame,
    AbortSignal? signal,
  }) async {
    if (!await gate.ensure() || disposed) throw StateError(_notAllowed);
    return super.approveAppToolCall(call, frame: frame, signal: signal);
  }

  /// An MCP App's sampling request goes to the provider: the same consent first.
  @override
  Future<Map<String, Object?>> sampleForApp({
    required String server,
    required String resourceUri,
    required Object? params,
    required Future<bool> Function(AppSamplingView view) approve,
    AbortSignal? signal,
  }) async {
    if (!await gate.ensure() || disposed) throw StateError(_notAllowed);
    return super.sampleForApp(
      server: server,
      resourceUri: resourceUri,
      params: params,
      approve: approve,
      signal: signal,
    );
  }
}

const _notAllowed = 'The person has not allowed sending to every recipient of this chat';

class _TaskRuns implements TaskAgent {
  _TaskRuns(this._agent, this._asRun);
  final TaskAgent _agent;
  final Future<RunResult> Function(Future<RunResult> Function() body) _asRun;

  @override
  Future<RunResult> run(String goal, [RunOptions opts = const RunOptions()]) =>
      _asRun(() => _agent.run(goal, opts));

  @override
  List<ToolCatalogEntry> listTools() => _agent.listTools();
}

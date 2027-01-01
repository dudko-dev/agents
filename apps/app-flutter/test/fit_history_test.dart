// A chat fitted to a smaller window (`app/fit_history.dart`, the web app's `fit-history.ts`): who
// writes the summary, the view over the transcript, and what is said.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/fit_history.dart';
import 'package:flutter_test/flutter_test.dart';

class _Writes extends LanguageModel {
  _Writes(this.answer);
  final String answer;
  final read = <String>[];

  @override
  String get provider => 'test.chat';
  @override
  String get modelId => 'writes';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) => const Stream.empty();
  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async {
    read.add(options.messages.map((m) => '$m').join());
    return ModelResponse(text: answer, finishReason: 'stop', usage: const Usage());
  }
}

Summariser _by(String label, int window, [LanguageModel? model]) =>
    (label: label, window: window, model: () async => model);

Future<FittingStore> _chat(List<String> messages) async {
  final store = FittingStore(MemoryStore());
  for (var i = 0; i < messages.length; i++) {
    await store.append(
      'c',
      StoredMessage(role: i.isEven ? 'user' : 'assistant', content: messages[i]),
    );
  }
  return store;
}

void main() {
  final long = 'pelican ' * 4000;

  test('who summarises: the chosen, else the one before, else the largest that holds it', () {
    final chosen = _by('chosen', 16000);
    final before = _by('before', 32000);
    final big = _by('big', 1000000);
    final mid = _by('mid', 128000);
    String? pick(int tokens, {Summariser? previous, Summariser? c, List<Summariser>? others}) =>
        pickSummariser(
          tokens,
          8000,
          0.85,
          previous: previous,
          chosen: c,
          others: others ?? [mid, big],
        )?.label;
    expect(pick(20000, previous: before, c: chosen), 'chosen');
    expect(pick(20000, previous: before), 'before');
    // It no longer holds the whole chat: the largest that does.
    expect(pick(50000, previous: before), 'big');
    // None holds it: the largest of all, which reads the newest part.
    expect(pick(5000000, previous: before), 'big');
    // Never one no larger than the window the chat is to fit.
    expect(pick(20000, c: _by('small', 8000), others: [_by('same', 8000)]), isNull);
  });

  test('a long chat is summarised as a view; the transcript keeps every message', () async {
    final store = await _chat([long, 'Noted.', 'And?', 'Yes.']);
    final model = _Writes('They wrote pelican many times.');
    final outcome = await fitHistory(
      store: store,
      sessionId: 'c',
      window: 8000,
      overhead: 2000,
      ratio: 0.85,
      others: [_by('Big', 128000, model)],
    );
    expect(outcome, (kind: FitKind.compacted, window: 8000, by: 'Big', tokens: null));
    final sees = await store.load('c');
    expect(sees.first.role, 'system');
    expect(sees.first.content, contains('pelican many times'));
    expect(sees.map((m) => m.content), isNot(contains(long)));
    expect((await store.full('c')).first.content, long);
    // A later answer goes to the transcript and is read after the summary.
    await store.append('c', const StoredMessage(role: 'user', content: 'More.'));
    expect((await store.load('c')).last.content, 'More.');

    // The view serves: nothing is summarised again.
    await fitHistory(
      store: store,
      sessionId: 'c',
      window: 8000,
      overhead: 2000,
      ratio: 0.85,
      others: [_by('Big', 128000, model)],
    );
    expect(model.read, hasLength(1));
    // A model that holds the whole chat reads all of it again.
    expect(
      await fitHistory(store: store, sessionId: 'c', window: 128000, overhead: 2000, ratio: 0.85),
      isNull,
    );
    expect((await store.load('c')).first.content, long);
  });

  test('what cannot be fitted is said; an unknown window is never fitted to', () async {
    final store = await _chat([long, 'Noted.', 'And?', 'Yes.']);
    FitKind? kind(FitOutcome? o) => o?.kind;
    Future<FitOutcome?> fit(
      int? window, {
      int overhead = 2000,
      List<Summariser> others = const [],
    }) => fitHistory(
      store: store,
      sessionId: 'c',
      window: window,
      overhead: overhead,
      ratio: 0.85,
      others: others,
    );
    expect(await fit(null), isNull);
    expect(kind(await fit(8000)), FitKind.noSummary);
    expect(kind(await fit(8000, others: [_by('Gone', 128000)])), FitKind.noSummary);
    expect(kind(await fit(8000, others: [_by('Mute', 128000, _Writes(''))])), FitKind.noSummary);
    expect(kind(await fit(4096, overhead: 4000)), FitKind.overhead);
    expect((await store.load('c')).first.content, long, reason: 'no view was set');
  });

  test('cleared or rewritten, the view goes with it', () async {
    final store = await _chat([long, 'Noted.', 'And?', 'Yes.']);
    store.setView('c', (
      summary: const StoredMessage(role: 'system', content: 'short'),
      covered: 2,
      window: 8000,
    ));
    expect((await store.load('c')).first.content, 'short');
    await store.replace('c', const [StoredMessage(role: 'user', content: 'new')]);
    expect((await store.load('c')).single.content, 'new');
    store.setView('c', (
      summary: const StoredMessage(role: 'system', content: 'short'),
      covered: 1,
      window: 8000,
    ));
    await store.clear('c');
    expect(await store.load('c'), isEmpty);
  });
}

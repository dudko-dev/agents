// A chat's own language: agent-web-ui's `tests/chat-language.test.ts`, the part the controller, the
// reducer and reading aloud hold. The voice modes' share is in voice_turns_test.dart and
// voice_gemini_live_test.dart.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

/// Answers at once.
class _Model extends LanguageModel {
  @override
  String get provider => 'test';
  @override
  String get modelId => 'at-once';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    yield const TextDeltaPart('Done.');
    yield const FinishPart(finishReason: 'stop', usage: Usage.empty);
  }
}

class _Engine implements DeviceSpeechEngine {
  final said = <(String, String?)>[];
  var cancelled = Completer<void>();

  @override
  Future<List<SpeechVoice>> voices() async => const [];
  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) async {
    said.add((text, lang));
    onStart?.call();
  }

  @override
  void cancel() {}
  @override
  bool pause() => true;
  @override
  void resume() {}
}

List<(String, String?, String?)> _languages(AgentController c) => [
  for (final m in c.value.messages) (m.role, m.lang, m.json['nextLang'] as String?),
];

void main() {
  late String app;
  late LocalAgentController chat;

  setUp(() async {
    app = 'ru-RU';
    chat = LocalAgentController(
      AgentConfig(model: _Model(), planning: false, synthesize: false, sessionId: 'first'),
      appLanguage: () => app,
    );
    addTearDown(chat.dispose);
    final end = DateTime.now().add(const Duration(seconds: 10));
    while (!chat.value.isReady) {
      if (DateTime.now().isAfter(end)) fail('no agent');
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
  });

  test('a chat with none of its own speaks the app’s, and its messages keep it', () async {
    expect(chat.value.chatLanguage, 'app');
    await chat.run('Привет');
    expect(chat.value.chatLanguage, 'ru-RU');
    expect(_languages(chat), [('user', 'ru-RU', null), ('assistant', 'ru-RU', null)]);
    // The app's language changes: this chat stays as it was spoken, a new one takes the app's.
    app = 'de-DE';
    expect(chat.value.chatLanguage, 'ru-RU');
  });

  test('set for this chat: what is written keeps its own, what follows takes it', () async {
    await chat.run('Привет');
    expect(chat.setChatLanguage('en-US'), isTrue);
    expect(chat.value.chatLanguage, 'en-US');
    expect(chat.getChatLanguage(), 'en-US');
    expect(_languages(chat).last, ('assistant', 'ru-RU', 'en-US'));
    await chat.run('Again');
    expect(_languages(chat).skip(2), [('user', 'en-US', null), ('assistant', 'en-US', null)]);
    expect(chat.setChatLanguage('english please'), isFalse);
    expect(chat.value.chatLanguage, 'en-US');
    // Back to the app's.
    expect(chat.setChatLanguage('app'), isTrue);
    expect(chat.value.chatLanguage, 'ru-RU');
  });

  test('this chat alone: another, a new one and the app keep theirs; a reload keeps it', () async {
    await chat.run('Привет');
    chat.setChatLanguage('es-ES');
    final saved = [for (final m in chat.value.messages) Map<String, Object?>.of(m.json)];
    chat.loadChat('second', messages: const []);
    expect(chat.value.chatLanguage, 'app');
    expect(chat.getChatLanguage(sessionId: 'second'), 'app');
    chat.loadChat('first', messages: saved);
    expect(chat.value.chatLanguage, 'es-ES');
    expect(app, 'ru-RU');
  });

  test('set before anything was said, it is the first turn’s', () async {
    chat.setChatLanguage('fr-FR');
    expect(chat.value.chatLanguage, 'fr-FR');
    await chat.run('Salut');
    expect(_languages(chat), [('user', 'fr-FR', null), ('assistant', 'fr-FR', null)]);
  });

  test('a chat saved before: no language, and nothing is added to it', () {
    chat.loadChat(
      'old',
      messages: [
        {'id': 'msg-1', 'role': 'user', 'content': 'Hi', 'pending': false},
        {'id': 'msg-2', 'role': 'assistant', 'content': 'Hello.', 'pending': false},
      ],
    );
    expect(chat.value.chatLanguage, 'app');
    expect(chat.value.messages.map((m) => m.lang), [null, null]);
  });

  testWidgets('Listen reads each answer in the language it was written in', (tester) async {
    final engine = _Engine();
    var state = createInitialAgentState();
    for (final (goal, text, lang) in [
      ('One', 'Bonjour à tous.', 'fr-FR'),
      ('Two', 'Good morning.', 'en-US'),
    ]) {
      for (final event in [
        {'type': 'run.start', 'goal': goal},
        {'type': 'final', 'text': text},
      ]) {
        state = agentStateReducer(state, EventAction(event, lang: lang));
      }
    }
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageList(
            state: AgentUiState(state),
            readAloud: ReadAloudOptions(speak: createDeviceSpeaker(engine), lang: 'de-DE'),
          ),
        ),
      ),
    );
    await tester.pump();
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.text('Listen').at(i));
      await tester.pump();
      await tester.pump();
    }
    expect(engine.said, [('Bonjour à tous.', 'fr-FR'), ('Good morning.', 'en-US')]);
  });
}

// `contentBuilder`: a host draws an answer's text inside its bubble (the React package's
// `renderContent`) - a run's error in its own words, the rest of the transcript as it was.
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Json _fold(List<Json> events) {
  var s = createInitialAgentState();
  for (final e in events) {
    s = agentStateReducer(s, EventAction(e, at: 1000));
  }
  return s;
}

void main() {
  testWidgets('a run error drawn in the host\'s words; a plain answer kept as Markdown', (
    tester,
  ) async {
    final state = AgentUiState(
      _fold([
        {'type': 'run.start', 'goal': 'One'},
        {'type': 'final', 'text': 'All **done**.'},
        {'type': 'run.start', 'goal': 'Two'},
        {'type': 'error', 'phase': 'run', 'error': 'raw provider text'},
      ]),
    );
    final seen = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageList(
            state: state,
            contentBuilder: (context, m, fallback) {
              seen.add(m.content);
              return m.error ? const Text('Said in the host\'s words.') : fallback;
            },
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('Said in the host\'s words.'), findsOneWidget);
    expect(find.textContaining('raw provider text'), findsNothing);
    expect(find.byType(AgentMarkdown), findsOneWidget);
    expect(seen, ['All **done**.', 'Error: raw provider text']);
  });

  testWidgets('a blocked step is said in the host\'s words, or as it is', (tester) async {
    const step = StepView({
      'id': 's1',
      'step': {'description': 'Look'},
      'blocked': true,
      'summary': 'raw words of the call',
      'toolCalls': <Object?>[],
    });
    Future<void> show(String Function(String)? blockedText) => tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StepList(steps: const [step], blockedText: blockedText),
        ),
      ),
    );
    await show((summary) => 'In the host\'s words: ${summary.length}');
    expect(find.text('In the host\'s words: 21'), findsOneWidget);
    expect(find.text('raw words of the call'), findsNothing);
    await show(null);
    expect(find.text('raw words of the call'), findsOneWidget);
  });

  testWidgets('no messages: the empty state stays above a prompt waiting below it', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageList(
            state: AgentUiState(createInitialAgentState()),
            emptyState: const Text('Things to try'),
            trailing: const [Text('A card that waits')],
          ),
        ),
      ),
    );
    expect(find.text('Things to try'), findsOneWidget);
    expect(find.text('A card that waits'), findsOneWidget);
    // Messages take its place.
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageList(
            state: AgentUiState(
              _fold([
                {'type': 'run.start', 'goal': 'One'},
              ]),
            ),
            emptyState: const Text('Things to try'),
            trailing: const [Text('A card that waits')],
          ),
        ),
      ),
    );
    expect(find.text('Things to try'), findsNothing);
    expect(find.text('A card that waits'), findsOneWidget);
  });
}

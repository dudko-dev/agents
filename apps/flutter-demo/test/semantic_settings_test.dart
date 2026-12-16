// Settings → Memory's "Search by meaning" in the demo (`search/semantic_ui.dart`, the demo's
// `_semantic*`): off until turned on, the provider's own embedding model suggested, the person
// allows that provider to receive their text BEFORE it is turned on (a no changes nothing), off
// with its switch, and turned OFF by itself - with the reason said - when the provider or model
// it was turned on with is gone (never another one in its place).

import 'dart:convert';

import 'package:dudko_agent_demo/app/controls.dart';
import 'package:dudko_agent_demo/demo_app.dart';
import 'package:dudko_agent_demo/settings/controls.dart' show SelectBox;
import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'dart:ui' show Tristate;
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart' show harness, pumpApp, tap, settle, openSettings;

/// Google's embeddings: as many vectors of 768 numbers as texts asked.
class FakeEmbeddings {
  final requests = <http.Request>[];
  late final http.Client client = MockClient((request) async {
    requests.add(request);
    if (!request.url.path.endsWith(':batchEmbedContents')) {
      return http.Response('not here', 404);
    }
    final asked = (jsonDecode(request.body) as Map)['requests'] as List;
    return http.Response(
      jsonEncode({
        'embeddings': [
          for (var i = 0; i < asked.length; i++) {'values': List.filled(768, 0.5)},
        ],
      }),
      200,
    );
  });
}

bool switchOn(WidgetTester tester) =>
    tester.widget<SwitchRow>(find.byKey(const ValueKey('semantic-switch'))).value;

void main() {
  testWidgets('off until turned on; the provider asked first; a no changes nothing; off again', (
    tester,
  ) async {
    final h = await harness(tester);
    final embeddings = FakeEmbeddings();
    final app = await pumpApp(tester, h, modelClient: embeddings.client);
    expect(app.settings.semanticSearch, isFalse);
    await openSettings(tester, 'memory');
    expect(find.byKey(const ValueKey('semantic-search')), findsOneWidget);
    expect(switchOn(tester), isFalse);
    // To a screen reader the switch is a switch of its own, not the whole section.
    final handle = tester.ensureSemantics();
    await tester.pump();
    final nodes = find.semantics
        .byPredicate(
          (n) =>
              n.label.startsWith('Search by meaning') &&
              n.flagsCollection.isToggled != Tristate.none,
        )
        .evaluate()
        .toList();
    expect(nodes, hasLength(1));
    expect(nodes.single.rect.height, lessThan(100));
    handle.dispose();
    // Google's own model suggested.
    expect(
      tester.widget<SelectBox<String>>(find.byKey(const ValueKey('semantic-provider'))).value,
      'google',
    );
    // While off the model is the provider's default, "Automatic: <its name>".
    expect(
      tester.widget<SelectBox<String>>(find.byKey(const ValueKey('semantic-model'))).value,
      '',
    );
    expect(find.textContaining('Automatic: '), findsOneWidget);
    // Who would receive the text is said before it is on (the cost too, once the index holds
    // text: this one holds none yet).
    expect(find.byKey(const ValueKey('semantic-sends')), findsOneWidget);
    expect(find.byKey(const ValueKey('semantic-estimate')), findsNothing);
    // Asked first: Cancel turns nothing on.
    await tap(tester, find.byKey(const ValueKey('semantic-switch')));
    expect(find.byKey(const ValueKey('consent-dialog')), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('consent-cancel')));
    expect(app.settings.semanticSearch, isFalse);
    expect(embeddings.requests, isEmpty);
    // Continue: on, with the provider and the model saved.
    await tap(tester, find.byKey(const ValueKey('semantic-switch')));
    await tap(tester, find.byKey(const ValueKey('consent-continue')));
    expect(app.settings.semanticSearch, isTrue);
    expect(app.settings.semanticProvider, 'google');
    expect(app.settings.semanticModel, 'gemini-embedding-001');
    expect(switchOn(tester), isTrue);
    expect(
      tester.widget<SelectBox<String>>(find.byKey(const ValueKey('semantic-model'))).value,
      'gemini-embedding-001',
    );
    expect(find.byKey(const ValueKey('semantic-sends')), findsOneWidget);
    expect(find.byKey(const ValueKey('semantic-progress')), findsOneWidget);
    // Every request went to Google with the key in its header, never in the address.
    for (final r in embeddings.requests) {
      expect(r.url.host, 'generativelanguage.googleapis.com');
      expect(r.url.query, isEmpty);
    }
    // Off.
    await tap(tester, find.byKey(const ValueKey('semantic-switch')));
    expect(app.settings.semanticSearch, isFalse);
    expect(app.settings.semanticOff, '');
    expect(find.byKey(const ValueKey('semantic-progress')), findsNothing);
  });

  testWidgets('Search my files off: search by meaning goes with it', (tester) async {
    final h = await harness(tester);
    final app = await pumpApp(tester, h, modelClient: FakeEmbeddings().client);
    await openSettings(tester, 'memory');
    await tap(tester, find.byKey(const ValueKey('semantic-switch')));
    await tap(tester, find.byKey(const ValueKey('consent-continue')));
    expect(app.settings.semanticSearch, isTrue);
    await tap(tester, find.byKey(const ValueKey('check-localSearch')));
    expect(app.settings.localSearch, isFalse);
    expect(app.settings.semanticSearch, isFalse);
    expect(find.byKey(const ValueKey('semantic-search')), findsNothing);
    // Back on: search by meaning does not come back by itself.
    await tap(tester, find.byKey(const ValueKey('check-localSearch')));
    expect(app.settings.localSearch, isTrue);
    expect(app.settings.semanticSearch, isFalse);
  });

  testWidgets('turned off by itself when its provider is gone, never another in its place', (
    tester,
  ) async {
    final h = await harness(tester);
    await tester.runAsync(
      () => StoreRef<String, Object?>.main()
          .record('settings')
          .put(
            h.db,
            DemoSettings({
              'semanticSearch': true,
              'semanticProvider': 'openai',
              'semanticModel': 'text-embedding-3-small',
            }).toStored(),
          ),
    );
    final embeddings = FakeEmbeddings();
    final app = await pumpApp(tester, h, modelClient: embeddings.client);
    await settle(tester);
    expect(app.settings.semanticSearch, isFalse);
    expect(app.settings.semanticOff, 'provider|openai|text-embedding-3-small');
    // Not Google instead: nothing sent anywhere.
    expect(embeddings.requests, isEmpty);
    await openSettings(tester, 'memory');
    expect(find.byKey(const ValueKey('semantic-stopped')), findsOneWidget);
    expect(switchOn(tester), isFalse);
  });

  testWidgets('turned off by itself when its model is gone from the listing', (tester) async {
    final h = await harness(tester);
    await tester.runAsync(
      () => StoreRef<String, Object?>.main()
          .record('settings')
          .put(
            h.db,
            DemoSettings({
              'semanticSearch': true,
              'semanticProvider': 'google',
              'semanticModel': 'gemini-embedding-0',
            }).toStored(),
          ),
    );
    final embeddings = FakeEmbeddings();
    final app = await pumpApp(tester, h, modelClient: embeddings.client);
    await settle(tester);
    expect(app.settings.semanticSearch, isFalse);
    expect(app.settings.semanticOff, 'model|google|gemini-embedding-0');
    expect(embeddings.requests, isEmpty);
    await openSettings(tester, 'memory');
    expect(find.byKey(const ValueKey('semantic-stopped')), findsOneWidget);
  });

  testWidgets('no provider that embeds: said so, the switch cannot be turned on', (tester) async {
    final h = await harness(tester, googleKey: false);
    await h.keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: 'sk-ant-${'x' * 40}');
    final app = await pumpApp(tester, h);
    expect(app, isA<DemoAppState>());
    await openSettings(tester, 'memory');
    expect(find.byKey(const ValueKey('semantic-unable')), findsOneWidget);
    expect(switchOn(tester), isFalse);
  });
}

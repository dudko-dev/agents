// Which of a server's listed models the app may use: the web app's rules (`models/in-use.ts`,
// held to the cases of its `tests/model-use.test.ts`) and the app on a server that lists a long
// list - nothing is sent to a model the person did not choose.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/controls.dart';
import 'package:dudko_agent_app/app/listings.dart';
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/servers/in_use.dart';
import 'package:dudko_agent_app/servers/own_server.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart'
    show Harness, chatOf, harness, openConnect, pumpApp, runTo, settle, tap, type;
import 'helpers/scripted_server.dart';

ModelInfo _model(String id, {bool named = false, bool image = false}) =>
    ModelInfo(id: id, label: id, tools: true, named: named, image: image);

List<String> _ids(List<ModelInfo> models) => [for (final m in models) m.id];

/// 3,700 ids shaped like a gateway's: openai 120, anthropic 40, `together/model-7` and the rest.
final _gateway = [
  for (var i = 0; i < 120; i++) _model(i == 0 ? 'openai/gpt-5.6' : 'openai/model-$i'),
  for (var i = 0; i < 40; i++) _model('anthropic/model-$i'),
  for (var i = 0; i < 3540; i++) _model('together/model-$i'),
];

void main() {
  group('the rules', () {
    test('a stored choice is checked, anything else reads as nothing chosen', () {
      final use = ModelUse.parse({
        'use': 'selected',
        'groups': ['openai', '', 'openai', 7],
        'models': ['x/y', '', null, 'x' * 201],
        'except': ['openai/o1'],
      })!;
      expect(use.toJson(), {
        'use': 'selected',
        'groups': ['openai', ''],
        'models': ['x/y'],
        'except': ['openai/o1'],
      });
      expect(
        ModelUse.parse({
          'use': 'all',
          'groups': ['a'],
        })!.toJson(),
        {'use': 'all'},
      );
      // Never more than 5,000 of a kind (`MAX_USE_ENTRIES`).
      expect(
        ModelUse.parse({
          'use': 'selected',
          'models': [for (var i = 0; i <= 5000; i++) 'm$i'],
        })!.models,
        hasLength(5000),
      );
      expect(ModelUse.parse({'use': 'by-magic'}), isNull);
      expect(ModelUse.parse(['selected']), isNull);
      expect(ModelUse.parse(null), isNull);
    });

    test('a server keeps its choice, and a list without one reads as before', () {
      const server = OwnServer(
        id: 'one',
        name: 'One',
        url: 'https://gateway.test/v1',
        models: ModelUse.selected(groups: ['openai']),
      );
      expect(server.toStored()['models'], {
        'use': 'selected',
        'groups': ['openai'],
        'models': <String>[],
        'except': <String>[],
      });
      expect(OwnServer.fromStored(server.toStored())!.toStored(), server.toStored());
      const plain = OwnServer(id: 'one', name: 'One', url: 'https://gateway.test/v1');
      expect(plain.toStored(), isNot(contains('models')));
      // A backup's choice is taken only where none was made here.
      final merged = mergeServers([plain], [server]);
      expect(merged.servers.single.models!.groups, ['openai']);
      const mine = OwnServer(
        id: 'one',
        name: 'One',
        url: 'https://gateway.test/v1',
        models: ModelUse.all(),
      );
      expect(mergeServers([mine], [server]).servers.single.models!.all, isTrue);
    });

    test('a group is the id before the first slash', () {
      expect(groupOfId('workers-ai/@cf/meta/x'), 'workers-ai');
      expect(groupOfId('alibaba/alibaba/qwen'), 'alibaba');
      expect(groupOfId('llama3.3:70b'), '');
      expect(groupOfId('/models/llama.gguf'), '');
    });

    test('the models in use: whole groups less the switched off, and single ones', () {
      const use = ModelUse.selected(
        groups: ['openai', 'anthropic'],
        models: ['together/model-7'],
        except: ['openai/gpt-5.6'],
      );
      expect(usedModels(_gateway, use, const {}), hasLength(120 - 1 + 40 + 1));
    });

    test('up to 200 models all are used; past it, none but the person\'s own picks', () {
      final short = [for (var i = 0; i < 200; i++) _model('a/$i')];
      expect(usedModels(short, null, const {}), same(short));
      expect(needsChoice(short, null), isFalse);
      final long = [...short, _model('a/200')];
      expect(usedModels(long, null, const {}), isEmpty);
      expect(needsChoice(long, null), isTrue);
      expect(needsChoice(long, const ModelUse.all()), isFalse);
      expect(usedModels(long, const ModelUse.all(), const {}), same(long));
      // A pick by hand and a model named in the server's form are in use.
      final named = [...long, _model('b/pictures', named: true, image: true)];
      expect(_ids(usedModels(named, null, {'a/7'})), ['a/7', 'b/pictures']);
      expect(_ids(usedModels(named, const ModelUse.selected(), {'a/7'})), ['b/pictures']);
    });

    test('a change starts from what is switched on now', () {
      final listed = [_model('a/1'), _model('a/2'), _model('b/1')];
      expect(selectionOf(listed, null, const {}).groups, ['a', 'b']);
      expect(selectionOf(listed, const ModelUse.all(), const {}).groups, ['a', 'b']);
      final long = [for (var i = 0; i < 201; i++) _model('a/$i')];
      final picked = selectionOf(long, null, {'a/3'});
      expect(picked.groups, isEmpty);
      expect(picked.models, ['a/3']);

      var use = withGroup(const ModelUse.selected(models: ['a/1', 'b/1']), 'a', true);
      expect(use.groups, ['a']);
      expect(use.models, ['b/1']);
      use = withModel(use, 'a/1', false, listed);
      expect(use.groups, ['a']);
      expect(use.except, ['a/1']);
      // Every listed model of the group off: the group is off.
      use = withModel(use, 'a/2', false, listed);
      expect(use.groups, isEmpty);
      expect(use.except, isEmpty);
      use = withModel(use, 'a/2', true, listed);
      expect(use.models, ['b/1', 'a/2']);
      expect(withModel(use, 'a/2', false, listed).models, ['b/1']);
      // A group switched on takes in the models it lists later.
      final on = withGroup(const ModelUse.selected(), 'a', true);
      expect(_ids(usedModels([...listed, _model('a/3')], on, const {})), ['a/1', 'a/2', 'a/3']);
    });

    test('why a server\'s models have to be chosen', () {
      final long = [for (var i = 0; i < 201; i++) _model('openai/gpt-$i')];
      final server = 'local:one';
      expect(choiceProblem(server, long, const [], null), ChoiceProblem.unchosen);
      final small = [_model('openai/gpt-5'), _model('openai/gpt-4')];
      expect(choiceProblem(server, small, small, null), isNull);
      expect(
        choiceProblem(server, small, const [], const ModelUse.selected()),
        ChoiceProblem.noChat,
      );
      final pictures = [_model('pictures', image: true)];
      expect(choiceProblem(server, pictures, const [], const ModelUse.selected()), isNull);
      expect(choiceProblem('openrouter', long, const [], null), isNull);
    });

    test('the rows of the choice: groups, open ones, a search', () {
      final listed = [
        for (final id in ['a/x-1', 'a/y-2', 'b/x-3', 'c/z']) _model(id),
      ];
      List<String> rows({Set<String> open = const {}, String query = ''}) => [
        for (final row in choiceRows(
          groups: groupModels(listed),
          used: {'a/x-1', 'a/y-2'},
          on: (g) => g == 'a',
          open: open,
          query: query,
        ))
          switch (row) {
            GroupRow() =>
              '${row.group} ${row.used}/${row.total} ${row.on ? 'on' : 'off'}'
                  '${row.switchable ? '' : ' fixed'}',
            ModelRow() => '- ${row.model.id}${row.used ? ' on' : ' off'}',
          },
      ];
      expect(rows(), ['a 2/2 on', 'b 0/1 off', 'c 0/1 off']);
      expect(rows(open: {'b'}), ['a 2/2 on', 'b 0/1 off', '- b/x-3 off', 'c 0/1 off']);
      expect(rows(query: 'X'), ['a 2/2 on fixed', '- a/x-1 on', 'b 0/1 off', '- b/x-3 off']);
      expect(rows(query: 'nothing'), isEmpty);
      expect(rows(query: 'B'), ['b 0/1 off']);
      expect(rows(query: 'b', open: {'b'}), ['b 0/1 off', '- b/x-3 off']);
      expect(rows(query: 'a'), ['a 2/2 on']);
    });

    test('the groups are by name, the ids without one last', () {
      expect(
        [
          for (final g in groupModels([
            for (final id in ['zeta/1', 'plain', 'x-ai/1', 'Beta/1', 'alpha/1']) _model(id),
          ]))
            g.group,
        ],
        ['alpha', 'Beta', 'x-ai', 'zeta', ''],
      );
    });
  });

  group('the listings', () {
    test('a server\'s listing in use is the same list until something changes', () async {
      final db = await databaseFactoryMemory.openDatabase('in-use-listings');
      var picks = <RoleModel>[];
      final listings = ModelListings(
        SembastRecords.named(db, 'model_listings'),
        picked: () => picks,
      );
      const server = OwnServer(id: 'one', name: 'One', url: 'https://gateway.test/v1');
      final provider = server.provider;
      listings.useServers([server]);
      await listings.put(
        Listing(
          provider: provider,
          models: [for (var i = 0; i < 201; i++) _model('a/$i')],
          fetchedAt: 1,
        ),
      );
      expect(listings.listed(provider)!.models, hasLength(201));
      final none = listings.of(provider)!;
      expect(none.models, isEmpty);
      expect(listings.of(provider), same(none));
      // Every way of picking by hand: the settings', a role, the chat's one model.
      picks = [(provider: provider, id: 'a/1'), (provider: 'openai', id: 'a/2')];
      await listings.choose('smart', (provider: provider, id: 'a/3'));
      await listings.setChatModel((provider: provider, id: 'a/4'));
      expect(_ids(listings.of(provider)!.models), ['a/1', 'a/3', 'a/4']);
      // Pinned or recent models are not picks of this kind; a choice made replaces the picks.
      listings.useServers([
        server.copyWith(models: const ModelUse.selected(models: ['a/9'])),
      ]);
      expect(_ids(listings.of(provider)!.models), ['a/9']);
      listings.useServers([server.copyWith(models: const ModelUse.all())]);
      expect(listings.of(provider), same(listings.listed(provider)));
    });

    test('a typed model is on the list once, and always in use', () {
      const server = OwnServer(
        id: 'one',
        name: 'One',
        url: 'https://gateway.test/v1',
        imageModel: 'flux',
        model: 'a/1',
      );
      final read = Listing(
        provider: server.provider,
        models: [for (var i = 0; i < 201; i++) _model('a/$i'), _model('flux', image: true)],
        fetchedAt: 1,
      );
      final there = withTypedModel(server, read);
      expect(_ids(there.models).toSet().length, there.models.length);
      expect(_ids(usedModels(there.models, null, const {})), ['a/1']);
      final absent = withTypedModel(server.copyWith(model: 'b/typed'), read);
      expect(_ids(absent.models).toSet().length, absent.models.length);
      expect(_ids(usedModels(absent.models, null, const {})), ['b/typed']);
    });
  });

  /// The choice screen's count (its head scrolls away with the rows).
  String count(WidgetTester tester) =>
      tester.widget<Text>(find.byKey(const ValueKey('inuse-count'), skipOffstage: false)).data!;

  /// A message sent all the same (the box of a chat that waits takes none), the consent given.
  Future<void> askAnyway(WidgetTester tester) async {
    unawaited(chatOf(tester).controller.run('The capital of France?'));
    await settle(tester);
    final consent = find.byKey(const ValueKey('consent-continue'));
    if (consent.evaluate().isNotEmpty) await tap(tester, consent);
    await settle(tester);
  }

  /// The choice screen scrolled back to its head (the search and All / None are there).
  Future<void> toHead(WidgetTester tester) async {
    await tester.drag(find.byKey(const ValueKey('inuse-list')), const Offset(0, 20000));
    await settle(tester);
  }

  group('the app', () {
    Future<(ScriptedServer, Harness, DemoAppState)> connect(
      WidgetTester tester, {
      required List<String> ids,
      Map<String, int> windows = const {},
      Map<String, (int, String)> refuse = const {},
      String model = '',
    }) async {
      final s = ScriptedServer(ids, windows: windows, refuse: refuse);
      final h = await harness(tester, googleKey: false);
      final app = await pumpApp(tester, h, listingClient: s.client, modelClient: s.client);
      await tap(tester, find.byKey(const ValueKey('provider-add-server')));
      await type(tester, 'server-url', 'https://gateway.test/compat');
      if (model.isNotEmpty) await type(tester, 'server-model', model);
      await tap(tester, find.byKey(const ValueKey('server-connect')));
      return (s, h, app);
    }

    Future<void> backToChat(WidgetTester tester, DemoAppState app) async {
      if (app.screens.isNotEmpty) await tap(tester, find.byKey(const ValueKey('screen-close')));
    }

    Future<void> ask(WidgetTester tester, DemoAppState app) async {
      await backToChat(tester, app);
      await runTo(tester, chatOf(tester).controller, 'The capital of France?');
    }

    testWidgets('a long list: the app asks, and nothing is sent until the person chose', (
      tester,
    ) async {
      // What a gateway lists first may be nothing it can serve.
      final ids = ['aaa/gpt-9', ...gatewayIds()];
      final (s, _, app) = await connect(
        tester,
        ids: ids,
        refuse: {'aaa/gpt-9': (501, 'This provider does not support Chat completion')},
      );
      final provider = app.choice.servers.single.provider;
      // Where Connect lands: the choice to make, no roles.
      expect(app.screens, ['tiers']);
      expect(find.byKey(ValueKey('models-in-use-$provider')), findsOneWidget);
      expect(find.textContaining('lists 241 models'), findsOneWidget);
      expect(find.byKey(const ValueKey('tier-smart')), findsNothing);

      await backToChat(tester, app);
      expect(find.byKey(ValueKey('choose-note-chat-$provider')), findsOneWidget);
      expect(chatOf(tester).controller.value.isReady, isFalse);
      await askAnyway(tester);
      expect(s.calls, isEmpty);

      await tap(tester, find.byKey(ValueKey('choose-chat-$provider')));
      expect(app.screens, ['inuse']);
      expect(count(tester), 'In use: 0 of 241');
      await tap(tester, find.byKey(const ValueKey('use-group-vendor-2')));
      expect(count(tester), 'In use: 40 of 241');
      await ask(tester, app);
      expect(s.calls, isNotEmpty);
      expect([for (final c in s.calls) c.model], everyElement(startsWith('vendor-2/')));
      expect(find.byKey(ValueKey('choose-note-chat-$provider')), findsNothing);
      expect(app.choice.servers.single.models!.groups, ['vendor-2']);
    });

    testWidgets('Settings: a server that waits has no "Use for chat", and says why', (
      tester,
    ) async {
      final (_, _, app) = await connect(tester, ids: gatewayIds());
      final provider = app.choice.servers.single.provider;
      await backToChat(tester, app);
      await tap(tester, find.byKey(const ValueKey('open-settings')));
      await tap(tester, find.byKey(const ValueKey('tab-providers')));
      expect(find.byKey(ValueKey('choose-note-providers-$provider')), findsOneWidget);
      expect(find.byKey(ValueKey('use-$provider')), findsNothing);
      await tap(tester, find.byKey(const ValueKey('tab-models')));
      expect(find.byKey(ValueKey('choose-note-models-$provider')), findsOneWidget);
      // Its "Models" screen: the card, whose button opens the choice.
      await tap(tester, find.byKey(const ValueKey('tab-providers')));
      await tap(tester, find.byKey(ValueKey('server-models-$provider')));
      await tap(tester, find.byKey(ValueKey('choose-models-$provider')));
      expect(app.screens, ['settings', 'models', 'inuse']);
    });

    testWidgets('the choice screen: single models, a search, All and None', (tester) async {
      final (_, h, app) = await connect(tester, ids: gatewayIds());
      final provider = app.choice.servers.single.provider;
      await tap(tester, find.byKey(ValueKey('choose-models-$provider')));
      await tap(tester, find.byKey(const ValueKey('inuse-open-vendor-1')));
      await tap(tester, find.byKey(const ValueKey('use-model-vendor-1/model-1')));
      expect(count(tester), 'In use: 1 of 240');
      await toHead(tester);
      await type(tester, 'inuse-search', 'MODEL 13');
      // model-13, and model-130 … model-139.
      expect(find.byKey(const ValueKey('use-model-vendor-1/model-13')), findsOneWidget);
      expect(find.byKey(const ValueKey('use-group-vendor-1')), findsNothing);
      await toHead(tester);
      await type(tester, 'inuse-search', 'no such model');
      expect(find.textContaining('no such model'), findsWidgets);
      await type(tester, 'inuse-search', '');
      await toHead(tester);
      await tap(tester, find.byKey(const ValueKey('inuse-all')));
      expect(app.choice.servers.single.models!.all, isTrue);
      await tap(tester, find.byKey(const ValueKey('inuse-none')));
      expect(count(tester), 'In use: 0 of 240');
      // Kept: the choice is there on the next start.
      final again = await pumpApp(tester, h);
      expect(again.choice.servers.single.models!.toJson()['use'], 'selected');
    });

    testWidgets('guard: a model\'s row toggles wherever it is clicked, not on its switch alone', (
      tester,
    ) async {
      final (_, _, app) = await connect(tester, ids: gatewayIds());
      final provider = app.choice.servers.single.provider;
      await tap(tester, find.byKey(ValueKey('choose-models-$provider')));
      await tap(tester, find.byKey(const ValueKey('inuse-open-vendor-1')));
      // (The head's note goes with the first model chosen: the row may then be above the fold.)
      final row = find.byKey(const ValueKey('inuse-model-vendor-1/model-1'), skipOffstage: false);
      Finder inRow(Finder matching) =>
          find.descendant(of: row, matching: matching, skipOffstage: false);
      // The middle of the row, then the name itself.
      await tap(tester, row);
      expect(count(tester), 'In use: 1 of 240');
      await tap(tester, inRow(find.byType(Text, skipOffstage: false)));
      expect(count(tester), 'In use: 0 of 240');
      // The switch still toggles once, not once for itself and once more for the row.
      await tap(tester, inRow(find.byType(AppSwitch, skipOffstage: false)));
      expect(count(tester), 'In use: 1 of 240');
    });

    testWidgets('guard: a group\'s switch and its arrow are two controls, to a screen reader too', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      final (_, _, app) = await connect(tester, ids: gatewayIds());
      final provider = app.choice.servers.single.provider;
      await tap(tester, find.byKey(ValueKey('choose-models-$provider')));
      final switched = find.byKey(const ValueKey('use-group-vendor-1'));
      final arrow = find.byKey(const ValueKey('inuse-open-vendor-1'));
      final rows = find.byKey(const ValueKey('use-model-vendor-1/model-1'));

      // Two nodes, each with its own name and its own action.
      expect(tester.getSemantics(switched).id, isNot(tester.getSemantics(arrow).id));
      // The switch's node is the switch, not the whole row: a click on a node's centre, as a
      // screen reader's pointer and a driver make it, would else land on the arrow.
      expect(tester.getSemantics(switched).rect.size, const Size(52, 44));
      expect(tester.getSemantics(arrow).rect.width, lessThanOrEqualTo(tester.getSize(arrow).width));
      expect(
        tester.getSemantics(switched),
        isSemantics(
          label: 'Use every model of vendor-1 (0 of 40)',
          hasToggledState: true,
          isToggled: false,
          hasExpandedState: false,
          hasTapAction: true,
        ),
      );
      expect(
        tester.getSemantics(arrow),
        isSemantics(
          label: 'vendor-1\n0 of 40',
          isButton: true,
          hasExpandedState: true,
          isExpanded: false,
          hasToggledState: false,
          hasTapAction: true,
        ),
      );
      // What a screen reader's activation does (and a click on the web with semantics on).
      tester.semantics.tap(find.semantics.byLabel('Use every model of vendor-1 (0 of 40)'));
      await settle(tester);
      expect(count(tester), 'In use: 40 of 240');
      expect(rows, findsNothing, reason: 'the switch opens nothing');
      tester.semantics.tap(find.semantics.byLabel('vendor-1\n40 of 40'));
      await settle(tester);
      expect(rows, findsOneWidget);
      expect(count(tester), 'In use: 40 of 240', reason: 'the arrow switches nothing');
      // A model's row is one control of its own, too.
      expect(
        find.semantics.byLabel('Use vendor-1/model-1'),
        findsOne,
        reason: 'one node, not the row and its switch',
      );
      tester.semantics.tap(find.semantics.byLabel('Use vendor-1/model-1'));
      await settle(tester);
      expect(count(tester), 'In use: 39 of 240');
      tester.semantics.tap(find.semantics.byLabel('Use vendor-1/model-1'));
      await settle(tester);
      expect(count(tester), 'In use: 40 of 240');
      semantics.dispose();

      // And for a pointer: the switch switches, the name opens and closes.
      await tap(tester, switched);
      expect(count(tester), 'In use: 0 of 240');
      expect(rows, findsOneWidget);
      await tap(tester, arrow);
      expect(rows, findsNothing);
      expect(count(tester), 'In use: 0 of 240');
    });

    testWidgets('switched off after it answered: the model used before is not asked again', (
      tester,
    ) async {
      final (s, _, app) = await connect(tester, ids: gatewayIds(count: 12, groups: 2));
      final provider = app.choice.servers.single.provider;
      await ask(tester, app);
      expect(s.calls, isNotEmpty);
      await tap(tester, find.byKey(const ValueKey('open-settings')));
      await tap(tester, find.byKey(const ValueKey('tab-providers')));
      await tap(tester, find.byKey(ValueKey('server-models-$provider')));
      await tap(tester, find.byKey(ValueKey('choose-models-$provider')));
      await tap(tester, find.byKey(const ValueKey('inuse-none')));
      s.calls.clear();
      await ask(tester, app);
      expect(s.calls, isEmpty);
      expect(find.byKey(ValueKey('choose-note-chat-$provider')), findsOneWidget);
    });

    testWidgets('a model id typed for a long list is in use, and is the chat\'s model', (
      tester,
    ) async {
      final (s, _, app) = await connect(tester, ids: gatewayIds(), model: 'vendor-3/model-9');
      await ask(tester, app);
      expect(s.calls, isNotEmpty);
      expect({for (final c in s.calls) c.model}, {'vendor-3/model-9'});
    });

    for (final typed in ['vendor-1/model-7', 'my/unlisted-model']) {
      testWidgets('a model id typed on a connected server becomes the chat\'s model: $typed', (
        tester,
      ) async {
        final (s, _, app) = await connect(tester, ids: gatewayIds(count: 30));
        final provider = app.choice.servers.single.provider;
        await backToChat(tester, app);
        await openConnect(tester, provider);
        await type(tester, 'server-model', typed);
        await tap(tester, find.byKey(const ValueKey('server-connect')));
        await ask(tester, app);
        expect(s.calls, isNotEmpty);
        expect({for (final c in s.calls) c.model}, {typed});
        expect(app.listings.chatModel, (provider: provider, id: typed));
      });
    }

    testWidgets('the output cap is the planner\'s share of the window, 4,096 when none is known', (
      tester,
    ) async {
      // The web app assumes the same window for a server's model (`LOCAL_DEFAULT_WINDOW`), and
      // the cap is the core's share of it (`stageOutputCap`): no number of the app's own.
      final (unknown, _, app) = await connect(tester, ids: ['some-model']);
      await ask(tester, app);
      final planner = unknown.calls.firstWhere((c) => c.stage == 'planner');
      expect(planner.maxTokens, 256);
      final (listed, _, again) = await connect(
        tester,
        ids: ['some-model'],
        windows: {'some-model': 128000},
      );
      await ask(tester, again);
      expect(listed.calls.firstWhere((c) => c.stage == 'planner').maxTokens, 800);
    });
  });
}

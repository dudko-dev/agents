// A chat with saved chats and workspace files to search, for the search's widget tests.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'fake_controller.dart';
import 'sqlite_backend.dart';

const chatA = '0b7c1f62-3f0e-4c8a-9d4e-1a2b3c4d5e6f';
const chatB = '1c8d2e73-4a1f-4d9b-8e5f-2b3c4d5e6f70';
const chatC = '2d9e3f84-5b2a-4eac-9f60-3c4d5e6f7081';

/// A controller whose session follows `loadChat` (the fake's is fixed).
class SessionController extends FakeController {
  String session = '3eaf4095-6c3b-4fbd-a071-4d5e6f708192';

  @override
  Json snapshotOf(Json s) => {...super.snapshotOf(s), 'sessionId': session};

  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) {
    super.loadChat(sessionId, messages: messages, totalUsage: totalUsage);
    session = sessionId;
    apply(LoadAction(messages ?? const []));
  }
}

Json _user(int i, String text) => {'id': 'msg-$i', 'role': 'user', 'content': text};
Json _answer(int i, String text) => {'id': 'msg-$i', 'role': 'assistant', 'content': text};

/// The messages of the three chats; [long] gives the third sixty turns, one of them about a
/// pangolin near its start.
Map<String, (String, List<Json>)> searchChats({bool long = false}) => {
  chatC: (
    'Holidays',
    [
      _user(0, 'plan a trip'),
      _answer(1, 'Where to?'),
      if (long)
        for (var i = 2; i < 122; i++)
          i.isEven
              ? _user(i, 'Question number $i about the route')
              : _answer(
                  i,
                  i == 11
                      ? 'The pangolin lives here, in the south.\n\nAnd more about it.'
                      : 'Answer $i: take the train, then walk for a while along the river.',
                ),
    ],
  ),
  chatB: (
    'Order 42',
    [
      _user(0, 'Where is it?'),
      _answer(1, 'In the warehouse, stock is low.'),
      _answer(2, 'The warehouse says Friday.'),
    ],
  ),
  chatA: ('Warehouse stock', [_user(0, 'count the boxes'), _answer(1, 'There are 40.')]),
};

class SearchHarness {
  SearchHarness._(this.backend, this.store, this.controller, this.vfs);
  final SqliteBackend backend;
  final PortChatStore store;
  final SessionController controller;
  final VirtualFileSystem? vfs;

  static Future<SearchHarness> pump(
    WidgetTester tester, {
    Size size = const Size(1280, 800),
    bool long = false,
    bool files = false,
    bool showChatSearch = true,
    bool showFileSearch = true,
    String? locale,
    String? preset,
    String? theme,
    String? skin,
    AgentMotion motion = AgentMotion.auto,
    double? historyWidth,
    double? filesWidth,
  }) async {
    final backend = SqliteBackend.open();
    final store = PortChatStore(backend);
    VirtualFileSystem? vfs;
    await tester.runAsync(() async {
      var at = DateTime(2026, 12, 9).millisecondsSinceEpoch;
      for (final MapEntry(key: id, value: (title, messages)) in searchChats(long: long).entries) {
        at += 86400000;
        await store.save(id, messages, now: () => at);
        await store.rename(id, title);
      }
      if (files) {
        vfs = VirtualFileSystem();
        await vfs!.write('/reports/stock.md', '# Stock\n\nThe **warehouse** has 40 boxes.');
        await vfs!.write('/reports/plan.txt', 'The warehouse moves in May.');
        await vfs!.write('/warehouse/list.csv', 'item,count\nbox,40');
        await vfs!.write('/notes/diary.md', 'Nothing about it.');
      }
    });
    addTearDown(() => backend.dispose());
    final controller = SessionController();
    final h = SearchHarness._(backend, store, controller, vfs);
    tester.view.physicalSize = size * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        home: Scaffold(
          body: AgentChat(
            controller: controller,
            history: store,
            files: vfs,
            defaultHistoryOpen: true,
            defaultFilesOpen: files && size.width >= 1000,
            showChatSearch: showChatSearch,
            showFileSearch: showFileSearch,
            locale: locale,
            preset: preset,
            theme: theme,
            skin: skin,
            motion: motion,
            historyWidth: historyWidth,
            filesWidth: filesWidth,
          ),
        ),
      ),
    );
    await h.settle(tester);
    return h;
  }

  /// The store's reads run on the test's clock and on the real one: both are let go.
  Future<void> settle(WidgetTester tester, {int frames = 12}) async {
    for (var i = 0; i < frames; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  /// Type [query] into a panel's field and let the search and the motion end.
  Future<void> search(WidgetTester tester, String field, String query) async {
    await tester.tap(find.byKey(ValueKey(field)));
    await tester.enterText(find.byKey(ValueKey(field)), query);
    await settle(tester, frames: 20);
  }

  Future<void> dispose() async => backend.dispose();
}

/// A panel used on its own, as wide as a side panel.
Future<void> pumpPanel(WidgetTester tester, Widget panel, {double width = 280}) async {
  tester.view.physicalSize = const Size(400, 800) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      debugShowCheckedModeBanner: false,
      home: Scaffold(
        body: SizedBox(width: width, child: panel),
      ),
    ),
  );
}

/// The texts marked (a background behind them) in the result under [key], in order, each once.
List<String> marked(WidgetTester tester, Key key) {
  final out = <String>{};
  for (final text in tester.widgetList<RichText>(
    find.descendant(of: find.byKey(key), matching: find.byType(RichText)),
  )) {
    text.text.visitChildren((span) {
      if (span is TextSpan && span.style?.backgroundColor != null) out.add(span.text!);
      return true;
    });
  }
  return out.toList();
}

/// The key of the control with the keyboard (its nearest keyed ancestor).
Key? focusedKey() {
  Key? key;
  final context = FocusManager.instance.primaryFocus?.context;
  context?.visitAncestorElements((e) {
    if (e.widget is ChatPressable) {
      key = e.widget.key;
      return false;
    }
    return true;
  });
  return key;
}

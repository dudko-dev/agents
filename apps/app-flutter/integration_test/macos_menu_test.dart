// The Mac's menu bar as AppDelegate.swift draws it (flutter-platforms.yml, macOS).
import 'package:dudko_agent_app/app/mac_menu.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('the bar is the menus the app describes, and the editing keys still work', (_) async {
    const channel = MethodChannel(macMenuChannel);
    final menus = macMenusOf(
      tabs: {'providers'},
      newChat: 'New chat',
      stop: 'Stop',
      canStart: true,
      canStop: false,
      updates: true,
    );
    await channel.invokeMethod<void>('set', menus);
    final bar = [
      for (final m in (await channel.invokeListMethod<Map<Object?, Object?>>('read'))!)
        (m['title']! as String, (m['items']! as List).cast<Map<Object?, Object?>>()),
    ];
    expect([for (final (title, _) in bar) title], ['AI Agent', 'Chat', 'Window', 'Help']);
    for (final (i, (_, items)) in bar.indexed) {
      // Nothing the system adds to see either (AutoFill, Dictation, Emoji & Symbols). What it adds
      // hidden stays out: a second Full Screen, for its own key.
      expect(
        [
          for (final item in items)
            if (item['hidden'] != true) item['line'] == true ? '-' : item['title'],
        ],
        [
          for (final item in menus[i]['items']! as List<MacMenuItem>)
            item.isEmpty ? '-' : item['title'],
        ],
      );
    }
    Map<Object?, Object?> named(String title) =>
        bar.expand((m) => m.$2).firstWhere((item) => item['title'] == title);
    expect(named('Stop')['enabled'], false);
    expect(named('New Chat'), containsPair('key', 'n'));
    expect(named('Quit AI Agent'), containsPair('action', 'terminate:'));
    // The editing keys have no item, and work: a web view and the file dialogs need them.
    Future<bool?> takes(String key, int code) =>
        channel.invokeMethod<bool>('press', {'key': key, 'code': code});
    for (final (key, code) in [('z', 6), ('x', 7), ('c', 8), ('v', 9), ('a', 0)]) {
      expect(await takes(key, code), true, reason: key);
    }
    expect(await takes('j', 38), false);
  });
}

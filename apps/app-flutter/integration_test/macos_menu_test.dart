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
      // What the system adds by itself, or the app keeps hidden, is not in the description.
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
    expect([
      for (final item in bar.last.$2)
        if (item['hidden'] == true) item['action'],
    ], containsAll(['undo:', 'redo:', 'cut:', 'copy:', 'paste:', 'selectAll:', 'hide:']));
  });
}

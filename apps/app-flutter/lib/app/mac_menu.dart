// The menu bar of the macOS app: what is in it is said here, in the app's language, and drawn by
// `AppMenu` in macos/Runner/AppDelegate.swift, which sends back the id of what was picked.
//
// The first menu is the system's: always there, named after the app. The editing shortcuts
// (⌘C, ⌘V, ...) and ⌘H have no items: AppDelegate.swift keeps them working.

import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';

import 'i18n.dart';
import 'screens.dart';

/// The channel's name, the same in AppDelegate.swift.
const macMenuChannel = 'dev.dudko.agent/menu';

/// Settings' tabs in the first menu: all of them, in the order of the tabs.
const macMenuTabs = [
  'providers',
  'models',
  'images',
  'search',
  'voice',
  'tools',
  'memory',
  'skills',
  'mcp',
  'app',
];

/// An item, `{id, title, key?, enabled}`; an empty one is a line. The ids `quit`, `minimize` and
/// `fullScreen` are the system's own actions and never come back.
typedef MacMenuItem = Map<String, Object?>;
typedef MacMenus = List<Map<String, Object?>>;

/// The menus. [tabs]: the Settings tabs that open now, the others are grey. [newChat], [stop]:
/// the words of the chat's own buttons.
MacMenus macMenusOf({
  required Set<String> tabs,
  required String newChat,
  required String stop,
  required bool canStart,
  required bool canStop,
  required bool updates,
}) {
  final labels = {for (final t in settingsTabs) t.id: t.label};
  MacMenuItem item(String id, String title, {String? key, bool enabled = true}) => {
    'id': id,
    'title': _title(title),
    'key': ?key,
    'enabled': enabled,
  };
  const line = <String, Object?>{};
  return [
    {
      'title': 'AI Agent',
      'items': [
        item('settings', '${tr('chat.settings')}…', key: ','),
        line,
        for (final id in macMenuTabs) item('tab:$id', labels[id]!, enabled: tabs.contains(id)),
        line,
        item('backup', tr('fl.menu.backup')),
      ],
    },
    {
      'title': _title(tr('fl.menu.chat')),
      'items': [
        item('newChat', newChat, key: 'n', enabled: canStart),
        item('stop', stop, key: '.', enabled: canStop),
      ],
    },
    {
      'title': _title(tr('fl.menu.window')),
      'items': [
        item('minimize', tr('fl.menu.minimize'), key: 'm'),
        item('fullScreen', tr('fl.menu.fullScreen')),
      ],
    },
    {
      'title': _title(tr('fl.menu.help')),
      'items': [
        item('about', tr('fl.menu.about', {'name': 'AI Agent'})),
        if (updates) item('update', tr('fl.update.check')),
        line,
        item('help', tr('fl.menu.help')),
        item('contact', tr('fl.menu.contact')),
        line,
        item('privacy', tr('fl.priv.policy').replaceAll('↗', '').trim()),
        item('terms', tr('legal.terms')),
        line,
        item('quit', tr('fl.menu.quit', {'name': 'AI Agent'}), key: 'q'),
      ],
    },
  ];
}

/// A Mac's menus are in title case in English; every other language keeps its words as they are.
String _title(String words) => appLanguage != 'en'
    ? words
    : [
        for (final (i, w) in words.split(' ').indexed)
          i > 0 && const {'of', 'for', 'and'}.contains(w) || w.isEmpty
              ? w
              : w[0].toUpperCase() + w.substring(1),
      ].join(' ');

class MacMenu {
  MacMenu({required void Function(String id) onPick, MethodChannel? channel})
    : _channel = channel ?? const MethodChannel(macMenuChannel) {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'pick' && call.arguments is String) onPick(call.arguments as String);
    });
  }

  final MethodChannel _channel;
  String? _shown;

  /// Draws [menus], when they are not the ones drawn.
  void show(MacMenus menus) {
    final json = jsonEncode(menus);
    if (json == _shown) return;
    _shown = json;
    unawaited(_channel.invokeMethod<void>('set', menus).catchError((Object _) {}));
  }

  void dispose() => _channel.setMethodCallHandler(null);
}

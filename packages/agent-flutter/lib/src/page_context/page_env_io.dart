// Off the web there is no page: the collectors that describe the device read Flutter's platform
// dispatcher (the window's size, the system's colours, the time, the kind of device); the rest
// (url, title, focus, selection, ...) stay empty - a host app gives its own screen as
// `PageContextOptions.extra`. Nothing here listens to anything.

import 'dart:ui' as ui;

import 'package:flutter/foundation.dart' show TargetPlatform, defaultTargetPlatform;

import 'page_context.dart';

/// The platform of a page context here: the device's.
PageContextPlatform defaultPageContextPlatform() => _DevicePlatform();

class _DevicePlatform extends PageContextPlatform {
  @override
  PageContextEnv read(PageContextCollect collect) {
    final d = ui.PlatformDispatcher.instance;
    final views = d.views;
    final view = views.isEmpty ? null : views.first;
    final size = view == null ? null : view.physicalSize / view.devicePixelRatio;
    final screen = view == null ? null : view.display.size / view.display.devicePixelRatio;
    final touch =
        defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS;
    final now = DateTime.now();
    return PageContextEnv(
      innerWidth: collect.viewport ? size?.width : null,
      innerHeight: collect.viewport ? size?.height : null,
      timeZone: collect.time ? now.timeZoneName : null,
      now: collect.time ? now : null,
      prefersDark: collect.colorScheme ? d.platformBrightness == ui.Brightness.dark : null,
      coarsePointer: collect.device ? touch : null,
      screenWidth: collect.device && screen != null ? screen.shortestSide : null,
    );
  }
}

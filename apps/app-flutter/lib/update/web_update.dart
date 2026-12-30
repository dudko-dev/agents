// A newer deployment of the web build. The page has no service worker and every file of it is
// revalidated, so loading it again is always the newest - but a window left open, or resumed from
// memory, never hears there is one. It looks when it is shown again and every half hour while it
// is; a newer build is taken at once when nothing would be lost, else offered ("update ready -
// Reload") and taken as soon as that has gone.

import 'dart:async';

import 'package:flutter/widgets.dart';

/// What the page gives ([platformWebBuild]; a test its own).
abstract class WebBuild {
  /// The build this page runs; null where the page names none (not the site's build).
  String? get running;

  /// The build the server has now; null where it cannot be told.
  Future<String?> latest();

  /// Loads the page again.
  void reload();

  /// Whether the page may be loaded again for [build] without a press: once in a while, so a
  /// server that answers with two builds never sends it round and round.
  bool takeTurn(String build);
}

/// The build a page of the app names (`apps/site/scripts/flutter-app.mjs` writes it).
String? buildOf(String page) =>
    RegExp(r'<meta name="app-build" content="([0-9a-f]+)">').firstMatch(page)?.group(1);

class WebUpdate extends ChangeNotifier {
  WebUpdate({required this.build, required this.busy, this.settle, this.now = DateTime.now});

  static const lookEvery = Duration(minutes: 30);
  static const lookAtLeast = Duration(minutes: 1);

  /// While a newer build waits for a busy page, the page is asked again this often.
  static const idleLook = Duration(seconds: 1);

  final WebBuild build;

  /// Whether loading the page again now would lose something.
  final bool Function() busy;

  /// What is finished before the page goes (the chat's saves).
  final Future<void> Function()? settle;
  final DateTime Function() now;

  Timer? _periodic;
  Timer? _waiting;
  AppLifecycleListener? _lifecycle;
  DateTime? _looked;
  String? _newer;
  bool _offered = false;
  bool _taking = false;
  bool _disposed = false;

  /// Whether the line "update ready - Reload" is shown.
  bool get offered => _offered;

  void start() {
    if (_periodic != null || build.running == null) return;
    _periodic = Timer.periodic(lookEvery, (_) => unawaited(look()));
    _lifecycle = AppLifecycleListener(onShow: () => unawaited(look()));
  }

  static bool get _hidden => const {
    AppLifecycleState.hidden,
    AppLifecycleState.paused,
    AppLifecycleState.detached,
  }.contains(WidgetsBinding.instance.lifecycleState);

  /// Asks the server which build it has: not while the page is hidden, and not sooner than
  /// [lookAtLeast] after the last answer.
  Future<void> look() async {
    if (_hidden) return;
    final at = now();
    // Either way from the last one: a clock set back does not stop the looking.
    if (_looked case final last? when at.difference(last).abs() < lookAtLeast) return;
    _looked = at;
    final latest = await build.latest();
    if (_disposed) return;
    if (latest == null) {
      // No answer does not count against the next look.
      _looked = null;
      return;
    }
    if (latest == build.running) {
      // The deployment was taken back.
      _newer = null;
      _stopWaiting();
      _offer(false);
      return;
    }
    _newer = latest;
    _waiting ??= Timer.periodic(idleLook, (_) => unawaited(_take()));
    await _take();
  }

  Future<void> _take() async {
    if (_taking || _newer == null) return;
    _taking = true;
    try {
      if (!busy()) {
        await _settle();
        // Asked again: something may have been typed meanwhile.
        if (_disposed || _newer == null) return;
        if (!busy() && build.takeTurn(_newer!)) {
          _stopWaiting();
          build.reload();
          return;
        }
      }
      _offer(true);
    } finally {
      _taking = false;
    }
  }

  /// The page is being loaded again on the person's press: nothing more is asked about.
  bool get leaving => _leaving;
  bool _leaving = false;

  /// The person's press.
  Future<void> reload() async {
    await _settle();
    _leaving = true;
    build.reload();
  }

  Future<void> _settle() async {
    try {
      await settle?.call();
    } catch (error) {
      // Nothing to wait for: the page goes all the same.
      debugPrint('before loading the newer build: $error');
    }
  }

  void _offer(bool offered) {
    if (_disposed || _offered == offered) return;
    _offered = offered;
    notifyListeners();
  }

  void _stopWaiting() {
    _waiting?.cancel();
    _waiting = null;
  }

  @override
  void dispose() {
    _disposed = true;
    _periodic?.cancel();
    _stopWaiting();
    _lifecycle?.dispose();
    super.dispose();
  }
}

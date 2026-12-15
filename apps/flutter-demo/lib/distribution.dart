// Which build this is: the store builds (Google Play, the App Store, the Mac App Store) or every
// other one (the web at /demo-flutter/, the GitHub Releases builds, a developer's).
//
// The store builds are compiled with `--dart-define=STORE=true` (`.github/workflows/
// flutter-release.yml`); that define is read HERE and nowhere else. Under it:
// - the mode that connects to an agent on a server (agent-protocol: the person's own gateway) is
//   gone - no start card, no entry in the model menu, the `backend` start-up option ignored, and
//   the controller never built;
// - MCP Apps (a server's HTML and JavaScript drawn in a WebView) are gone on iOS and macOS (App
//   Store Review Guidelines 2.5.2, 4.7) and off until switched on elsewhere (Android);
// - `run_js` starts off (once the app has it: its setting is named `runJs`).
// Without the define nothing changes.

import 'package:flutter/foundation.dart';

/// `--dart-define=STORE=true`: a build for an app store.
const bool storeBuild = bool.fromEnvironment('STORE');

/// The settings a store build starts with OFF (the person can still turn on the ones it shows).
/// A name the settings do not have yet is skipped: `runJs` arrives with the app's `run_js`.
const storeOffByDefault = {'mcpApps', 'runJs'};

/// What this build offers. [current] is the build's own; a test makes the other one.
@immutable
class Distribution {
  const Distribution({required bool store, required this.platform}) : _store = store;

  /// This build, on this platform ([platform] null: the web).
  static Distribution get current =>
      Distribution(store: storeBuild, platform: kIsWeb ? null : defaultTargetPlatform);

  final bool _store;

  /// The platform (null: the web).
  final TargetPlatform? platform;

  /// A store build. A binary compiled with `STORE=true` is one whatever it is handed.
  bool get store => storeBuild || _store;

  bool get _apple => platform == TargetPlatform.iOS || platform == TargetPlatform.macOS;

  /// An agent on a server (agent-protocol) can be connected.
  bool get serverMode => !store;

  /// MCP Apps can be drawn at all (and their switch is shown).
  bool get mcpApps => !(store && _apple);

  /// The defaults of the settings in this build: [base] with [storeOffByDefault] off in a store
  /// build (only the names [base] has).
  Map<String, Object?> defaultsOver(Map<String, Object?> base) => !store
      ? base
      : {
          ...base,
          for (final k in storeOffByDefault)
            if (base.containsKey(k)) k: false,
        };
}

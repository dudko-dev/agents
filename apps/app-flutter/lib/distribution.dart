// Which build this is: the store builds (Google Play, the App Store, the Mac App Store) or every
// other one (the web at /demo-flutter/, the GitHub Releases builds, a developer's).
//
// The store builds are compiled with `--dart-define=STORE=true` (`.github/workflows/
// flutter-release.yml`); that define is read HERE and nowhere else. Under it:
// - the mode that connects to an agent on a server (agent-protocol: the person's own gateway) is
//   gone - no start card, no entry in the model menu, the `backend` start-up option ignored, and
//   the controller never built;
// - MCP Apps (a server's HTML and JavaScript drawn in a WebView) start off: the setting is off
//   and each server's apps switch is off until the person turns it on - the same on Android, iOS
//   and macOS;
// - `run_js` starts off (once the app has it: its setting is named `runJs`).
// Without the define nothing changes.
//
// The name in the bar is "AI Agent" in every app on a device (iOS, Android, macOS, Windows,
// Linux) and "Agent Flutter" on the web (the site's /app-flutter, beside its other builds). The
// one exception is `--dart-define=BRAND_NATIVE=true` TOGETHER with STORE=true: a web build made
// only to take the stores' screenshots (README, "Store builds"), named as the apps are. The
// site is never built with it, and without STORE=true it is ignored.

import 'package:flutter/foundation.dart';

/// `--dart-define=STORE=true`: a build for an app store.
const bool storeBuild = bool.fromEnvironment('STORE');

/// `--dart-define=BRAND_NATIVE=true`: with [storeBuild], a web build named as the apps on a
/// device are - for the stores' screenshots only.
const bool brandNativeBuild = bool.fromEnvironment('BRAND_NATIVE');

/// The name in the bar: two words, the second in the accent. [wholeWhenNarrow]: a narrow bar
/// keeps both words (else it keeps the first alone).
typedef AppName = ({String lead, String accent, bool wholeWhenNarrow});

/// The apps on a device.
const AppName nativeAppName = (lead: 'AI', accent: 'Agent', wholeWhenNarrow: true);

/// The web build on the site, beside the site's other builds of the app.
const AppName webAppName = (lead: 'Agent', accent: 'Flutter', wholeWhenNarrow: false);

/// The settings a store build starts with OFF (the person can still turn on the ones it shows).
/// A name the settings do not have yet is skipped: `runJs` arrives with the app's `run_js`.
const storeOffByDefault = {'mcpApps', 'runJs'};

/// What this build offers. [current] is the build's own; a test makes the other one.
@immutable
class Distribution {
  const Distribution({required bool store, required this.platform, bool brandNative = false})
    : _store = store,
      _brandNative = brandNative;

  /// This build, on this platform ([platform] null: the web).
  static Distribution get current =>
      Distribution(store: storeBuild, platform: kIsWeb ? null : defaultTargetPlatform);

  final bool _store;

  /// [brandNativeBuild], or a test's: honoured only in a store build.
  final bool _brandNative;

  /// The platform (null: the web).
  final TargetPlatform? platform;

  /// A store build. A binary compiled with `STORE=true` is one whatever it is handed.
  bool get store => storeBuild || _store;

  /// The name in the bar: the apps' on a device; on the web the site's, unless this is a store
  /// build for screenshots ([brandNativeBuild]).
  AppName get name => platform != null || (store && (_brandNative || brandNativeBuild))
      ? nativeAppName
      : webAppName;

  /// An agent on a server (agent-protocol) can be connected.
  bool get serverMode => !store;

  /// Whether this build replaces itself with a newer one from the site (`update/`): an app on a
  /// computer that did not come from a store. A store updates its own builds, and the web app is
  /// the page that was deployed.
  bool get selfUpdates =>
      !store &&
      (platform == TargetPlatform.macOS ||
          platform == TargetPlatform.windows ||
          platform == TargetPlatform.linux);

  /// MCP Apps can be drawn at all (and their switch is shown): in every build, store builds on
  /// Android, iOS and macOS included. A store build starts with the setting off
  /// ([storeOffByDefault]); everywhere each server's apps switch is off until the person turns it
  /// on. The one place to take them out of a build again.
  bool get mcpApps => true;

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

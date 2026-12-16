// Where the platforms catch the MCP sign-in's way back (lib/oauth_client.dart): on Android an App
// Link and on iOS a Universal Link at exactly https://agent.dudko.dev/app-flutter/oauth-native;
// on macOS (and Linux, Windows) the loopback listener, which the sandbox lets listen. No custom
// scheme is registered anywhere: any app may claim one (RFC 8252, section 8.6). The page at the
// app link loads nothing. A security boundary: each `guard:` is mutation-checked.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/oauth_client.dart';
import 'package:flutter_test/flutter_test.dart';

String read(String path) => File(path).readAsStringSync();

void main() {
  final link = Uri.parse(appLinkRedirect);
  final config = jsonDecode(read('app-links.json')) as Map<String, Object?>;

  test('guard: the app link is the config\'s, which the site vouches for', () {
    expect(link.scheme, 'https');
    expect(config['host'], link.host);
    expect(config['path'], link.path);
    expect(config['appleBundleId'], 'dev.dudko.agent');
    expect(config['androidPackage'], 'dev.dudko.agent');
  });

  test('guard: Android catches exactly that address, as a verified App Link', () {
    final manifest = read('android/app/src/main/AndroidManifest.xml');
    final activity = RegExp(
      r'<activity\s+android:name="com\.linusu\.flutter_web_auth_2\.CallbackActivity"[\s\S]*?</activity>',
    ).firstMatch(manifest)?.group(0);
    expect(activity, isNotNull);
    final filters = RegExp(r'<intent-filter[\s\S]*?</intent-filter>').allMatches(activity!);
    expect(filters.length, 1);
    final filter = filters.single.group(0)!;
    expect(filter, contains('android:autoVerify="true"'));
    final data = RegExp(r'<data\s+([^>]*?)\s*/>').allMatches(filter).map((m) => m.group(1)!.trim());
    expect(data, [
      'android:scheme="https"',
      'android:host="${link.host}"',
      'android:path="${link.path}"',
    ]);
    expect(
      manifest,
      isNot(matches(RegExp(r'android:path(Prefix|Pattern|AdvancedPattern|Suffix)'))),
    );
    expect(manifest, isNot(contains('dudkoagent')));
  });

  test('guard: iOS: the Associated Domains of that host only, on every Runner configuration', () {
    final entitlements = read('ios/Runner/Runner.entitlements');
    final domains = RegExp(
      r'<key>com\.apple\.developer\.associated-domains</key>\s*<array>([\s\S]*?)</array>',
    ).firstMatch(entitlements)?.group(1);
    expect(domains, isNotNull);
    expect(RegExp(r'<string>([^<]*)</string>').allMatches(domains!).map((m) => m.group(1)), [
      'applinks:${link.host}',
      'webcredentials:${link.host}',
    ]);
    // Nothing else is claimed: one key in the file.
    expect(RegExp('<key>').allMatches(entitlements).length, 1);
    final project = read('ios/Runner.xcodeproj/project.pbxproj');
    final runner = RegExp(
      r'buildSettings = \{([^}]*?)PRODUCT_BUNDLE_IDENTIFIER = dev\.dudko\.agent;',
    ).allMatches(project);
    expect(runner.length, 3);
    for (final config in runner) {
      expect(config.group(1), contains('CODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements;'));
    }
  });

  test('guard: the release refuses, loudly, an iOS profile without Associated Domains', () {
    final release = read('../../.github/workflows/flutter-release.yml');
    expect(release, contains('pb Entitlements:com.apple.developer.associated-domains'));
    expect(release, contains(r'applinks:agent\.dudko\.dev'));
    expect(release, contains('::error::The iOS profile lacks the Associated Domains entitlement'));
  });

  test('guard: no platform registers a URL scheme for the sign-in', () {
    for (final plist in ['ios/Runner/Info.plist', 'macos/Runner/Info.plist']) {
      expect(read(plist), isNot(contains('CFBundleURLTypes')), reason: plist);
      expect(read(plist), isNot(contains('dudkoagent')), reason: plist);
    }
  });

  test('guard: macOS signs in through the loopback listener: its sandbox may listen', () {
    for (final file in ['DebugProfile', 'Release']) {
      final e = read('macos/Runner/$file.entitlements');
      expect(e, matches(RegExp(r'<key>com\.apple\.security\.network\.server</key>\s*<true/>')));
      expect(e, matches(RegExp(r'<key>com\.apple\.security\.app-sandbox</key>\s*<true/>')));
      expect(e, isNot(contains('associated-domains')), reason: file);
    }
  });

  test('guard: the app link\'s page loads nothing, sends no referrer and is not for search', () {
    final page = read('web/oauth-native.html');
    expect(page, contains('<meta name="robots" content="noindex" />'));
    expect(page, contains('<meta name="referrer" content="no-referrer" />'));
    expect(
      page,
      isNot(matches(RegExp(r'<script|<link|<img|<iframe|\bsrc=|url\(', caseSensitive: false))),
    );
  });
}

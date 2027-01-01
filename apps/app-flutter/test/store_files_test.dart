// The platform files the stores read, held to what the upload and the review need:
// - the privacy manifests (iOS, macOS): no tracking, no data collected, the required-reason APIs
//   of the app's code and its compiled-in SQLite - and each one IN its target's resources;
// - the Info.plists: exempt encryption, the Mac's category, no "demo" in a name, iOS's one
//   App Transport Security exception (local networking, for the MCP sign-in's loopback);
// - Apple: the release workflow's manual signing (Signing.xcconfig, written by the workflow and
//   git-ignored) reaches the Runner target's Release configuration only;
// - Android: the release signed with the upload key when one is given, the debug key only
//   otherwise, said out loud; the key never in the repository;
// - the icons (tool/gen_icons.mjs): every one of the sizes the platforms list, the iOS ones
//   without an alpha channel (App Store Connect refuses a 1024 icon with one), Android's adaptive.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_app/distribution.dart';
import 'package:flutter/foundation.dart' show TargetPlatform;
import 'package:flutter_test/flutter_test.dart';

String read(String path) => File(path).readAsStringSync();

/// The `<key>` → its next value element, as text (a flat reading, enough for these files).
String? plistValue(String plist, String key) {
  final m = RegExp(
    '<key>${RegExp.escape(key)}</key>\\s*(<[^>]+/>|<string>[^<]*</string>)',
  ).firstMatch(plist);
  return m?.group(1);
}

/// A PNG's width, height and colour type (2 = RGB, 6 = RGBA), from its IHDR.
({int w, int h, int colorType}) pngInfo(String path) {
  final b = ByteData.sublistView(File(path).readAsBytesSync());
  expect(b.getUint32(0), 0x89504e47, reason: '$path is a PNG');
  return (w: b.getUint32(16), h: b.getUint32(20), colorType: b.getUint8(25));
}

void main() {
  for (final platform in ['ios', 'macos']) {
    group(platform, () {
      final manifest = read('$platform/Runner/PrivacyInfo.xcprivacy');
      final info = read('$platform/Runner/Info.plist');
      final project = read('$platform/Runner.xcodeproj/project.pbxproj');

      test('the privacy manifest: no tracking, nothing collected, the reasons', () {
        expect(plistValue(manifest, 'NSPrivacyTracking'), '<false/>');
        expect(manifest, matches(RegExp(r'<key>NSPrivacyTrackingDomains</key>\s*<array/>')));
        expect(manifest, matches(RegExp(r'<key>NSPrivacyCollectedDataTypes</key>\s*<array/>')));
        expect(
          manifest,
          matches(
            RegExp(
              r'NSPrivacyAccessedAPICategoryFileTimestamp</string>\s*'
              r'<key>NSPrivacyAccessedAPITypeReasons</key>\s*<array>\s*<string>C617\.1</string>',
            ),
          ),
        );
        expect(
          manifest,
          matches(
            RegExp(
              r'NSPrivacyAccessedAPICategoryDiskSpace</string>\s*'
              r'<key>NSPrivacyAccessedAPITypeReasons</key>\s*<array>\s*<string>E174\.1</string>',
            ),
          ),
        );
      });

      test('the manifest is in the app target\'s resources', () {
        final ref = RegExp(
          r'(\w{24}) /\* PrivacyInfo\.xcprivacy \*/ = \{isa = PBXFileReference;',
        ).firstMatch(project);
        expect(ref, isNotNull, reason: 'a file reference');
        final build = RegExp(
          '(\\w{24}) /\\* PrivacyInfo\\.xcprivacy in Resources \\*/ = '
          '\\{isa = PBXBuildFile; fileRef = ${ref!.group(1)} ',
        ).firstMatch(project);
        expect(build, isNotNull, reason: 'a build file of that reference');
        // The Runner target's Resources phase (the one with Assets.xcassets) lists it.
        final phases = RegExp(
          r'isa = PBXResourcesBuildPhase;[^}]*?files = \(([^)]*)\)',
        ).allMatches(project).map((m) => m.group(1)!);
        final runner = phases.where((f) => f.contains('Assets.xcassets in Resources')).single;
        expect(runner, contains('${build!.group(1)} /* PrivacyInfo.xcprivacy in Resources */'));
      });

      test('Info.plist: exempt encryption, the words a person sees', () {
        expect(plistValue(info, 'ITSAppUsesNonExemptEncryption'), '<false/>');
        // The microphone serves voice turn by turn too, not only dictation.
        expect(plistValue(info, 'NSMicrophoneUsageDescription'), contains('dictate'));
        expect(plistValue(info, 'NSMicrophoneUsageDescription'), contains('turn by turn'));
        // And a conversation by voice: the microphone stays open while one runs.
        expect(plistValue(info, 'NSMicrophoneUsageDescription'), contains('conversation by voice'));
        expect(plistValue(info, 'NSSpeechRecognitionUsageDescription'), contains('dictate'));
        for (final key in ['CFBundleName', 'CFBundleDisplayName']) {
          final v = plistValue(info, key);
          if (v != null) expect(v.toLowerCase(), isNot(contains('demo')), reason: key);
        }
        if (platform == 'ios') {
          // The MCP sign-in below iOS 17.4 comes back to 127.0.0.1 (oauth_client.dart): local
          // networking is the one exception App Transport Security is given - never arbitrary
          // loads, never a domain.
          expect(plistValue(info, 'NSAllowsLocalNetworking'), '<true/>');
          // Asked for by the system when an MCP server is on the local network, and by the
          // picker of pictures: each with its words, or the app is stopped or refused.
          expect(plistValue(info, 'NSLocalNetworkUsageDescription'), contains('local network'));
          expect(plistValue(info, 'NSPhotoLibraryUsageDescription'), contains('pick'));
          expect(info, isNot(contains('NSAllowsArbitraryLoads')));
          expect(info, isNot(contains('NSExceptionDomains')));
        }
        if (platform == 'macos') {
          expect(
            plistValue(info, 'LSApplicationCategoryType'),
            '<string>public.app-category.productivity</string>',
          );
        }
      });
    });
  }

  test('GUARD: a store build never replaces itself with a download', () {
    for (final platform in TargetPlatform.values) {
      expect(Distribution(store: true, platform: platform).selfUpdates, isFalse);
      // `flutter:test-store`: the define alone is enough.
      if (storeBuild) {
        expect(Distribution(store: false, platform: platform).selfUpdates, isFalse);
      }
    }
  });

  group('macOS keychain', () {
    // A store build is provisioned and keeps the data protection keychain (the vault's default).
    // The site's Developer ID download has no profile: that keychain answers -34018 there, and no
    // key would be saved.
    test('GUARD: every vault of the app is opened for the build it is in', () {
      final sources = Directory(
        'lib',
      ).listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart'));
      var calls = 0;
      for (final file in sources) {
        final code = file.readAsStringSync();
        // No other way to the secure storage, which would take the default.
        expect(
          code,
          isNot(matches(r'\b(FlutterSecureStorage|SecureStorageVault|openMcpEnterpriseKey)\(')),
          reason: file.path,
        );
        for (final call in RegExp(r'defaultVault\(([^()]*)\)').allMatches(code)) {
          calls++;
          expect(call[1], contains('macOsDataProtectionKeychain: storeBuild'), reason: file.path);
        }
      }
      // The keys' vault and the MCP servers'.
      expect(calls, 2);
    });
  });

  group('Android release signing', () {
    final gradle = read('android/app/build.gradle.kts');
    final release = RegExp(r'release \{([\s\S]*?)\n        \}').firstMatch(gradle)!.group(1)!;

    test('the upload key from key.properties or the environment, all four parts', () {
      for (final pair in [
        ('storeFile', 'ANDROID_KEYSTORE_PATH'),
        ('storePassword', 'ANDROID_KEYSTORE_PASSWORD'),
        ('keyAlias', 'ANDROID_KEY_ALIAS'),
        ('keyPassword', 'ANDROID_KEY_PASSWORD'),
      ]) {
        expect(gradle, contains('signingValue("${pair.$1}", "${pair.$2}")'));
      }
      expect(gradle, contains('rootProject.file("key.properties")'));
      expect(gradle, contains('.all { it != null }'), reason: 'all four, or none is used');
    });

    test('GUARD: the release is signed with the upload key; debug only without one, said', () {
      expect(
        release.replaceAll(RegExp(r'\s+'), ' '),
        contains('signingConfig = if (hasUploadKey) { signingConfigs.getByName("upload") }'),
      );
      expect(release, contains('logger.lifecycle('));
      expect(release, contains('DEBUG key'));
    });

    test('GUARD: no key in the repository', () {
      final ignored = read('android/.gitignore');
      for (final pattern in ['key.properties', '**/*.keystore', '**/*.jks']) {
        expect(ignored.split('\n'), contains(pattern));
      }
      final keys = Directory('android')
          .listSync(recursive: true)
          .whereType<File>()
          .where((f) => RegExp(r'(\.jks|\.keystore|key\.properties)$').hasMatch(f.path));
      expect(keys, isEmpty);
    });
  });

  group('Apple release signing (.github/workflows/flutter-release.yml)', () {
    const include = '#include? "Signing.xcconfig"';

    test('iOS: only the Runner target\'s Release xcconfig includes it', () {
      expect(read('ios/Flutter/Release.xcconfig'), contains(include));
      expect(read('ios/Flutter/Debug.xcconfig'), isNot(contains('Signing')));
      final project = read('ios/Runner.xcodeproj/project.pbxproj');
      // Flutter/Release.xcconfig is a TARGET base configuration (Runner's Release and Profile),
      // never the project's - which every target of the project would read.
      final bases = RegExp(
        r'baseConfigurationReference = \w{24} /\* Release\.xcconfig \*/;',
      ).allMatches(project);
      expect(bases.length, 2);
      expect(project, isNot(contains('CODE_SIGN_STYLE = Manual')));
    });

    test(
      'macOS: the Runner target\'s Release reads Runner-Release.xcconfig, which includes it',
      () {
        final config = read('macos/Runner/Configs/Runner-Release.xcconfig');
        expect(config, contains('#include "AppInfo.xcconfig"'));
        expect(config.indexOf(include), greaterThan(config.indexOf('CODE_SIGN_STYLE = Automatic')));
        for (final other in ['AppInfo', 'Debug', 'Release', 'Warnings']) {
          expect(read('macos/Runner/Configs/$other.xcconfig'), isNot(contains('Signing')));
        }
        final project = read('macos/Runner.xcodeproj/project.pbxproj');
        final release = RegExp(
          r'/\* Release \*/ = \{\s*isa = XCBuildConfiguration;\s*'
          r'baseConfigurationReference = \w{24} /\* Runner-Release\.xcconfig \*/;([^}]*)\}',
        ).firstMatch(project);
        expect(release, isNotNull, reason: 'the Runner target\'s Release is based on it');
        // Settings in the target itself would beat any xcconfig: none for signing there.
        expect(release!.group(1), isNot(contains('CODE_SIGN_STYLE')));
        expect(release.group(1), isNot(contains('PROVISIONING_PROFILE_SPECIFIER')));
        expect(release.group(1), contains('Runner/Release.entitlements'));
      },
    );

    test('GUARD: the generated files are git-ignored', () {
      expect(read('ios/.gitignore').split('\n'), contains('Flutter/Signing.xcconfig'));
      expect(read('macos/.gitignore').split('\n'), contains('Runner/Configs/Signing.xcconfig'));
      expect(File('ios/Flutter/Signing.xcconfig').existsSync(), isFalse);
      expect(File('macos/Runner/Configs/Signing.xcconfig').existsSync(), isFalse);
    });
  });

  group('icons', () {
    test('GUARD: every iOS icon at its size, none with an alpha channel', () {
      const dir = 'ios/Runner/Assets.xcassets/AppIcon.appiconset';
      final images = (jsonDecode(read('$dir/Contents.json'))['images'] as List)
          .cast<Map<String, Object?>>();
      expect(images.map((i) => i['size']), contains('1024x1024'));
      for (final i in images) {
        final px =
            (double.parse((i['size'] as String).split('x').first) *
                    int.parse((i['scale'] as String).replaceAll('x', '')))
                .round();
        final info = pngInfo('$dir/${i['filename']}');
        expect((info.w, info.h), (px, px), reason: '${i['filename']}');
        expect(info.colorType, 2, reason: '${i['filename']} must have no alpha');
      }
    });

    test('macOS, Android (legacy + adaptive), Windows, Linux and the web have the mark', () {
      const mac = 'macos/Runner/Assets.xcassets/AppIcon.appiconset';
      for (final px in [16, 32, 64, 128, 256, 512, 1024]) {
        expect(pngInfo('$mac/app_icon_$px.png').w, px);
      }
      const density = {'mdpi': 1.0, 'hdpi': 1.5, 'xhdpi': 2.0, 'xxhdpi': 3.0, 'xxxhdpi': 4.0};
      for (final MapEntry(key: d, value: k) in density.entries) {
        const res = 'android/app/src/main/res';
        expect(pngInfo('$res/mipmap-$d/ic_launcher.png').w, (48 * k).round());
        expect(pngInfo('$res/mipmap-$d/ic_launcher_foreground.png').w, (108 * k).round());
      }
      final adaptive = read('android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml');
      expect(adaptive, contains('@color/ic_launcher_background'));
      expect(adaptive, contains('<foreground android:drawable="@mipmap/ic_launcher_foreground"'));
      final ico = File('windows/runner/resources/app_icon.ico').readAsBytesSync();
      expect(ico.sublist(0, 4), [0, 0, 1, 0]);
      expect(pngInfo('linux/runner/resources/app_icon.png').w, 256);
      expect(read('linux/CMakeLists.txt'), contains('runner/resources/app_icon.png'));
      expect(read('linux/runner/my_application.cc'), contains('gtk_window_set_icon_from_file'));
      for (final f in ['Icon-192', 'Icon-512', 'Icon-maskable-192', 'Icon-maskable-512']) {
        expect(pngInfo('web/icons/$f.png').colorType, 2, reason: f);
      }
    });
  });
}

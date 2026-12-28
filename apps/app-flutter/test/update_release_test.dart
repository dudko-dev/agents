// The manifest of a release and the rules an update is held to before anything is fetched
// (`lib/update/release.dart`): what is read as a release, which file is this computer's, where a
// download may be, and which version is newer.

import 'dart:convert';

import 'package:dudko_agent_app/update/release.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/fake_updater.dart';

Matcher problem(UpdateProblem p) =>
    throwsA(isA<UpdateError>().having((e) => e.problem, 'problem', p));

Map<String, Object?> entry(String version, UpdatePlatform platform) => {
  'name': platform.artifactName(version),
  'url': '/builds/$version/${platform.artifactName(version)}',
  'sha256': 'AB' * 32,
  'bytes': 7,
};

void main() {
  test('reads the site manifest and picks this platform by its whole name', () {
    final release = parseRelease(manifestOf('0.0.4'));
    expect(release.version, '0.0.4');
    expect(release.released, DateTime.utc(2026, 12, 28, 10));
    final names = {for (final p in UpdatePlatform.values) release.artifactFor(p)!.name};
    expect(names, {
      'ai-agent-0.0.4-macos.zip',
      'ai-agent-0.0.4-windows.zip',
      'ai-agent-0.0.4-linux.tar.gz',
    });
  });

  test('a release without this platform has nothing for it', () {
    final release = parseRelease(
      manifestOf('0.0.4', artifacts: [entry('0.0.4', UpdatePlatform.macos)]),
    );
    expect(release.artifactFor(UpdatePlatform.linux), isNull);
    // Another version's file is not this release's.
    final other = parseRelease(
      manifestOf('0.0.5', artifacts: [entry('0.0.4', UpdatePlatform.linux)]),
    );
    expect(other.artifactFor(UpdatePlatform.linux), isNull);
  });

  test('a digest is kept in lower case', () {
    final release = parseRelease(
      manifestOf('0.0.4', artifacts: [entry('0.0.4', UpdatePlatform.linux)]),
    );
    expect(release.artifactFor(UpdatePlatform.linux)!.sha256, 'ab' * 32);
  });

  test('a build without a usable checksum, size or address is refused, never skipped', () {
    for (final (key, value) in <(String, Object?)>[
      ('sha256', null),
      ('sha256', 'ab' * 31),
      ('sha256', 'zz' * 32),
      ('bytes', null),
      ('bytes', 0),
      ('bytes', -1),
      ('bytes', 1.5),
      ('bytes', maxArtifactBytes + 1),
      ('url', null),
      ('url', ''),
    ]) {
      final bad = {...entry('0.0.4', UpdatePlatform.linux), key: value};
      final release = parseRelease(manifestOf('0.0.4', artifacts: [bad]));
      expect(
        () => release.artifactFor(UpdatePlatform.linux),
        problem(UpdateProblem.manifest),
        reason: '$key = $value',
      );
    }
    final twice = parseRelease(
      manifestOf(
        '0.0.4',
        artifacts: [entry('0.0.4', UpdatePlatform.linux), entry('0.0.4', UpdatePlatform.linux)],
      ),
    );
    expect(() => twice.artifactFor(UpdatePlatform.linux), problem(UpdateProblem.manifest));
  });

  test('what is not a manifest is refused', () {
    for (final body in [
      '',
      'not json',
      '[]',
      '<!doctype html>',
      jsonEncode({'artifacts': <Object>[]}),
      jsonEncode({'version': 'latest', 'artifacts': <Object>[]}),
      jsonEncode({'version': '1.2', 'artifacts': <Object>[]}),
      jsonEncode({'version': '../../x', 'artifacts': <Object>[]}),
      jsonEncode({'version': '1.0.0'}),
      jsonEncode({'version': '1.0.0', 'artifacts': {}}),
      ' ' * (maxManifestBytes + 1),
    ]) {
      expect(
        () => parseRelease(body),
        problem(UpdateProblem.manifest),
        reason: body.length > 80 ? 'a huge body' : body,
      );
    }
  });

  test('GUARD: an address is https on the pinned host, and nothing else', () {
    for (final url in [
      '/builds/1/a.zip',
      'builds/1/a.zip',
      'https://agent.dudko.dev/builds/1/a.zip',
      'https://AGENT.dudko.dev/builds/1/a.zip',
    ]) {
      expect(sameOrigin(url).host, 'agent.dudko.dev', reason: url);
      expect(sameOrigin(url).scheme, 'https', reason: url);
    }
    for (final url in [
      'http://agent.dudko.dev/a.zip',
      'http://agent.dudko.dev:443/a.zip',
      'https://evil.example/a.zip',
      '//evil.example/a.zip',
      'https://agent.dudko.dev.evil.example/a.zip',
      'https://evil.example/https://agent.dudko.dev/a.zip',
      'https://agent.dudko.dev@evil.example/a.zip',
      'https://someone@agent.dudko.dev/a.zip',
      'https://agent.dudko.dev:8443/a.zip',
      'https://dudko.dev/a.zip',
      'file:///etc/passwd',
      'ftp://agent.dudko.dev/a.zip',
    ]) {
      expect(() => sameOrigin(url), problem(UpdateProblem.offSite), reason: url);
    }
  });

  test('versions compare by number, a prerelease before its release, the build ignored', () {
    for (final (newer, older) in [
      ('0.0.4', '0.0.3'),
      ('0.0.10', '0.0.9'),
      ('0.1.0', '0.0.99'),
      ('1.0.0', '1.0.0-rc.1'),
      ('1.0.0-rc.2', '1.0.0-rc.1'),
      ('1.0.0-rc.10', '1.0.0-rc.9'),
      ('1.0.0-beta', '1.0.0-alpha.1'),
      ('1.0.0-alpha.1', '1.0.0-alpha'),
    ]) {
      expect(isNewerVersion(newer, older), isTrue, reason: '$newer > $older');
      expect(isNewerVersion(older, newer), isFalse, reason: '$older < $newer');
    }
    expect(isNewerVersion('0.0.3', '0.0.3'), isFalse);
    expect(isNewerVersion('0.0.3+22', '0.0.3+21'), isFalse);
    expect(isSameVersion('0.0.3', '0.0.3+21'), isTrue);
    // What cannot be read is never newer.
    expect(isNewerVersion('9', '0.0.1'), isFalse);
    expect(isNewerVersion('9.0.0', 'unknown'), isFalse);
  });
}

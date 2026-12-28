// The updater of a computer (`lib/update/installer_io.dart`) against made-up builds and a
// made-up server: what it fetches and from where, what it refuses before the running app is
// touched, and what it cleans up. The swap itself is `update_swap_test.dart`.

@TestOn('linux || mac-os')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_app/update/installer_io.dart';
import 'package:dudko_agent_app/update/release.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:path/path.dart' as p;

import 'helpers/fake_build.dart';
import 'helpers/fake_updater.dart';
import 'helpers/raw_zip.dart';

Matcher problem(UpdateProblem expected) =>
    throwsA(isA<UpdateError>().having((e) => e.problem, 'problem', expected));

/// A server that answers each path as [answers] says, and keeps what was asked.
class _Server {
  final asked = <Uri>[];
  final answers = <String, http.StreamedResponse Function()>{};

  http.Client client() => MockClient.streaming((request, _) async {
    asked.add(request.url);
    expect(request.followRedirects, isFalse, reason: 'redirects are judged by the app');
    return answers[request.url.path]?.call() ?? _answer(404, const []);
  });
}

http.StreamedResponse _answer(
  int status,
  List<int> body, {
  Map<String, String> headers = const {},
  int? length,
}) => http.StreamedResponse(Stream.value(body), status, headers: headers, contentLength: length);

http.StreamedResponse _redirect(String to) => _answer(302, const [], headers: {'location': to});

ReleaseArtifact _artifact(List<int> bytes, {String? url, String? digest, int? size}) =>
    ReleaseArtifact(
      name: 'ai-agent-0.0.4-linux.tar.gz',
      url: url ?? '/builds/0.0.4/ai-agent-0.0.4-linux.tar.gz',
      sha256: digest ?? sha256.convert(bytes).toString(),
      bytes: size ?? bytes.length,
    );

void main() {
  late Directory tmp;
  late Directory temp;
  late _Server server;

  setUp(() {
    tmp = Directory.systemTemp.createTempSync('installer-test-');
    temp = Directory(p.join(tmp.path, 'temp'))..createSync();
    server = _Server();
  });
  tearDown(() => tmp.deleteSync(recursive: true));

  /// The paths of the app's folder, with a space, non-Latin letters and what a shell reads.
  String folder(String name) => p.join(tmp.path, "Програм 100% it's \$HOME [1]", name);

  DesktopInstaller installer(
    String executable, {
    UpdatePlatform platform = UpdatePlatform.linux,
    MacTools mac = const MacTools(),
    Map<String, String> environment = const {},
    DateTime Function()? now,
  }) => DesktopInstaller(
    platform: platform,
    executable: executable,
    supportDir: () async => tmp.path,
    client: server.client,
    temp: temp,
    mac: mac,
    environment: environment,
    now: now,
  );

  /// The download of a Linux archive as `download` would leave it.
  String downloaded(List<int> bytes, [String name = 'ai-agent-0.0.4-linux.tar.gz']) {
    final dir = temp.createTempSync('ai-agent-update-');
    return (File(p.join(dir.path, name))..writeAsBytesSync(bytes)).path;
  }

  group('release bundles', () {
    test('a release bundle is told by its files; a debug build or a test binary is not one', () {
      final linux = folder('linux');
      final exe = installLinux(linux, '0.0.3');
      expect(installRoot(UpdatePlatform.linux, exe), linux);
      // A debug build has no compiled Dart.
      File(p.join(linux, 'lib', 'libapp.so')).deleteSync();
      expect(installRoot(UpdatePlatform.linux, exe), isNull);
      expect(installRoot(UpdatePlatform.linux, Platform.resolvedExecutable), isNull);

      final windows = folder('windows');
      writeTree(windows, windowsFiles('0.0.3'));
      expect(installRoot(UpdatePlatform.windows, p.join(windows, 'ai_agent.exe')), windows);
      File(p.join(windows, 'data', 'app.so')).deleteSync();
      expect(installRoot(UpdatePlatform.windows, p.join(windows, 'ai_agent.exe')), isNull);

      final app = folder('AI Agent.app');
      writeTree(app, macFiles('0.0.3'));
      expect(installRoot(UpdatePlatform.macos, p.join(app, 'Contents', 'MacOS', 'AI Agent')), app);
      expect(installRoot(UpdatePlatform.macos, '/usr/bin/AI Agent'), isNull);
    });

    test('a sandboxed or unsigned macOS app does not update itself', () async {
      final app = folder('AI Agent.app');
      writeTree(app, macFiles('0.0.3'));
      final exe = p.join(app, 'Contents', 'MacOS', 'AI Agent');
      final tools = fakeMacTools(p.join(tmp.path, 'tools'));
      final mac = MacTools(codesign: tools['codesign']!);
      Future<bool> can(Map<String, String> environment) => installer(
        exe,
        platform: UpdatePlatform.macos,
        mac: mac,
        environment: environment,
      ).available();
      expect(await can(const {}), isTrue);
      expect(await can(const {'APP_SANDBOX_CONTAINER_ID': 'dev.dudko.agent'}), isFalse);
      File(p.join(app, 'Contents', 'team')).deleteSync();
      expect(await can(const {}), isFalse);
      // No codesign at all.
      expect(
        await installer(
          exe,
          platform: UpdatePlatform.macos,
          mac: const MacTools(codesign: '/no/such/codesign'),
        ).available(),
        isFalse,
      );
    });

    test('a debug run of the app has no updater', () {
      expect(platformUpdateInstaller(), isNull);
    });
  });

  group('fetching', () {
    test('the manifest is read from the pinned origin, redirects on it followed', () async {
      server.answers['/api/version'] = () => _redirect('/api/v2/version');
      server.answers['/api/v2/version'] = () => _answer(200, utf8.encode(manifestOf('0.0.4')));
      final body = await installer('/x').fetchManifest();
      expect(parseRelease(body).version, '0.0.4');
      expect(server.asked.map((u) => '$u'), [
        'https://agent.dudko.dev/api/version',
        'https://agent.dudko.dev/api/v2/version',
      ]);
    });

    test('GUARD: a redirect off the host or off https is not followed', () async {
      for (final to in [
        'https://evil.example/api/version',
        'http://agent.dudko.dev/api/version',
        '//evil.example/x',
      ]) {
        server.asked.clear();
        server.answers['/api/version'] = () => _redirect(to);
        await expectLater(installer('/x').fetchManifest(), problem(UpdateProblem.offSite));
        expect(server.asked, hasLength(1), reason: to);
      }
    });

    test('an answer that is not 200, too large, or none at all says which', () async {
      await expectLater(
        installer('/x').fetchManifest(),
        throwsA(
          isA<UpdateError>()
              .having((e) => e.problem, 'problem', UpdateProblem.server)
              .having((e) => e.detail, 'detail', 'HTTP 404'),
        ),
      );
      server.answers['/api/version'] = () => _redirect('/api/version');
      await expectLater(installer('/x').fetchManifest(), problem(UpdateProblem.server));
      server.answers['/api/version'] = () => _answer(200, List.filled(maxManifestBytes + 1, 32));
      await expectLater(installer('/x').fetchManifest(), problem(UpdateProblem.manifest));
      server.answers['/api/version'] = () => throw const SocketException('unreachable');
      await expectLater(installer('/x').fetchManifest(), problem(UpdateProblem.network));
      server.answers['/api/version'] = () => throw http.ClientException('cut');
      await expectLater(installer('/x').fetchManifest(), problem(UpdateProblem.network));
    });

    test('a download is kept when its size and SHA-256 are the manifest\'s', () async {
      final bytes = List.generate(3000, (i) => i % 251);
      server.answers['/builds/0.0.4/ai-agent-0.0.4-linux.tar.gz'] = () =>
          _answer(200, bytes, length: bytes.length);
      final seen = <int>[];
      final path = await installer('/x').download(_artifact(bytes), onProgress: seen.add);
      expect(File(path).readAsBytesSync(), bytes);
      expect(p.isWithin(temp.path, path), isTrue);
      expect(seen.last, bytes.length);
    });

    test('GUARD: another digest or another size leaves nothing behind', () async {
      final bytes = List.generate(3000, (i) => i % 251);
      const path = '/builds/0.0.4/ai-agent-0.0.4-linux.tar.gz';
      final cases = <(ReleaseArtifact, http.StreamedResponse Function(), UpdateProblem)>[
        (_artifact(bytes, digest: 'a' * 64), () => _answer(200, bytes), UpdateProblem.digest),
        // Longer than declared: stopped as soon as it is.
        (_artifact(bytes, size: 2999), () => _answer(200, bytes), UpdateProblem.size),
        (_artifact(bytes, size: 3001), () => _answer(200, bytes), UpdateProblem.size),
        (_artifact(bytes), () => _answer(200, bytes, length: 4000), UpdateProblem.size),
        (_artifact(bytes), () => _answer(500, bytes), UpdateProblem.server),
        (
          _artifact(bytes),
          () => http.StreamedResponse(Stream.error(const SocketException('reset')), 200),
          UpdateProblem.network,
        ),
      ];
      for (final (artifact, answer, expected) in cases) {
        server.answers[path] = answer;
        await expectLater(installer('/x').download(artifact), problem(expected));
        expect(temp.listSync(), isEmpty, reason: expected.name);
      }
    });

    test('GUARD: a download longer than declared is stopped there, not read to its end', () async {
      var sent = 0;
      Stream<List<int>> endless() async* {
        while (sent < 1000) {
          sent++;
          yield List.filled(1000, 7);
        }
      }

      server.answers['/builds/0.0.4/ai-agent-0.0.4-linux.tar.gz'] = () =>
          http.StreamedResponse(endless(), 200);
      await expectLater(
        installer('/x').download(_artifact(List.filled(3000, 7))),
        problem(UpdateProblem.size),
      );
      expect(sent, lessThan(10));
      expect(temp.listSync(), isEmpty);
    });

    test('GUARD: an address off the host is never asked, nor redirected to', () async {
      final bytes = [1, 2, 3];
      await expectLater(
        installer('/x').download(_artifact(bytes, url: 'https://evil.example/a.tar.gz')),
        problem(UpdateProblem.offSite),
      );
      expect(server.asked, isEmpty);
      server.answers['/builds/0.0.4/ai-agent-0.0.4-linux.tar.gz'] = () =>
          _redirect('https://evil.example/a.tar.gz');
      await expectLater(installer('/x').download(_artifact(bytes)), problem(UpdateProblem.offSite));
      expect(server.asked.map((u) => u.host).toSet(), {'agent.dudko.dev'});
      expect(temp.listSync(), isEmpty);
    });
  });

  group('the app\'s folder', () {
    test('a Linux download holds the icons and the desktop entry, and they are the app\'s', () {
      final root = folder('app');
      installLinux(root, '0.0.3');
      List<String> foreign([UpdatePlatform platform = UpdatePlatform.linux, String? incoming]) =>
          foreignEntries(root, platform: platform, executableName: 'ai_agent', incoming: incoming);
      expect(foreign(), isEmpty);
      // A person's files.
      writeTree(root, {'notes.txt': 'mine', 'data/photo.jpg': 'mine'});
      expect(foreign(), ['data/photo.jpg', 'notes.txt']);
      // Only Linux has the desktop entry and the icons.
      expect(
        foreignEntries(root, platform: UpdatePlatform.windows, executableName: 'ai_agent'),
        containsAll(['dev.dudko.agent.desktop', 'dev.dudko.agent.png', 'data/app_icon.png']),
      );
    });

    test('what a new version holds is its own, and what the updater put there stays its own', () {
      final root = folder('app');
      installLinux(root, '0.0.3');
      writeTree(root, {'LICENSE': 'x', 'data/extra.bin': 'x'});
      final incoming = folder('incoming');
      installLinux(incoming, '0.0.4');
      writeTree(incoming, {'LICENSE': 'x', 'data/extra.bin': 'x'});
      List<String> foreign({String? from}) => foreignEntries(
        root,
        platform: UpdatePlatform.linux,
        executableName: 'ai_agent',
        incoming: from,
      );
      // Added by a later release: known once that release is unpacked.
      expect(foreign(from: incoming), isEmpty);
      // Dropped by a later release: known from the record the updater wrote at installation.
      expect(foreign(), ['LICENSE', 'data/extra.bin']);
      writeTree(root, {
        installedRecord: jsonEncode(['LICENSE', 'data/extra.bin']),
      });
      expect(foreign(), isEmpty);
      // A damaged record allows nothing and breaks nothing.
      writeTree(root, {installedRecord: '{not json'});
      expect(foreign(), ['LICENSE', 'data/extra.bin']);
    });

    test('Windows: the plugins\' libraries are the app\'s, whatever their names', () {
      final root = folder('app');
      writeTree(root, windowsFiles('0.0.3'));
      writeTree(root, {'another_plugin.DLL': 'x', 'Desktop.ini': 'x', 'Notes.docx': 'x'});
      expect(
        foreignEntries(root, platform: UpdatePlatform.windows, executableName: 'ai_agent.exe'),
        ['Notes.docx'],
      );
    });
  });

  group('staging', () {
    late String root;
    late String exe;
    late String stage;
    setUp(() {
      root = folder('app');
      exe = installLinux(root, '0.0.3');
      stage = p.join(p.dirname(root), stageName);
    });

    Future<void> staged({List<int>? bytes, String version = '0.0.4', String current = '0.0.3'}) =>
        installer(
          exe,
        ).stage(downloaded(bytes ?? linuxArchive('0.0.4')), version: version, current: current);

    test(
      'the new version is unpacked beside the app, runnable, and the download removed',
      () async {
        await staged();
        final incoming = p.join(stage, 'incoming');
        expect(File(p.join(incoming, 'lib', 'libapp.so')).readAsStringSync(), 'app 0.0.4');
        expect(FileStat.statSync(p.join(incoming, 'ai_agent')).modeString(), startsWith('rwx'));
        expect(temp.listSync(), isEmpty);
        // The record of what is installed, for the next update.
        final record = jsonDecode(File(p.join(incoming, installedRecord)).readAsStringSync());
        expect(
          record,
          containsAll(['ai_agent', 'lib', 'data/app_icon.png', 'dev.dudko.agent.png']),
        );
        // The running app is as it was.
        expect(File(p.join(root, 'lib', 'libapp.so')).readAsStringSync(), 'app 0.0.3');
        expect(File(p.join(root, installedRecord)).existsSync(), isFalse);
      },
    );

    test('GUARD: a version that is not the one offered, or not newer, is refused', () async {
      for (final (bytes, version, current) in [
        (linuxArchive('0.0.3'), '0.0.4', '0.0.3'),
        (linuxArchive('0.0.5'), '0.0.4', '0.0.3'),
        (linuxArchive('0.0.4'), '0.0.4', '0.0.4'),
        (linuxArchive('0.0.4'), '0.0.4', '0.1.0'),
        (
          linuxArchive(
            '0.0.4',
            files: {...linuxFiles('0.0.4'), 'data/flutter_assets/version.json': '{'},
          ),
          '0.0.4',
          '0.0.3',
        ),
      ]) {
        await expectLater(
          staged(bytes: bytes, version: version, current: current),
          problem(UpdateProblem.version),
        );
        expect(Directory(stage).existsSync(), isFalse);
        expect(temp.listSync(), isEmpty);
      }
    });

    test('what is not newer is refused before it is even unpacked', () async {
      for (final version in ['0.0.3', '0.0.2']) {
        await expectLater(
          staged(bytes: [1, 2, 3], version: version),
          problem(UpdateProblem.version),
        );
      }
    });

    test('an archive that is not a build of this app is refused', () async {
      for (final files in [
        {'readme.txt': 'x'},
        // The bundle one folder down.
        {for (final e in linuxFiles('0.0.4').entries) 'bundle/${e.key}': e.value},
        {...linuxFiles('0.0.4')}..remove('ai_agent'),
        {...linuxFiles('0.0.4')}..remove('lib/libapp.so'),
      ]) {
        await expectLater(
          staged(bytes: linuxArchive('0.0.4', files: files)),
          problem(UpdateProblem.archive),
        );
        expect(Directory(stage).existsSync(), isFalse);
      }
    });

    test('a folder with a person\'s files is not replaced', () async {
      writeTree(root, {'tax return.pdf': 'mine'});
      await expectLater(
        staged(),
        throwsA(
          isA<UpdateError>()
              .having((e) => e.problem, 'problem', UpdateProblem.foreignFiles)
              .having((e) => e.detail, 'detail', 'tax return.pdf'),
        ),
      );
      expect(Directory(stage).existsSync(), isFalse);
      expect(File(p.join(root, 'tax return.pdf')).readAsStringSync(), 'mine');
    });

    test('a folder of the stage\'s name that is not ours is left alone', () async {
      writeTree(stage, {'something.txt': 'theirs'});
      await expectLater(installer(exe).preflight(), problem(UpdateProblem.foreignFiles));
      await expectLater(staged(), problem(UpdateProblem.foreignFiles));
      expect(File(p.join(stage, 'something.txt')).existsSync(), isTrue);
    });

    test('preflight passes for a folder that can be written', () async {
      await installer(exe).preflight();
    });

    test('preflight refuses a folder that cannot be written', () async {
      Process.runSync('chmod', ['555', p.dirname(root)]);
      addTearDown(() => Process.runSync('chmod', ['755', p.dirname(root)]));
      await expectLater(installer(exe).preflight(), problem(UpdateProblem.notWritable));
      // Root writes anywhere: the test says nothing there.
    }, skip: Process.runSync('id', ['-u']).stdout.toString().trim() == '0' ? 'run as root' : false);
  });

  group('staging on macOS', () {
    late String app;
    late String exe;
    late MacTools mac;
    setUp(() {
      app = folder('AI Agent.app');
      writeTree(app, macFiles('0.0.3'));
      exe = p.join(app, 'Contents', 'MacOS', 'AI Agent');
      final tools = fakeMacTools(p.join(tmp.path, 'tools'));
      mac = MacTools(
        codesign: tools['codesign']!,
        ditto: tools['ditto']!,
        plistBuddy: tools['PlistBuddy']!,
        open: tools['open']!,
      );
    });

    Future<void> staged(Map<String, String> files, {String name = 'AI Agent.app'}) {
      final bytes = rawZip([
        for (final e in files.entries) RawEntry('$name/${e.key}', content: e.value),
      ]);
      return installer(
        exe,
        platform: UpdatePlatform.macos,
        mac: mac,
      ).stage(downloaded(bytes, 'ai-agent-0.0.4-macos.zip'), version: '0.0.4', current: '0.0.3');
    }

    test('a bundle signed by the same team is staged', () async {
      await staged(macFiles('0.0.4'));
      final stage = p.join(p.dirname(app), stageName);
      expect(File(p.join(stage, 'incoming.app', 'Contents', 'Info.plist')).existsSync(), isTrue);
      // A signed bundle is not written into.
      expect(File(p.join(stage, 'incoming.app', installedRecord)).existsSync(), isFalse);
    });

    test('GUARD: unsigned, broken or another team is refused', () async {
      for (final files in [
        macFiles('0.0.4', team: 'OTHERTEAM1'),
        macFiles('0.0.4', team: null),
        {...macFiles('0.0.4'), 'Contents/broken': 'x'},
      ]) {
        await expectLater(staged(files), problem(UpdateProblem.signature));
        expect(Directory(p.join(p.dirname(app), stageName)).existsSync(), isFalse);
      }
      // The running app must be signed for anything to be compared with it.
      File(p.join(app, 'Contents', 'team')).deleteSync();
      await expectLater(staged(macFiles('0.0.4')), problem(UpdateProblem.signature));
    });

    test('one app, and nothing else, is expected', () async {
      await expectLater(staged(macFiles('0.0.4'), name: 'Folder'), problem(UpdateProblem.archive));
    });

    test('a translocated app is told to move to Applications', () async {
      final moved = p.join(tmp.path, 'AppTranslocation', 'x', 'd', 'AI Agent.app');
      writeTree(moved, macFiles('0.0.3'));
      await expectLater(
        installer(
          p.join(moved, 'Contents', 'MacOS', 'AI Agent'),
          platform: UpdatePlatform.macos,
          mac: mac,
        ).preflight(),
        problem(UpdateProblem.translocated),
      );
    });
  });

  group('leftovers', () {
    test('an old stage and old downloads are removed; what is recent or not ours stays', () async {
      final root = folder('app');
      final exe = installLinux(root, '0.0.3');
      final stage = p.join(p.dirname(root), stageName);
      writeTree(stage, {'.dudko-agent-update': '0.0.4', 'previous/a': 'x'});
      final download = temp.createTempSync('ai-agent-update-');
      final other = temp.createTempSync('someone-else-');

      await installer(exe).sweep();
      expect(Directory(stage).existsSync(), isTrue, reason: 'a helper may be at work');
      expect(download.existsSync(), isTrue);

      final later = DateTime.now().add(const Duration(days: 1));
      await installer(exe, now: () => later).sweep();
      expect(Directory(stage).existsSync(), isFalse);
      expect(download.existsSync(), isFalse);
      expect(other.existsSync(), isTrue);

      // A removal that stopped after the marker went is still ours; a person's folder is not.
      writeTree(stage, {'previous/a': 'x'});
      await installer(exe, now: () => later).sweep();
      expect(Directory(stage).existsSync(), isFalse);
      writeTree(stage, {'previous/a': 'x', 'mine.txt': 'x'});
      await installer(exe, now: () => later).sweep();
      expect(Directory(stage).existsSync(), isTrue);
    });

    test('the note of a failed update is read once, and only a version', () async {
      final note = File(p.join(tmp.path, 'update-failed.txt'))..writeAsStringSync('0.0.4');
      expect(await installer('/x').takeFailedVersion(), '0.0.4');
      expect(note.existsSync(), isFalse);
      expect(await installer('/x').takeFailedVersion(), isNull);
      note.writeAsStringSync('<script>');
      expect(await installer('/x').takeFailedVersion(), isNull);
      expect(note.existsSync(), isFalse);
    });
  });
}

// The helpers that swap the app (`lib/update/scripts.dart`), run for real against made-up builds
// in a folder whose name has a space, non-Latin letters, a quote, `%` and `$`: the swap and the
// relaunch, the wait for the app to quit, nothing without the commit, and the old version put
// back when the second rename fails. Linux's and macOS's run here (macOS's with stand-ins for its
// tools); Windows's runs on Windows only.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/update/installer.dart';
import 'package:dudko_agent_app/update/installer_io.dart';
import 'package:dudko_agent_app/update/release.dart';
import 'package:dudko_agent_app/update/scripts.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

import 'helpers/fake_build.dart';
import 'helpers/raw_zip.dart';

Future<void> until(bool Function() done, [Duration limit = const Duration(seconds: 20)]) async {
  final end = DateTime.now().add(limit);
  while (!done()) {
    if (DateTime.now().isAfter(end)) fail('timed out');
    await Future<void>.delayed(const Duration(milliseconds: 50));
  }
}

String read(String path) => File(path).existsSync() ? File(path).readAsStringSync() : '';

void main() {
  late Directory tmp;
  late Directory temp;
  late String parent;
  late String launched;
  late String stage;
  late String note;

  setUp(() {
    tmp = Directory.systemTemp.createTempSync('swap-test-');
    temp = Directory(p.join(tmp.path, 'temp'))..createSync();
    parent = p.join(tmp.path, "Програм 100% it's \$HOME [1]");
    Directory(parent).createSync();
    launched = p.join(parent, 'launched');
    stage = p.join(parent, stageName);
    note = p.join(tmp.path, 'update-failed.txt');
  });
  tearDown(() => tmp.deleteSync(recursive: true));

  String downloaded(List<int> bytes, String name) {
    final dir = temp.createTempSync('ai-agent-update-');
    return (File(p.join(dir.path, name))..writeAsBytesSync(bytes)).path;
  }

  /// A process that stands for the app until [quit].
  Future<Process> app() async {
    final process = await Process.start('sleep', ['60']);
    addTearDown(process.kill);
    return process;
  }

  Future<void> quit(Process process) async {
    process.kill();
    await process.exitCode;
  }

  /// The id of a process that has ended.
  Future<int> ended() async {
    final process = await Process.start('true', const []);
    await process.exitCode;
    return process.pid;
  }

  /// A fake `mv` that fails to move the new version into place.
  String failingMv() {
    final dir = Directory(p.join(tmp.path, 'bin'))..createSync();
    File(p.join(dir.path, 'mv')).writeAsStringSync(
      '#!/bin/sh\ncase "\$1" in */incoming|*/incoming.app) exit 1 ;; esac\nexec /bin/mv "\$@"\n',
    );
    Process.runSync('chmod', ['755', p.join(dir.path, 'mv')]);
    return '${dir.path}:${Platform.environment['PATH']}';
  }

  group('linux', skip: Platform.isLinux ? false : 'Linux only', () {
    late String root;
    late String exe;
    setUp(() {
      root = p.join(parent, 'AI Agent');
      exe = installLinux(root, '0.0.3');
    });

    DesktopInstaller installer(int waitFor) => DesktopInstaller(
      platform: UpdatePlatform.linux,
      executable: exe,
      supportDir: () async => tmp.path,
      temp: temp,
      waitFor: waitFor,
    );

    Future<StagedUpdate> staged(DesktopInstaller of) => of.stage(
      downloaded(linuxArchive('0.0.4'), 'ai-agent-0.0.4-linux.tar.gz'),
      version: '0.0.4',
      current: '0.0.3',
    );

    String installed() => read(p.join(root, 'lib', 'libapp.so'));

    test('after the app quits the new version is in place, running, and nothing is left', () async {
      final running = await app();
      final of = installer(running.pid);
      final update = await staged(of);
      await of.launch(update);
      await of.commit(update);
      // The app is still running: nothing moves.
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(installed(), 'app 0.0.3');
      await quit(running);
      await until(() => read(launched).contains('0.0.4'));
      expect(installed(), 'app 0.0.4');
      await until(() => !Directory(stage).existsSync());
      expect(File(note).existsSync(), isFalse);
      expect(File(p.join(root, installedRecord)).existsSync(), isTrue);
      expect(read(launched), isNot(contains('0.0.3')));
    });

    test('without the commit nothing changes and nothing starts', () async {
      final running = await app();
      final of = installer(running.pid);
      await of.launch(await staged(of));
      await quit(running);
      await until(() => !Directory(stage).existsSync());
      expect(installed(), 'app 0.0.3');
      expect(File(launched).existsSync(), isFalse);
    });

    Future<ProcessResult> run(int pid, {Map<String, String>? environment}) =>
        Process.run('/bin/sh', [
          '-c',
          linuxSwapScript,
          'ai-agent-update',
          '$pid',
          root,
          stage,
          p.join(stage, 'incoming'),
          exe,
          note,
          '0.0.4',
        ], environment: environment);

    test('an app that does not quit is left alone', () async {
      await staged(installer(0));
      File(p.join(stage, 'go')).writeAsStringSync('');
      final running = await app();
      final result = await run(running.pid, environment: {'DDA_UPDATE_TICKS': '3'});
      expect(result.exitCode, 1);
      expect(installed(), 'app 0.0.3');
      expect(Directory(stage).existsSync(), isFalse);
      expect(File(launched).existsSync(), isFalse);
    });

    test('rollback: the old version comes back, starts, and the failure is noted', () async {
      await staged(installer(0));
      File(p.join(stage, 'go')).writeAsStringSync('');
      final result = await run(await ended(), environment: {'PATH': failingMv()});
      expect(result.exitCode, 1);
      expect(installed(), 'app 0.0.3');
      expect(read(note), '0.0.4');
      expect(Directory(stage).existsSync(), isFalse);
      await until(() => read(launched).contains('0.0.3'));
    });

    test('a stage that lost its new version starts the old one', () async {
      await staged(installer(0));
      Directory(p.join(stage, 'incoming')).deleteSync(recursive: true);
      File(p.join(stage, 'go')).writeAsStringSync('');
      expect((await run(await ended())).exitCode, 1);
      expect(installed(), 'app 0.0.3');
      expect(read(note), '0.0.4');
      await until(() => read(launched).contains('0.0.3'));
    });
  });

  group('macos (stand-in tools)', skip: Platform.isWindows ? 'needs a POSIX shell' : false, () {
    late String bundle;
    late MacTools mac;
    setUp(() {
      bundle = p.join(parent, 'AI Agent.app');
      writeTree(bundle, macFiles('0.0.3'));
      final tools = fakeMacTools(p.join(tmp.path, 'tools'));
      mac = MacTools(
        codesign: tools['codesign']!,
        ditto: tools['ditto']!,
        plistBuddy: tools['PlistBuddy']!,
        open: tools['open']!,
      );
    });

    DesktopInstaller installer(int waitFor) => DesktopInstaller(
      platform: UpdatePlatform.macos,
      executable: p.join(bundle, 'Contents', 'MacOS', 'AI Agent'),
      supportDir: () async => tmp.path,
      temp: temp,
      environment: const {},
      mac: mac,
      waitFor: waitFor,
    );

    Future<StagedUpdate> staged(DesktopInstaller of) => of.stage(
      downloaded(
        rawZip([
          for (final e in macFiles('0.0.4').entries)
            RawEntry('AI Agent.app/${e.key}', content: e.value),
        ]),
        'ai-agent-0.0.4-macos.zip',
      ),
      version: '0.0.4',
      current: '0.0.3',
    );

    String installed() => read(p.join(bundle, 'Contents', 'Frameworks', 'App.framework', 'App'));

    Future<void> swap({void Function()? between}) async {
      final running = await app();
      final of = installer(running.pid);
      final update = await staged(of);
      between?.call();
      await of.launch(update);
      await of.commit(update);
      await quit(running);
    }

    test('the verified bundle takes the old one\'s place and is opened', () async {
      await swap();
      await until(() => read(launched).contains('0.0.4'));
      expect(installed(), '0.0.4\n');
      await until(() => !Directory(stage).existsSync());
      expect(File(note).existsSync(), isFalse);
    });

    test('GUARD: the signature is checked again at the swap', () async {
      for (final change in [
        () => File(p.join(stage, 'incoming.app', 'Contents', 'broken')).writeAsStringSync('x'),
        () =>
            File(p.join(stage, 'incoming.app', 'Contents', 'team')).writeAsStringSync('OTHERTEAM1'),
      ]) {
        if (File(launched).existsSync()) File(launched).deleteSync();
        if (File(note).existsSync()) File(note).deleteSync();
        await swap(between: change);
        await until(() => read(launched).contains('0.0.3'));
        await until(() => !Directory(stage).existsSync());
        expect(installed(), '0.0.3\n');
        expect(read(note), '0.0.4');
      }
    });

    test('rollback: the old bundle comes back and is opened', () async {
      await staged(installer(0));
      File(p.join(stage, 'go')).writeAsStringSync('');
      final result = await Process.run(
        '/bin/sh',
        [
          '-c',
          macSwapScript,
          'ai-agent-update',
          '${await ended()}',
          bundle,
          stage,
          p.join(stage, 'incoming.app'),
          'TEAM000001',
          'dev.dudko.agent',
          note,
          '0.0.4',
          mac.codesign,
          mac.open,
        ],
        environment: {'PATH': failingMv()},
      );
      expect(result.exitCode, 1);
      expect(installed(), '0.0.3\n');
      expect(read(note), '0.0.4');
      expect(read(launched), '0.0.3\n');
      expect(Directory(stage).existsSync(), isFalse);
    });
  });

  group('windows', skip: Platform.isWindows ? false : 'Windows only', () {
    late Directory builds;
    final programs = <String, List<int>>{};

    // A program that appends its version to `launched` beside its folder, built by PowerShell's
    // compiler; its product version is what the updater reads.
    setUpAll(() {
      builds = Directory.systemTemp.createTempSync('swap-build-');
      for (final version in ['0.0.3', '0.0.4']) {
        final source = File(p.join(builds.path, '$version.cs'))
          ..writeAsStringSync('''
using System.IO;
[assembly: System.Reflection.AssemblyInformationalVersion("$version")]
public class Program {
  public static void Main() {
    var here = System.AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\\\');
    File.AppendAllText(Path.Combine(Path.GetDirectoryName(here), "launched"), "$version;");
  }
}
''');
        final out = p.join(builds.path, '$version.exe');
        final built = Process.runSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            r'Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:SRC)) '
                r'-OutputAssembly $env:OUT -OutputType ConsoleApplication',
          ],
          environment: {'SRC': source.path, 'OUT': out},
        );
        expect(built.exitCode, 0, reason: '${built.stderr}');
        programs[version] = File(out).readAsBytesSync();
      }
    });
    tearDownAll(() => builds.deleteSync(recursive: true));

    late String root;
    setUp(() {
      root = p.join(parent, 'AI Agent');
      writeTree(root, windowsFiles('0.0.3'));
      File(p.join(root, 'ai_agent.exe')).writeAsBytesSync(programs['0.0.3']!);
    });

    late Process running;

    Future<(DesktopInstaller, StagedUpdate)> staged() async {
      // A process that stands for the app until the test ends it.
      running = await Process.start('powershell.exe', [
        '-NoProfile',
        '-Command',
        'Start-Sleep -Seconds 120',
      ]);
      addTearDown(running.kill);
      final of = DesktopInstaller(
        platform: UpdatePlatform.windows,
        executable: p.join(root, 'ai_agent.exe'),
        supportDir: () async => tmp.path,
        temp: temp,
        waitFor: running.pid,
      );
      final files = windowsFiles('0.0.4');
      final update = await of.stage(
        downloaded(
          rawZip([
            for (final e in files.entries)
              RawEntry(e.key, content: e.key == 'ai_agent.exe' ? programs['0.0.4'] : e.value),
          ]),
          'ai-agent-0.0.4-windows.zip',
        ),
        version: '0.0.4',
        current: '0.0.3',
      );
      return (of, update);
    }

    String installed() => read(p.join(root, 'data', 'app.so'));
    const limit = Duration(seconds: 60);

    test('after the app quits the new version is in place, running, and nothing is left', () async {
      final (of, update) = await staged();
      await of.launch(update);
      await of.commit(update);
      await quit(running);
      await until(() => read(launched).contains('0.0.4;'), limit);
      expect(installed(), '0.0.4');
      await until(() => !Directory(stage).existsSync(), limit);
      expect(File(note).existsSync(), isFalse);
    }, timeout: const Timeout(Duration(minutes: 3)));

    test('without the commit nothing changes and nothing starts', () async {
      final (of, update) = await staged();
      await of.launch(update);
      await quit(running);
      await until(() => !Directory(stage).existsSync(), limit);
      expect(installed(), '0.0.3');
      expect(File(launched).existsSync(), isFalse);
    }, timeout: const Timeout(Duration(minutes: 3)));

    test('rollback: a new version that cannot be moved leaves the old one, started', () async {
      final (of, update) = await staged();
      // Another program holds a file of the new version: its folder cannot be renamed.
      final holder = await Process.start(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          r"$f = [IO.File]::Open($env:HELD, 'Open', 'Read', 'None'); "
              r"[Console]::Out.WriteLine('held'); Start-Sleep -Seconds 60",
        ],
        environment: {'HELD': p.join(stage, 'incoming', 'data', 'app.so')},
      );
      addTearDown(() async {
        holder.kill();
        await holder.exitCode;
      });
      await holder.stdout.transform(utf8.decoder).firstWhere((out) => out.contains('held'));
      await of.launch(update);
      await of.commit(update);
      await quit(running);
      await until(() => read(launched).contains('0.0.3;'), limit);
      expect(installed(), '0.0.3');
      expect(read(note), '0.0.4');
    }, timeout: const Timeout(Duration(minutes: 3)));
  });
}

// When the app looks for a newer version and what it does with one (`lib/update/controller.dart`):
// once a day at launch and silently, by hand with the reason, a skipped version, the switch, and
// an update that waits for the person while something would be lost.

import 'dart:async';

import 'package:dudko_agent_app/distribution.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_app/update/controller.dart';
import 'package:dudko_agent_app/update/release.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'helpers/fake_updater.dart';

void main() {
  late Records records;
  late FakeUpdater updater;
  late DateTime clock;
  var busy = false;
  var dbs = 0;

  /// The version this app is.
  var current = '0.0.3';

  /// What `quit` does before the commit (a throw keeps the app running).
  Object? quitError;

  UpdateController controller() => UpdateController(
    installer: updater,
    records: records,
    currentVersion: () async => current,
    busy: () => busy,
    quit: (commit) async {
      if (quitError case final error?) throw error;
      await commit();
      updater.quit();
    },
    now: () => clock,
  );

  setUp(() async {
    records = SembastRecords.main(await databaseFactoryMemory.openDatabase('updates-${dbs++}'));
    updater = FakeUpdater();
    clock = DateTime.utc(2026, 12, 28, 9);
    busy = false;
    current = '0.0.3';
    quitError = null;
  });

  group('who is offered anything', () {
    test('a computer that did not get the app from a store; no other build', () {
      for (final platform in TargetPlatform.values) {
        final computer = const {
          TargetPlatform.macOS,
          TargetPlatform.windows,
          TargetPlatform.linux,
        }.contains(platform);
        // Under `--dart-define=STORE=true` the build is a store's whatever it is handed.
        expect(
          Distribution(store: false, platform: platform).selfUpdates,
          computer && !storeBuild,
          reason: '$platform',
        );
        expect(Distribution(store: true, platform: platform).selfUpdates, isFalse);
      }
      // The web.
      expect(const Distribution(store: false, platform: null).selfUpdates, isFalse);
      expect(const Distribution(store: true, platform: null).selfUpdates, isFalse);
    });

    test('an installer that cannot replace this run is never asked', () async {
      updater.ok = false;
      final updates = controller();
      await updates.checkAtLaunch();
      await updates.checkNow();
      await updates.update();
      expect(updater.fetches, 0);
      expect(updates.supported, isFalse);
      expect(updates.offered, isNull);
    });
  });

  group('cadence', () {
    test('a launch asks at most once a day', () async {
      await controller().checkAtLaunch();
      expect(updater.fetches, 1);
      clock = clock.add(updateCheckEvery - const Duration(minutes: 1));
      final later = controller();
      await later.checkAtLaunch();
      expect(updater.fetches, 1);
      // What the last check found is still told.
      expect(later.offered, '0.0.9');
      clock = clock.add(const Duration(minutes: 1));
      await controller().checkAtLaunch();
      expect(updater.fetches, 2);
    });

    test('a clock set back does not hold checks off for good', () async {
      await controller().checkAtLaunch();
      clock = clock.subtract(const Duration(days: 30));
      await controller().checkAtLaunch();
      expect(updater.fetches, 2);
    });

    test('a failure at launch is not told, and counts as the day\'s attempt', () async {
      updater.fetchError = const UpdateError(UpdateProblem.server, 'HTTP 404');
      final updates = controller();
      await updates.checkAtLaunch();
      expect(updates.error, isNull);
      expect(updates.offered, isNull);
      expect(updates.upToDate, isFalse);
      await controller().checkAtLaunch();
      expect(updater.fetches, 1);
    });

    test('nor is a manifest that cannot be read', () async {
      updater.manifest = '<!doctype html>';
      final updates = controller();
      await updates.checkAtLaunch();
      expect(updates.error, isNull);
      expect(updates.offered, isNull);
    });
  });

  group('by hand', () {
    test('says why it failed', () async {
      updater.fetchError = const UpdateError(UpdateProblem.network);
      final updates = controller();
      await updates.checkNow();
      expect(updates.error!.problem, UpdateProblem.network);
      expect(updates.updateFailed, isFalse);
      expect(updates.stage, UpdateStage.idle);
    });

    test('says there is nothing newer: the same, an older one, none for this system', () async {
      for (final manifest in [
        manifestOf('0.0.3'),
        manifestOf('0.0.2'),
        manifestOf('0.0.9', artifacts: const []),
      ]) {
        updater.manifest = manifest;
        final updates = controller();
        await updates.checkNow();
        expect(updates.upToDate, isTrue, reason: manifest);
        expect(updates.offered, isNull);
        expect(updates.error, isNull);
      }
    });

    test('a remembered version that this app already is, is not offered', () async {
      await controller().checkAtLaunch();
      current = '0.0.9';
      final updates = controller();
      await updates.load();
      expect(updates.offered, isNull);
    });
  });

  group('skip and the switch', () {
    test('a skipped version stays quiet; a newer one, or a check by hand, speaks', () async {
      final updates = controller();
      await updates.checkAtLaunch();
      expect(updates.offered, '0.0.9');
      await updates.skip();
      expect(updates.offered, isNull);

      clock = clock.add(const Duration(days: 2));
      final next = controller();
      await next.checkAtLaunch();
      expect(next.offered, isNull);

      clock = clock.add(const Duration(days: 2));
      updater.latest = '0.0.10';
      final newer = controller();
      await newer.checkAtLaunch();
      expect(newer.offered, '0.0.10');
      await newer.skip();
      await newer.checkNow();
      expect(newer.offered, '0.0.10');
    });

    test('off: a launch asks nothing and nothing is offered; on again forgets the skip', () async {
      final updates = controller();
      await updates.checkAtLaunch();
      await updates.skip();
      await updates.setChecks(false);
      clock = clock.add(const Duration(days: 9));
      final off = controller();
      await off.checkAtLaunch();
      expect(off.checks, isFalse);
      expect(off.offered, isNull);
      expect(updater.fetches, 1);
      // By hand it still asks.
      await off.checkNow();
      expect(updater.fetches, 2);
      expect(off.offered, '0.0.9');
      await off.setChecks(true);
      expect(off.checks, isTrue);
      expect(off.offered, '0.0.9');
    });
  });

  group('update', () {
    test('reads the manifest again, downloads, stages, hands over and quits', () async {
      final updates = controller();
      await updates.checkAtLaunch();
      final progress = <double?>[];
      updates.addListener(() => progress.add(updates.progress));
      updater.latest = '0.0.11';
      await updates.update();
      expect(updater.done, [
        'download ai-agent-0.0.11-linux.tar.gz',
        'stage 0.0.11 over 0.0.3',
        'launch',
        'commit',
        'quit',
      ]);
      expect(progress, containsAll([0.0, 0.5, 1.0]));
      expect(updates.stage, UpdateStage.restarting);
    });

    test('a second press while it works does nothing', () async {
      final updates = controller();
      await updates.checkAtLaunch();
      updater.hold = Completer<void>();
      final first = updates.update();
      await pumpEventQueue();
      await updates.update();
      await updates.checkNow();
      await updates.skip();
      updater.hold!.complete();
      await first;
      expect(updater.done.where((d) => d.startsWith('download')), hasLength(1));
      expect(updater.fetches, 2);
    });

    test('GUARD: a failure at any step leaves the app running and says why', () async {
      for (final (arrange, problem, done) in <(void Function(), UpdateProblem, List<String>)>[
        (
          () => updater.preflightError = const UpdateError(UpdateProblem.notWritable),
          UpdateProblem.notWritable,
          [],
        ),
        (
          () => updater.downloadError = const UpdateError(UpdateProblem.digest),
          UpdateProblem.digest,
          ['download ai-agent-0.0.9-linux.tar.gz'],
        ),
        (
          () => updater.launchError = const UpdateError(UpdateProblem.helper),
          UpdateProblem.helper,
          ['download ai-agent-0.0.9-linux.tar.gz', 'stage 0.0.9 over 0.0.3', 'discard'],
        ),
        (
          () => quitError = StateError('the chat cannot be saved'),
          UpdateProblem.unknown,
          ['download ai-agent-0.0.9-linux.tar.gz', 'stage 0.0.9 over 0.0.3', 'launch', 'discard'],
        ),
      ]) {
        updater = FakeUpdater();
        quitError = null;
        clock = clock.add(const Duration(days: 2));
        final updates = controller();
        await updates.checkAtLaunch();
        arrange();
        await updates.update();
        expect(updates.error!.problem, problem);
        expect(updates.updateFailed, isTrue);
        expect(updates.stage, UpdateStage.idle);
        expect(updater.done, done);
        expect(updates.offered, '0.0.9', reason: 'it can be tried again');
        updates.dismiss();
        expect(updates.error, isNull);
      }
    });

    test('a release that was withdrawn meanwhile is not installed', () async {
      final updates = controller();
      await updates.checkAtLaunch();
      updater.latest = '0.0.3';
      await updates.update();
      expect(updates.error!.problem, UpdateProblem.noBuild);
      expect(updates.offered, isNull);
      expect(updater.done, isEmpty);
    });

    test('waits while something would be lost, and goes when the person says so', () async {
      final updates = controller();
      await updates.checkAtLaunch();
      busy = true;
      await updates.update();
      expect(updates.stage, UpdateStage.waiting);
      expect(updater.done, isNot(contains('launch')));
      // Still busy: still waiting.
      await updates.restart();
      expect(updates.stage, UpdateStage.waiting);
      busy = false;
      expect(updates.stage, UpdateStage.waiting, reason: 'nothing restarts by itself');
      await updates.restart();
      expect(updater.done.sublist(updater.done.length - 3), ['launch', 'commit', 'quit']);
    });

    test('cancel drops what was prepared', () async {
      final updates = controller();
      await updates.checkAtLaunch();
      busy = true;
      await updates.update();
      await updates.cancel();
      expect(updates.stage, UpdateStage.idle);
      expect(updater.done.last, 'discard');
      busy = false;
      await updates.restart();
      expect(updater.done, isNot(contains('launch')));
      expect(updates.offered, '0.0.9');
    });

    test('the version that could not be installed is told once', () async {
      updater.failed = '0.0.9';
      final updates = controller();
      await updates.checkAtLaunch();
      expect(updates.failedVersion, '0.0.9');
      updates.dismiss();
      expect(updates.failedVersion, isNull);
      final next = controller();
      await next.load();
      expect(next.failedVersion, isNull);
    });
  });
}

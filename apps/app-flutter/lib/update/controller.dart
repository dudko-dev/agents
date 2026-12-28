// When the app looks for a newer version, what it remembers of it, and the steps of an update.
//
// - At launch at most once a day, when checks are on; a failure then is not told (a person who
//   asked for nothing hears nothing of a server that is away).
// - By hand from Settings, where a failure says why.
// - "Skip this version" hides that one version; a check by hand, or turning the checks back on,
//   brings it back.
// - Update: the manifest is read again (never a remembered one), the build downloaded, verified,
//   unpacked and verified again; then the app waits while something of the person's would be lost,
//   hands over to the helper and quits.

import 'dart:async';

import 'package:flutter/foundation.dart';

import '../storage/records.dart';
import 'installer.dart';
import 'release.dart';

enum UpdateStage {
  idle,
  checking,
  downloading,

  /// Checking and unpacking what was downloaded.
  preparing,

  /// Ready, and waiting: a run is going, or something is typed and not sent.
  waiting,
  restarting,
}

/// The record of the settings' store this is kept in.
const updateRecordKey = 'update';

/// How often a launch asks.
const updateCheckEvery = Duration(hours: 24);

class UpdateController extends ChangeNotifier {
  UpdateController({
    required this.installer,
    required this.records,
    required this.currentVersion,
    required this.busy,
    required this.quit,
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final UpdateInstaller installer;
  final Records records;
  final Future<String> Function() currentVersion;

  /// Whether quitting now would lose something.
  final bool Function() busy;

  /// Saves, calls `commit`, closes and ends the app. A throw before `commit` keeps the app running.
  final Future<void> Function(Future<void> Function() commit) quit;
  final DateTime Function() _now;

  var _available = false;
  var _checks = true;
  String? _skipped;
  String? _offered;
  DateTime? _checkedAt;
  String? _current;
  var _stage = UpdateStage.idle;
  double? _progress;
  UpdateError? _error;
  var _updateFailed = false;
  var _upToDate = false;
  String? _failedVersion;
  StagedUpdate? _staged;
  var _disposed = false;
  Future<void>? _loading;

  /// Whether this run can update itself at all (nothing is shown when it cannot).
  bool get supported => _available;
  bool get checks => _checks;
  UpdateStage get stage => _stage;

  /// Of the download, 0..1.
  double? get progress => _progress;

  /// Why the last check by hand, or the last update, did not happen.
  UpdateError? get error => _error;

  /// [error] is the last update's (said in the banner too), not a check's.
  bool get updateFailed => _error != null && _updateFailed;

  /// A check by hand just found nothing newer.
  bool get upToDate => _upToDate;
  DateTime? get checkedAt => _checkedAt;

  /// The version the helper could not install last time (the app is the old one).
  String? get failedVersion => _failedVersion;

  /// A step of an update or a check is under way.
  bool get working => _stage != UpdateStage.idle && _stage != UpdateStage.waiting;

  /// The newer version to tell the person about, or null.
  String? get offered {
    final version = _offered;
    final current = _current;
    if (!_available || version == null || current == null || version == _skipped) return null;
    return isNewerVersion(version, current) ? version : null;
  }

  @override
  void notifyListeners() {
    if (!_disposed) super.notifyListeners();
  }

  /// Reads what is remembered and clears what an interrupted update left.
  Future<void> load() => _loading ??= _load();

  Future<void> _load() async {
    if (!await installer.available()) return;
    _current = await currentVersion();
    final record = await records.get(updateRecordKey);
    if (record is Map) {
      _checks = record['checks'] != false;
      _skipped = record['skipped'] is String ? record['skipped'] as String : null;
      _offered = _checks && record['offered'] is String ? record['offered'] as String : null;
      _checkedAt = DateTime.tryParse('${record['checkedAt']}');
    }
    await installer.sweep();
    _failedVersion = await installer.takeFailedVersion();
    _available = true;
    notifyListeners();
  }

  Future<void> _save() => records.put(updateRecordKey, {
    'checks': _checks,
    'skipped': ?_skipped,
    'offered': ?_offered,
    'checkedAt': ?_checkedAt?.toUtc().toIso8601String(),
  });

  /// The launch's check: at most one attempt a day, and silent.
  Future<void> checkAtLaunch() async {
    try {
      await load();
    } catch (e) {
      // Nothing about updates may stand in the way of the app.
      debugPrint('updates: $e');
      return;
    }
    if (!_available || !_checks || working) return;
    final last = _checkedAt;
    final now = _now();
    // A time in the future (a clock that was set back) is not trusted to hold checks off.
    if (last != null && !now.isBefore(last) && now.difference(last) < updateCheckEvery) return;
    await _check(byHand: false);
  }

  /// "Check for updates": says what it found, or why it could not.
  Future<void> checkNow() async {
    await load();
    if (!_available || working || _stage == UpdateStage.waiting) return;
    await _check(byHand: true);
  }

  Future<void> _check({required bool byHand}) async {
    _checkedAt = _now();
    _error = null;
    _upToDate = false;
    if (byHand) {
      _stage = UpdateStage.checking;
      _failedVersion = null;
      notifyListeners();
    }
    try {
      // The attempt counts, whatever it finds: a server that is down is not asked at each launch.
      await _save();
      final release = await _newerRelease();
      _offered = release?.version;
      if (byHand) {
        _skipped = null;
        _upToDate = release == null;
      }
    } on UpdateError catch (e) {
      if (byHand) _error = e;
    } catch (e) {
      if (byHand) _error = UpdateError(UpdateProblem.unknown, '$e');
    }
    _updateFailed = false;
    if (byHand) _stage = UpdateStage.idle;
    await _save();
    notifyListeners();
  }

  /// The published release when it is newer than this app and has a build for it.
  Future<Release?> _newerRelease() async {
    final release = parseRelease(await installer.fetchManifest());
    if (!isNewerVersion(release.version, _current!)) return null;
    return release.artifactFor(installer.platform) == null ? null : release;
  }

  Future<void> skip() async {
    final version = offered;
    if (version == null || working || _stage == UpdateStage.waiting) return;
    _skipped = version;
    _error = null;
    notifyListeners();
    await _save();
  }

  Future<void> setChecks(bool value) async {
    await load();
    if (value == _checks) return;
    _checks = value;
    if (value) {
      _skipped = null;
    } else {
      _offered = null;
      _upToDate = false;
    }
    notifyListeners();
    await _save();
  }

  /// Closes what the banner says of a failure.
  void dismiss() {
    _error = null;
    _failedVersion = null;
    notifyListeners();
  }

  /// Download, verify, unpack, and restart into the new version.
  Future<void> update() async {
    if (!_available || working || _stage == UpdateStage.waiting || offered == null) return;
    _error = null;
    _failedVersion = null;
    _upToDate = false;
    _progress = 0;
    _stage = UpdateStage.downloading;
    notifyListeners();
    try {
      await installer.preflight();
      final release = await _newerRelease();
      if (release == null) {
        _offered = null;
        throw const UpdateError(UpdateProblem.noBuild);
      }
      _offered = release.version;
      final artifact = release.artifactFor(installer.platform)!;
      final archive = await installer.download(
        artifact,
        onProgress: (received) {
          final now = received / artifact.bytes;
          // A hundred steps are enough to draw.
          if (now - (_progress ?? 0) < 0.01 && received != artifact.bytes) return;
          _progress = now;
          notifyListeners();
        },
      );
      _progress = null;
      _stage = UpdateStage.preparing;
      notifyListeners();
      _staged = await installer.stage(archive, version: release.version, current: _current!);
      await restart();
    } on UpdateError catch (e) {
      _fail(e);
    } catch (e) {
      _fail(UpdateError(UpdateProblem.unknown, '$e'));
    }
  }

  void _fail(UpdateError error) {
    _error = error;
    _updateFailed = true;
    _stage = UpdateStage.idle;
    _progress = null;
    notifyListeners();
  }

  /// Hand over to the helper and quit - unless something would be lost: then wait for the person.
  Future<void> restart() async {
    final staged = _staged;
    if (staged == null || _stage == UpdateStage.restarting) return;
    if (busy()) {
      _stage = UpdateStage.waiting;
      notifyListeners();
      return;
    }
    _stage = UpdateStage.restarting;
    notifyListeners();
    var committed = false;
    try {
      await installer.launch(staged);
      await quit(() async {
        await installer.commit(staged);
        committed = true;
      });
    } catch (e) {
      if (committed) return;
      _staged = null;
      await installer.discard(staged);
      _fail(e is UpdateError ? e : UpdateError(UpdateProblem.unknown, '$e'));
    }
  }

  /// Not now: the prepared version is removed (it would be downloaded again).
  Future<void> cancel() async {
    final staged = _staged;
    if (staged == null || _stage != UpdateStage.waiting) return;
    _staged = null;
    _stage = UpdateStage.idle;
    notifyListeners();
    await installer.discard(staged);
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}

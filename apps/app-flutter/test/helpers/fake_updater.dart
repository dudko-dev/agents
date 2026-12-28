// An updater the tests can steer: what the server says, what fails, and what was done.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_app/update/installer.dart';
import 'package:dudko_agent_app/update/release.dart';

/// A manifest of [version] with a build of every platform, as the site serves it.
String manifestOf(String version, {List<Map<String, Object?>>? artifacts}) => jsonEncode({
  'version': version,
  'released': '2026-12-28T10:00:00Z',
  'artifacts':
      artifacts ??
      [
        for (final platform in UpdatePlatform.values)
          {
            'name': platform.artifactName(version),
            'url': '/builds/$version/${platform.artifactName(version)}',
            'sha256': 'a' * 64,
            'bytes': 1000,
          },
      ],
});

class _Staged implements StagedUpdate {
  const _Staged(this.version);
  @override
  final String version;
}

class FakeUpdater implements UpdateInstaller {
  FakeUpdater({this.platform = UpdatePlatform.linux, this.latest = '0.0.9', this.ok = true});

  @override
  final UpdatePlatform platform;

  /// The version the server publishes.
  String latest;
  bool ok;

  /// The manifest's text, when not [latest]'s.
  String? manifest;
  UpdateError? fetchError;
  UpdateError? preflightError;
  UpdateError? downloadError;
  UpdateError? launchError;

  /// Holds the download until completed.
  Completer<void>? hold;
  String? failed;

  /// What was done, in order.
  final done = <String>[];
  var fetches = 0;

  @override
  Future<bool> available() async => ok;

  @override
  Future<String> fetchManifest() async {
    fetches++;
    if (fetchError case final error?) throw error;
    return manifest ?? manifestOf(latest);
  }

  @override
  Future<void> preflight() async {
    if (preflightError case final error?) throw error;
  }

  @override
  Future<String> download(ReleaseArtifact artifact, {void Function(int)? onProgress}) async {
    done.add('download ${artifact.name}');
    onProgress?.call(artifact.bytes ~/ 2);
    await hold?.future;
    if (downloadError case final error?) throw error;
    onProgress?.call(artifact.bytes);
    return '/nowhere/${artifact.name}';
  }

  @override
  Future<StagedUpdate> stage(
    String archive, {
    required String version,
    required String current,
  }) async {
    done.add('stage $version over $current');
    return _Staged(version);
  }

  @override
  Future<void> launch(StagedUpdate update) async {
    if (launchError case final error?) throw error;
    done.add('launch');
  }

  @override
  Future<void> commit(StagedUpdate update) async => done.add('commit');

  @override
  Future<void> discard(StagedUpdate update) async => done.add('discard');

  @override
  Future<void> sweep() async {}

  @override
  Future<String?> takeFailedVersion() async {
    final version = failed;
    failed = null;
    return version;
  }

  @override
  void quit() => done.add('quit');
}

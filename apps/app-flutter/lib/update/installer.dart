// What the updater needs of the machine it runs on. The io implementation is `installer_io.dart`;
// the web has none (`installer_stub.dart`): the web app is the page that was deployed.

import 'release.dart';

/// A new version unpacked beside the app and checked, waiting for the app to quit.
abstract interface class StagedUpdate {
  String get version;
}

abstract interface class UpdateInstaller {
  UpdatePlatform get platform;

  /// Whether this run can replace itself at all: a release bundle of the app, not a debug build or
  /// a test binary, not a sandboxed or unsigned macOS build. False: nothing is ever offered.
  Future<bool> available();

  /// The manifest's text, from [updateOrigin] only. Throws [UpdateError].
  Future<String> fetchManifest();

  /// Refuses what would fail anyway, before anything is downloaded (a folder that cannot be
  /// written). Throws [UpdateError].
  Future<void> preflight();

  /// Fetches [artifact] into a new temporary folder and checks its size and SHA-256. The path of
  /// the file. Throws [UpdateError]; nothing is left behind.
  Future<String> download(ReleaseArtifact artifact, {void Function(int received)? onProgress});

  /// Unpacks the downloaded file beside the app and checks what is in it. The download is removed
  /// either way. Throws [UpdateError]; nothing is left behind.
  Future<StagedUpdate> stage(String archive, {required String version, required String current});

  /// Starts the detached helper that swaps the app once it has quit, and waits until it has said
  /// it is there. It swaps nothing until [commit].
  Future<void> launch(StagedUpdate update);

  /// Tells the launched helper to swap once the app has quit. Without this it changes nothing.
  Future<void> commit(StagedUpdate update);

  /// Removes a staged update that is not going to be installed.
  Future<void> discard(StagedUpdate update);

  /// Removes what an interrupted update left beside the app and in the temporary folder.
  Future<void> sweep();

  /// The version the helper could not install before it started the old app again (said once).
  Future<String?> takeFailedVersion();

  /// Ends the app, after [commit]: the helper swaps once it has gone.
  void quit();
}

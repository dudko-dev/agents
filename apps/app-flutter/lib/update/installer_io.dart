// The updater of the computers the site's builds run on. An update is executable code, so it is
// held to this before anything of the running app is touched:
//
// - it comes from the pinned origin over HTTPS, every redirect included;
// - it is exactly as large as the manifest says, and its SHA-256 is the manifest's;
// - its archive holds nothing that would land outside the folder it is unpacked into;
// - it is the version that was offered, and newer than the one running;
// - on macOS it passes `codesign --verify` and carries this app's own Team ID - checked here and
//   again by the helper, at the moment of the swap.
//
// Any doubt ends it with the app as it was. There is no "install anyway".
//
// The new version is unpacked into `.ai-agent-update` beside the app (the same disk, so that the
// swap is two renames); `scripts.dart` swaps once the app has quit.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import 'archive_io.dart';
import 'installer.dart';
import 'release.dart';
import 'scripts.dart';

/// The updater of this run, or null: a phone, or not a release build.
UpdateInstaller? platformUpdateInstaller() {
  if (!kReleaseMode) return null;
  final platform = Platform.isMacOS
      ? UpdatePlatform.macos
      : Platform.isWindows
      ? UpdatePlatform.windows
      : Platform.isLinux
      ? UpdatePlatform.linux
      : null;
  if (platform == null) return null;
  return DesktopInstaller(
    platform: platform,
    executable: Platform.resolvedExecutable,
    supportDir: () async => (await getApplicationSupportDirectory()).path,
  );
}

/// The folder beside the app that an update is prepared in.
const stageName = '.ai-agent-update';
const _marker = '.dudko-agent-update';
const _scriptName = 'swap.ps1';
const _stageEntries = {
  _marker,
  _scriptName,
  'incoming',
  'incoming.app',
  'previous',
  'unpack',
  'ready',
  'go',
};
const _downloadPrefix = 'ai-agent-update-';
const _failedNote = 'update-failed.txt';

/// The macOS tools, so that the tests can stand others in.
class MacTools {
  const MacTools({
    this.codesign = '/usr/bin/codesign',
    this.ditto = '/usr/bin/ditto',
    this.plistBuddy = '/usr/libexec/PlistBuddy',
    this.open = '/usr/bin/open',
  });
  final String codesign;
  final String ditto;
  final String plistBuddy;
  final String open;
}

// ── fetching ──────────────────────────────────────────────────────────────────

const _connectTimeout = Duration(seconds: 20);
const _stallTimeout = Duration(seconds: 60);

/// GET [url], following redirects by hand: each one must stay on the origin.
Future<http.StreamedResponse> getOnOrigin(http.Client client, Uri url) async {
  var at = sameOrigin(url.toString());
  for (var hop = 0; hop < 6; hop++) {
    final request = http.Request('GET', at)
      ..followRedirects = false
      ..headers['accept-encoding'] = 'identity';
    final response = await client.send(request).timeout(_connectTimeout);
    final status = response.statusCode;
    if (status == 200) return response;
    unawaited(response.stream.listen(null).cancel());
    final location = response.headers['location'];
    if (!const {301, 302, 303, 307, 308}.contains(status) || location == null) {
      throw UpdateError(UpdateProblem.server, 'HTTP $status');
    }
    at = sameOrigin(location, base: at);
  }
  throw const UpdateError(UpdateProblem.server, 'too many redirects');
}

/// Runs [work], turning what the network and the disk throw into an [UpdateError].
Future<T> _guarded<T>(Future<T> Function() work) async {
  try {
    return await work();
  } on UpdateError {
    rethrow;
  } on FileSystemException catch (e) {
    throw UpdateError(UpdateProblem.unknown, e.osError?.message ?? e.message);
  } on ProcessException catch (e) {
    throw UpdateError(UpdateProblem.unknown, '${e.executable}: ${e.message}');
  } on SocketException catch (e) {
    throw UpdateError(UpdateProblem.network, e.osError?.message ?? e.message);
  } on TimeoutException {
    throw const UpdateError(UpdateProblem.network, 'timed out');
  } on http.ClientException catch (e) {
    throw UpdateError(UpdateProblem.network, e.message);
  } on TlsException catch (e) {
    throw UpdateError(UpdateProblem.network, e.message);
  } on HttpException catch (e) {
    throw UpdateError(UpdateProblem.network, e.message);
  }
}

class _DigestSink implements Sink<Digest> {
  Digest? value;
  @override
  void add(Digest data) => value = data;
  @override
  void close() {}
}

// ── the installed app ─────────────────────────────────────────────────────────

/// What an update replaces - the bundle's folder, or the `.app` - or null when [executable] is not
/// inside a release bundle of the app.
String? installRoot(UpdatePlatform platform, String executable) {
  final dir = p.dirname(executable);
  bool file(String root, String path) => File(p.join(root, path)).existsSync();
  bool folder(String root, String path) => Directory(p.join(root, path)).existsSync();
  switch (platform) {
    case UpdatePlatform.macos:
      final contents = p.dirname(dir);
      final app = p.dirname(contents);
      final shaped =
          p.basename(dir) == 'MacOS' &&
          p.basename(contents) == 'Contents' &&
          app.endsWith('.app') &&
          folder(app, 'Contents/Frameworks/FlutterMacOS.framework') &&
          folder(app, 'Contents/Frameworks/App.framework');
      return shaped ? app : null;
    case UpdatePlatform.linux:
      final shaped =
          folder(dir, 'data/flutter_assets') &&
          file(dir, 'lib/libflutter_linux_gtk.so') &&
          file(dir, 'lib/libapp.so');
      return shaped ? dir : null;
    case UpdatePlatform.windows:
      final shaped =
          folder(dir, 'data/flutter_assets') &&
          file(dir, 'flutter_windows.dll') &&
          file(dir, 'data/app.so');
      return shaped ? dir : null;
  }
}

const _ignored = {'.ds_store', '.directory', 'desktop.ini', 'thumbs.db'};

/// Written by the updater into each build it installs: the names of that build's entries, so that
/// the next update judges the folder by what was put there - a file a later release drops does
/// not stand in its way.
const installedRecord = 'data/.ai-agent-installed.json';

/// What the Linux download holds beside the Flutter bundle's own files.
const _linuxExtras = {'data/app_icon.png', 'dev.dudko.agent.desktop', 'dev.dudko.agent.png'};

/// The names in a build's folder: those at its root, and those in `data/` as `data/<name>`.
Set<String> _entries(String dir) {
  Set<String> names(String of) => {
    if (Directory(of).existsSync())
      for (final e in Directory(of).listSync(followLinks: false)) p.basename(e.path),
  };
  return {...names(dir), for (final name in names(p.join(dir, 'data'))) 'data/$name'};
}

/// What [installedRecord] in [root] lists, or nothing (a build downloaded by hand has none).
Set<String> _recorded(String root) {
  try {
    final file = File(p.join(root, installedRecord));
    if (!file.existsSync() || file.lengthSync() > 64 * 1024) return const {};
    final names = jsonDecode(file.readAsStringSync());
    return names is List ? {...names.whereType<String>()} : const {};
  } on FileSystemException {
    return const {};
  } on FormatException {
    return const {};
  }
}

/// What is in the app's folder [root] that is not the app's: the swap moves the whole folder away
/// and deletes it, so a folder that also holds a person's files (a build unpacked straight into
/// Downloads) is never swapped. The app's are the Flutter bundle's own files, what the updater
/// recorded when it installed this build ([installedRecord]) and what the new one, [incoming],
/// holds.
List<String> foreignEntries(
  String root, {
  required UpdatePlatform platform,
  required String executableName,
  String? incoming,
}) {
  if (platform == UpdatePlatform.macos) return const [];
  final windows = platform == UpdatePlatform.windows;
  String key(String name) => windows ? name.toLowerCase() : name;
  final own = {
    for (final name in [
      executableName,
      'data',
      'data/flutter_assets',
      'data/icudtl.dat',
      'data/app.so',
      installedRecord,
      if (!windows) 'lib',
      if (!windows) ..._linuxExtras,
      ..._recorded(root),
      if (incoming != null) ..._entries(incoming),
    ])
      key(name),
  };
  return [
    for (final name in _entries(root))
      if (!own.contains(key(name)) &&
          !_ignored.contains(p.url.basename(name).toLowerCase()) &&
          !(windows && !name.contains('/') && name.toLowerCase().endsWith('.dll')))
        name,
  ]..sort();
}

bool _writable(String dir) {
  try {
    Directory(dir).createTempSync('.ai-agent-probe-').deleteSync();
    return true;
  } on FileSystemException {
    return false;
  }
}

/// Whether [stage] is a folder this updater made (and may delete).
bool _isStage(String stage) {
  if (FileSystemEntity.typeSync(stage, followLinks: false) != FileSystemEntityType.directory) {
    return false;
  }
  if (File(p.join(stage, _marker)).existsSync()) return true;
  // A removal that stopped half way may have taken the marker first.
  return Directory(
    stage,
  ).listSync(followLinks: false).every((e) => _stageEntries.contains(p.basename(e.path)));
}

void _deleteQuietly(String path) {
  try {
    final dir = Directory(path);
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  } on FileSystemException {
    // Left for the next launch's sweep.
  }
}

// ── the installer ─────────────────────────────────────────────────────────────

class _Staged implements StagedUpdate {
  const _Staged(this.version, this.stage, this.incoming);
  @override
  final String version;
  final String stage;
  final String incoming;
}

Future<void> _extractWindows(String archive, String into) =>
    Isolate.run(() => extractZip(archive, into, ArchiveRules.windows));

Future<List<String>> _extractLinux(String archive, String into) =>
    Isolate.run(() => extractTarGz(archive, into));

Future<void> _checkMac(String archive) => Isolate.run(() => checkZip(archive, ArchiveRules.macos));

/// Starts the Windows helper in a PowerShell of its own, which outlives the app. The script is
/// read from a file and run as a block, so that no execution policy and no character in a path
/// stands in the way; `cmd /c start` gives it a console of its own (a detached PowerShell without
/// one may not start at all).
Future<void> startWindowsHelper(Map<String, String> environment) async {
  final windows = Platform.environment['SystemRoot'] ?? r'C:\Windows';
  await Process.start(
    '$windows\\System32\\cmd.exe',
    [
      '/d',
      '/c',
      'start',
      'AI Agent update',
      '/min',
      '$windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-Command',
      r'& ([ScriptBlock]::Create([IO.File]::ReadAllText($env:DDA_UPDATE_SCRIPT)))',
    ],
    environment: environment,
    workingDirectory: Directory.systemTemp.path,
    mode: ProcessStartMode.detached,
  );
}

class DesktopInstaller implements UpdateInstaller {
  DesktopInstaller({
    required this.platform,
    required this.executable,
    required this.supportDir,
    http.Client Function()? client,
    Directory? temp,
    Map<String, String>? environment,
    this.mac = const MacTools(),
    int? waitFor,
    this.helperTimeout = const Duration(seconds: 30),
    DateTime Function()? now,
  }) : _client = client ?? http.Client.new,
       _temp = temp ?? Directory.systemTemp,
       _environment = environment ?? Platform.environment,
       _waitFor = waitFor ?? pid,
       _now = now ?? DateTime.now;

  @override
  final UpdatePlatform platform;
  final String executable;

  /// Where the helper leaves its note.
  final Future<String> Function() supportDir;
  final http.Client Function() _client;
  final Directory _temp;
  final Map<String, String> _environment;
  final MacTools mac;

  /// The process the helper waits for: this one.
  final int _waitFor;
  final Duration helperTimeout;
  final DateTime Function() _now;

  String? get _root => installRoot(platform, executable);
  String get _executableName => p.basename(executable);
  String _stageOf(String root) => p.join(p.dirname(root), stageName);

  String _requireRoot() =>
      _root ?? (throw const UpdateError(UpdateProblem.unknown, 'not an installed app'));

  @override
  Future<bool> available() async {
    final root = _root;
    if (root == null) return false;
    if (platform != UpdatePlatform.macos) return true;
    // A sandboxed app cannot replace itself; an unsigned one has nothing to compare an update to.
    if (_environment.containsKey('APP_SANDBOX_CONTAINER_ID')) return false;
    try {
      return await _teamId(root) != null;
    } on ProcessException {
      return false;
    }
  }

  @override
  Future<String> fetchManifest() => _guarded(() async {
    final client = _client();
    try {
      final response = await getOnOrigin(client, updateOrigin.resolve(updateManifestPath));
      final bytes = <int>[];
      await for (final chunk in response.stream.timeout(_stallTimeout)) {
        bytes.addAll(chunk);
        if (bytes.length > maxManifestBytes) {
          throw const UpdateError(UpdateProblem.manifest, 'too large');
        }
      }
      try {
        return utf8.decode(bytes);
      } on FormatException {
        throw const UpdateError(UpdateProblem.manifest);
      }
    } finally {
      client.close();
    }
  });

  @override
  Future<void> preflight() => _guarded(() async {
    final root = _requireRoot();
    // macOS runs a downloaded app that was never moved from a read-only, random place.
    if (platform == UpdatePlatform.macos && root.contains('/AppTranslocation/')) {
      throw const UpdateError(UpdateProblem.translocated);
    }
    for (final dir in [p.dirname(root), if (platform != UpdatePlatform.macos) root]) {
      if (!_writable(dir)) throw UpdateError(UpdateProblem.notWritable, dir);
    }
    // The person's own files in the folder are looked for once the new version is unpacked
    // (`stage`): only then is it known which names the app's builds have.
    final stage = _stageOf(root);
    if (FileSystemEntity.typeSync(stage, followLinks: false) != FileSystemEntityType.notFound &&
        !_isStage(stage)) {
      throw UpdateError(UpdateProblem.foreignFiles, stage);
    }
  });

  void _refuseForeign(String root, String incoming) {
    final foreign = foreignEntries(
      root,
      platform: platform,
      executableName: _executableName,
      incoming: incoming,
    );
    if (foreign.isNotEmpty) {
      throw UpdateError(UpdateProblem.foreignFiles, foreign.take(3).join(', '));
    }
  }

  @override
  Future<String> download(ReleaseArtifact artifact, {void Function(int received)? onProgress}) =>
      _guarded(() async {
        final url = sameOrigin(artifact.url);
        final dir = _temp.createTempSync(_downloadPrefix);
        final client = _client();
        var kept = false;
        try {
          final response = await getOnOrigin(client, url);
          final declared = response.contentLength;
          if (declared != null && declared != artifact.bytes) {
            throw const UpdateError(UpdateProblem.size);
          }
          final file = File(p.join(dir.path, artifact.name));
          final digest = _DigestSink();
          final hash = sha256.startChunkedConversion(digest);
          final out = file.openSync(mode: FileMode.write);
          var received = 0;
          try {
            await for (final chunk in response.stream.timeout(_stallTimeout)) {
              received += chunk.length;
              if (received > artifact.bytes) throw const UpdateError(UpdateProblem.size);
              hash.add(chunk);
              out.writeFromSync(chunk);
              onProgress?.call(received);
            }
          } finally {
            out.closeSync();
          }
          if (received != artifact.bytes) throw const UpdateError(UpdateProblem.size);
          hash.close();
          if (digest.value.toString() != artifact.sha256) {
            throw const UpdateError(UpdateProblem.digest);
          }
          kept = true;
          return file.path;
        } finally {
          client.close();
          if (!kept) _deleteQuietly(dir.path);
        }
      });

  @override
  Future<StagedUpdate> stage(String archive, {required String version, required String current}) =>
      _guarded(() async {
        String? stage;
        var kept = false;
        try {
          if (!isNewerVersion(version, current)) throw const UpdateError(UpdateProblem.version);
          final root = _requireRoot();
          stage = _stageOf(root);
          if (FileSystemEntity.typeSync(stage, followLinks: false) !=
              FileSystemEntityType.notFound) {
            if (!_isStage(stage)) {
              final path = stage;
              stage = null;
              throw UpdateError(UpdateProblem.foreignFiles, path);
            }
            Directory(stage).deleteSync(recursive: true);
          }
          Directory(stage).createSync();
          File(p.join(stage, _marker)).writeAsStringSync(version);
          final incoming = await _unpack(archive, stage);
          final found = await _versionOf(incoming);
          if (found == null || !isSameVersion(found, version) || !isNewerVersion(found, current)) {
            throw UpdateError(UpdateProblem.version, found);
          }
          _refuseForeign(root, incoming);
          if (platform != UpdatePlatform.macos) _record(incoming);
          kept = true;
          return _Staged(version, stage, incoming);
        } finally {
          if (!kept && stage != null) _deleteQuietly(stage);
          // The download has been used, or never will be.
          final dir = p.dirname(archive);
          if (p.basename(dir).startsWith(_downloadPrefix)) _deleteQuietly(dir);
        }
      });

  /// Writes [installedRecord] into the new version. Never into a macOS bundle: it is signed.
  void _record(String incoming) => File(
    p.join(incoming, installedRecord),
  ).writeAsStringSync(jsonEncode(_entries(incoming).toList()..sort()));

  /// The new version unpacked into [stage]: the folder (or `.app`) that will take the old one's
  /// place, its signature verified on macOS.
  Future<String> _unpack(String archive, String stage) async {
    final String incoming;
    switch (platform) {
      case UpdatePlatform.windows:
        incoming = p.join(stage, 'incoming');
        Directory(incoming).createSync();
        await _extractWindows(archive, incoming);
      case UpdatePlatform.linux:
        incoming = p.join(stage, 'incoming');
        Directory(incoming).createSync();
        final executables = await _extractLinux(archive, incoming);
        final run = p.join(incoming, _executableName);
        await _makeExecutable([...executables, if (File(run).existsSync()) run]);
      case UpdatePlatform.macos:
        await _checkMac(archive);
        final unpacked = p.join(stage, 'unpack');
        Directory(unpacked).createSync();
        final ditto = await Process.run(mac.ditto, ['-x', '-k', archive, unpacked]);
        if (ditto.exitCode != 0) throw UpdateError(UpdateProblem.archive, '${ditto.stderr}'.trim());
        checkTree(unpacked);
        final entries = [
          for (final e in Directory(unpacked).listSync(followLinks: false))
            if (p.basename(e.path) != '__MACOSX') e,
        ];
        if (entries.length != 1 || entries.single is! Directory) {
          throw const UpdateError(UpdateProblem.archive, 'not one app');
        }
        if (!entries.single.path.endsWith('.app')) {
          throw const UpdateError(UpdateProblem.archive, 'not one app');
        }
        incoming = p.join(stage, 'incoming.app');
        (entries.single as Directory).renameSync(incoming);
    }
    // The same shape as what is installed, its program in the same place.
    final program = platform == UpdatePlatform.macos
        ? p.join(incoming, 'Contents', 'MacOS', _executableName)
        : p.join(incoming, _executableName);
    if (!File(program).existsSync() || installRoot(platform, program) == null) {
      throw const UpdateError(UpdateProblem.archive, 'not a build of this app');
    }
    if (platform == UpdatePlatform.macos) await _verifySignature(incoming);
    return incoming;
  }

  Future<void> _makeExecutable(List<String> files) async {
    for (var i = 0; i < files.length; i += 100) {
      final batch = files.sublist(i, i + 100 < files.length ? i + 100 : files.length);
      final chmod = await Process.run('chmod', ['u+x,go+x', ...batch]);
      if (chmod.exitCode != 0) {
        throw UpdateError(UpdateProblem.unknown, '${chmod.stderr}'.trim());
      }
    }
  }

  Future<String?> _versionOf(String incoming) async {
    switch (platform) {
      case UpdatePlatform.linux:
        final file = File(p.join(incoming, 'data', 'flutter_assets', 'version.json'));
        if (!file.existsSync() || file.lengthSync() > 64 * 1024) return null;
        try {
          final json = jsonDecode(file.readAsStringSync());
          return json is Map && json['version'] is String ? json['version'] as String : null;
        } on FormatException {
          return null;
        }
      case UpdatePlatform.macos:
        return _plist(incoming, 'CFBundleShortVersionString');
      case UpdatePlatform.windows:
        final windows = _environment['SystemRoot'] ?? r'C:\Windows';
        final read = await Process.run(
          '$windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            r'(Get-Item -LiteralPath $env:DDA_UPDATE_EXE).VersionInfo.ProductVersion',
          ],
          environment: {'DDA_UPDATE_EXE': p.join(incoming, _executableName)},
        );
        final version = '${read.stdout}'.trim();
        return read.exitCode == 0 && version.isNotEmpty ? version : null;
    }
  }

  // ── macOS signature ─────────────────────────────────────────────────────────

  Future<String?> _plist(String app, String key) async {
    final read = await Process.run(mac.plistBuddy, [
      '-c',
      'Print :$key',
      p.join(app, 'Contents', 'Info.plist'),
    ]);
    final value = '${read.stdout}'.trim();
    return read.exitCode == 0 && value.isNotEmpty ? value : null;
  }

  /// The Team ID [app] is signed with, or null (unsigned, or signed ad hoc).
  Future<String?> _teamId(String app) async {
    final shown = await Process.run(mac.codesign, ['-dv', app]);
    if (shown.exitCode != 0) return null;
    return RegExp(
      r'^TeamIdentifier=([A-Z0-9]{10})$',
      multiLine: true,
    ).firstMatch('${shown.stderr}')?[1];
  }

  /// This app's Team ID and bundle identifier: what an update must be signed with.
  Future<({String team, String identifier})> _signer() async {
    final root = _requireRoot();
    final team = await _teamId(root);
    final identifier = await _plist(root, 'CFBundleIdentifier');
    if (team == null || identifier == null || !RegExp(r'^[A-Za-z0-9.-]+$').hasMatch(identifier)) {
      throw const UpdateError(UpdateProblem.signature, 'the running app is not signed');
    }
    return (team: team, identifier: identifier);
  }

  Future<void> _verifySignature(String incoming) async {
    final signer = await _signer();
    final verified = await Process.run(mac.codesign, [
      '--verify',
      '--deep',
      '--strict',
      '-R=anchor apple generic and certificate leaf[subject.OU] = "${signer.team}" '
          'and identifier "${signer.identifier}"',
      incoming,
    ]);
    if (verified.exitCode != 0) {
      throw UpdateError(UpdateProblem.signature, '${verified.stderr}'.trim());
    }
    if (await _teamId(incoming) != signer.team) {
      throw const UpdateError(UpdateProblem.signature, 'signed by someone else');
    }
  }

  // ── the swap ────────────────────────────────────────────────────────────────

  @override
  Future<void> launch(StagedUpdate update) => _guarded(() async {
    final staged = update as _Staged;
    final root = _requireRoot();
    final ready = File(p.join(staged.stage, 'ready'));
    for (final name in ['ready', 'go']) {
      final file = File(p.join(staged.stage, name));
      if (file.existsSync()) file.deleteSync();
    }
    final result = p.join(await supportDir(), _failedNote);
    switch (platform) {
      case UpdatePlatform.linux:
        await _startSh(linuxSwapScript, [
          '$_waitFor',
          root,
          staged.stage,
          staged.incoming,
          p.join(root, _executableName),
          result,
          staged.version,
        ]);
      case UpdatePlatform.macos:
        final signer = await _signer();
        await _startSh(macSwapScript, [
          '$_waitFor',
          root,
          staged.stage,
          staged.incoming,
          signer.team,
          signer.identifier,
          result,
          staged.version,
          mac.codesign,
          mac.open,
        ]);
      case UpdatePlatform.windows:
        final script = File(p.join(staged.stage, _scriptName))
          ..writeAsStringSync(windowsSwapScript);
        await startWindowsHelper({
          'DDA_UPDATE_SCRIPT': script.path,
          'DDA_UPDATE_PID': '$_waitFor',
          'DDA_UPDATE_ROOT': root,
          'DDA_UPDATE_STAGE': staged.stage,
          'DDA_UPDATE_INCOMING': staged.incoming,
          'DDA_UPDATE_EXE': p.join(root, _executableName),
          'DDA_UPDATE_RESULT': result,
          'DDA_UPDATE_VERSION': staged.version,
        });
    }
    // A helper that could not start must not be found out after the app has quit.
    final deadline = DateTime.now().add(helperTimeout);
    while (!ready.existsSync()) {
      if (DateTime.now().isAfter(deadline)) {
        _deleteQuietly(staged.stage);
        throw const UpdateError(UpdateProblem.helper);
      }
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
  });

  Future<void> _startSh(String script, List<String> arguments) => Process.start(
    '/bin/sh',
    ['-c', script, 'ai-agent-update', ...arguments],
    workingDirectory: '/',
    // Its own session: it outlives the app.
    mode: ProcessStartMode.detached,
  );

  @override
  Future<void> commit(StagedUpdate update) => _guarded(() async {
    File(p.join((update as _Staged).stage, 'go')).writeAsStringSync('');
  });

  @override
  Future<void> discard(StagedUpdate update) async => _deleteQuietly((update as _Staged).stage);

  @override
  Future<void> sweep() async {
    bool olderThan(String path, Duration age) =>
        _now().difference(FileStat.statSync(path).modified) > age;
    try {
      final root = _root;
      if (root != null) {
        final stage = _stageOf(root);
        // A helper that is still at work finished its stage long before this.
        if (_isStage(stage) && olderThan(stage, const Duration(minutes: 10))) {
          _deleteQuietly(stage);
        }
      }
      for (final e in _temp.listSync(followLinks: false)) {
        if (e is Directory &&
            p.basename(e.path).startsWith(_downloadPrefix) &&
            olderThan(e.path, const Duration(hours: 6))) {
          _deleteQuietly(e.path);
        }
      }
    } on FileSystemException {
      // The temporary folder of another account, a disk that went away: nothing to clean.
    }
  }

  @override
  void quit() => exit(0);

  @override
  Future<String?> takeFailedVersion() async {
    try {
      final note = File(p.join(await supportDir(), _failedNote));
      if (!note.existsSync()) return null;
      final version = note.lengthSync() <= 64 ? note.readAsStringSync().trim() : '';
      note.deleteSync();
      return Version.tryParse(version) == null ? null : version;
    } on FileSystemException {
      return null;
    }
  }
}

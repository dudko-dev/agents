// The release the site publishes for the builds downloaded from it (`GET /api/version`), and the
// rules an update is held to before a byte of it is used. Pure Dart: nothing here reads a file or
// the network, so `test/update_release_test.dart` holds every rule directly.
//
//   {"version":"0.0.4","released":"<ISO>","artifacts":[
//     {"name":"ai-agent-0.0.4-linux.tar.gz","url":"/builds/0.0.4/ai-agent-0.0.4-linux.tar.gz",
//      "sha256":"<64 hex>","bytes":123}]}
//
// The manifest is data from a server. What it may do is name a version and the digests and sizes of
// files on the SAME origin; it cannot point anywhere else, offer an older version, or leave a
// digest or a size out.

import 'dart:convert';

/// Where the manifest and every download come from. Pinned in the build: no setting, start-up
/// option, link or stored record changes it.
final Uri updateOrigin = Uri.parse('https://agent.dudko.dev');

/// The manifest's address on [updateOrigin].
const updateManifestPath = '/api/version';

/// The largest manifest read.
const maxManifestBytes = 256 * 1024;

/// The largest download an entry may declare.
const maxArtifactBytes = 2 * 1024 * 1024 * 1024;

/// The builds that replace themselves.
enum UpdatePlatform {
  macos('macos', 'zip'),
  windows('windows', 'zip'),
  linux('linux', 'tar.gz');

  const UpdatePlatform(this.token, this.extension);

  /// The platform in an artifact's name.
  final String token;
  final String extension;

  /// The one name this platform's build of [version] has.
  String artifactName(String version) => 'ai-agent-$version-$token.$extension';
}

/// Why an update did not happen. Each has words of its own (`fl.update.err.*`).
enum UpdateProblem {
  network,
  server,
  manifest,
  noBuild,
  offSite,
  size,
  digest,
  archive,
  signature,
  version,
  notWritable,
  foreignFiles,
  translocated,
  helper,
  unknown,
}

/// An update that was refused. Nothing of the running app has changed when one is thrown.
class UpdateError implements Exception {
  const UpdateError(this.problem, [this.detail]);
  final UpdateProblem problem;

  /// A technical word about it (a status code, a tool's message), not translated.
  final String? detail;

  @override
  String toString() => detail == null ? 'UpdateError(${problem.name})' : '${problem.name}: $detail';
}

/// One downloadable file of a release, as the manifest says it.
class ReleaseArtifact {
  const ReleaseArtifact({
    required this.name,
    required this.url,
    required this.sha256,
    required this.bytes,
  });

  final String name;

  /// As written: resolved and judged by [sameOrigin] at the moment it is fetched.
  final String url;

  /// Lowercase hex.
  final String sha256;
  final int bytes;
}

/// A published release.
class Release {
  const Release({required this.version, required this.artifacts, this.released});

  final String version;
  final DateTime? released;
  final List<Map<String, Object?>> artifacts;

  /// The build for [platform], or null when this release has none. The name is matched whole (a
  /// manifest that gained or lost a file never hands back another one). An entry of that name
  /// without a usable digest or size is refused, not skipped.
  ReleaseArtifact? artifactFor(UpdatePlatform platform) {
    final wanted = platform.artifactName(version);
    final found = [
      for (final a in artifacts)
        if (a['name'] == wanted) a,
    ];
    if (found.isEmpty) return null;
    if (found.length > 1) {
      throw const UpdateError(UpdateProblem.manifest, 'a build is listed twice');
    }
    final url = found.single['url'];
    final digest = found.single['sha256'];
    final bytes = found.single['bytes'];
    if (url is! String || url.isEmpty) {
      throw const UpdateError(UpdateProblem.manifest, 'a build has no address');
    }
    if (digest is! String || !_hex64.hasMatch(digest)) {
      throw const UpdateError(UpdateProblem.manifest, 'a build has no checksum');
    }
    if (bytes is! int || bytes <= 0 || bytes > maxArtifactBytes) {
      throw const UpdateError(UpdateProblem.manifest, 'a build has no usable size');
    }
    return ReleaseArtifact(name: wanted, url: url, sha256: digest.toLowerCase(), bytes: bytes);
  }
}

final _hex64 = RegExp(r'^[0-9a-fA-F]{64}$');

/// The manifest of [body]; throws [UpdateProblem.manifest] when it is not one.
Release parseRelease(String body) {
  const bad = UpdateError(UpdateProblem.manifest);
  if (body.length > maxManifestBytes) throw bad;
  final Object? json;
  try {
    json = jsonDecode(body);
  } on FormatException {
    throw bad;
  }
  if (json is! Map) throw bad;
  final version = json['version'];
  if (version is! String || Version.tryParse(version) == null) throw bad;
  final artifacts = json['artifacts'];
  if (artifacts is! List || artifacts.length > 64) throw bad;
  final released = json['released'];
  return Release(
    version: version,
    released: released is String ? DateTime.tryParse(released) : null,
    artifacts: [
      for (final a in artifacts)
        if (a is Map) a.cast<String, Object?>(),
    ],
  );
}

/// [reference] resolved against [base], refused unless it is https on [updateOrigin]'s host and
/// port, with no user in it. Every address fetched passes here, each redirect's too.
Uri sameOrigin(String reference, {Uri? base}) {
  final Uri url;
  try {
    url = (base ?? updateOrigin).resolve(reference);
  } on FormatException {
    throw const UpdateError(UpdateProblem.offSite);
  }
  if (url.scheme != 'https' ||
      url.host != updateOrigin.host ||
      url.port != updateOrigin.port ||
      url.userInfo.isNotEmpty) {
    throw UpdateError(UpdateProblem.offSite, url.host);
  }
  return url;
}

// ── versions ──────────────────────────────────────────────────────────────────

/// `major.minor.patch`, with an optional `-prerelease`; `+build` is read and ignored.
class Version implements Comparable<Version> {
  const Version._(this.core, this.pre);
  final List<int> core;
  final List<String> pre;

  static final _shape = RegExp(
    r'^([0-9]{1,9})\.([0-9]{1,9})\.([0-9]{1,9})'
    r'(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$',
  );

  static Version? tryParse(String text) {
    if (text.length > 64) return null;
    final m = _shape.firstMatch(text);
    if (m == null) return null;
    return Version._([for (var i = 1; i <= 3; i++) int.parse(m[i]!)], m[4]?.split('.') ?? const []);
  }

  /// Semantic versioning's precedence.
  @override
  int compareTo(Version other) {
    for (var i = 0; i < 3; i++) {
      if (core[i] != other.core[i]) return core[i].compareTo(other.core[i]);
    }
    // "1.0.0-rc.1" comes before "1.0.0".
    if (pre.isEmpty || other.pre.isEmpty) {
      return pre.isEmpty == other.pre.isEmpty ? 0 : (pre.isEmpty ? 1 : -1);
    }
    for (var i = 0; i < pre.length && i < other.pre.length; i++) {
      final a = int.tryParse(pre[i]);
      final b = int.tryParse(other.pre[i]);
      final order = a != null && b != null
          ? a.compareTo(b)
          : a != null
          ? -1
          : b != null
          ? 1
          : pre[i].compareTo(other.pre[i]);
      if (order != 0) return order;
    }
    return pre.length.compareTo(other.pre.length);
  }
}

/// Whether [candidate] is newer than [current]. A version that cannot be read is never newer.
bool isNewerVersion(String candidate, String current) {
  final a = Version.tryParse(candidate);
  final b = Version.tryParse(current);
  return a != null && b != null && a.compareTo(b) > 0;
}

/// Whether two texts name the same version (`0.0.4` and `0.0.4+22` do).
bool isSameVersion(String a, String b) {
  final x = Version.tryParse(a);
  final y = Version.tryParse(b);
  return x != null && y != null && x.compareTo(y) == 0;
}

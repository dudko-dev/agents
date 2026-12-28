// Made-up builds of the app for the updater's tests: the files a release bundle is told by, a
// program that is a shell script (it says in `launched` which version ran), the archives of them
// (tar.gz written header by header, so that a test can write what `tar` would not) and the
// stand-ins for the macOS tools.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:path/path.dart' as p;

/// The program of a fake build: writes its version into `launched` beside its folder.
String fakeProgram(String marker) =>
    '#!/bin/sh\n'
    'here=\$(dirname "\$0")\n'
    'cat "\$here/$marker" >> "\$here/../launched"\n';

/// A Linux bundle's files, name to content (null: a folder).
Map<String, String> linuxFiles(String version) => {
  'ai_agent': fakeProgram('data/flutter_assets/version.json'),
  'data/icudtl.dat': 'icu',
  'data/app_icon.png': 'png',
  'data/flutter_assets/version.json': jsonEncode({'app_name': 'ai_agent', 'version': version}),
  'lib/libflutter_linux_gtk.so': 'engine',
  'lib/libapp.so': 'app $version',
  'dev.dudko.agent.desktop': '[Desktop Entry]\nName=AI Agent\n',
  'dev.dudko.agent.png': 'png',
};

/// Writes [files] under [root].
void writeTree(String root, Map<String, String> files) {
  for (final MapEntry(key: name, value: content) in files.entries) {
    File(p.join(root, name))
      ..parent.createSync(recursive: true)
      ..writeAsStringSync(content);
  }
}

/// A Linux build installed in [root]; its program's path.
String installLinux(String root, String version) {
  writeTree(root, linuxFiles(version));
  Process.runSync('chmod', ['755', p.join(root, 'ai_agent')]);
  return p.join(root, 'ai_agent');
}

/// One member of a tar archive.
class TarEntry {
  const TarEntry(this.name, {this.content = '', this.type = '0', this.link = '', this.mode = 420});
  final String name;
  final String content;
  final String type;
  final String link;
  final int mode;
}

List<int> _header(TarEntry e, int size) {
  final block = Uint8List(512);
  void put(int at, int length, String text) {
    final bytes = utf8.encode(text);
    block.setRange(at, at + (bytes.length < length ? bytes.length : length), bytes);
  }

  String octal(int value, int width) => value.toRadixString(8).padLeft(width - 1, '0');
  put(0, 100, e.name);
  put(100, 8, octal(e.mode, 8));
  put(108, 8, octal(0, 8));
  put(116, 8, octal(0, 8));
  put(124, 12, octal(size, 12));
  put(136, 12, octal(0, 12));
  put(156, 1, e.type);
  put(157, 100, e.link);
  put(257, 6, 'ustar');
  put(263, 2, '00');
  block.fillRange(148, 156, 32);
  put(148, 8, '${octal(block.fold(0, (a, b) => a + b), 7)}\x00 ');
  return block;
}

/// A `.tar.gz` of [entries] as they are.
List<int> tarGz(List<TarEntry> entries) {
  final out = BytesBuilder();
  for (final e in entries) {
    final content = utf8.encode(e.content);
    out
      ..add(_header(e, content.length))
      ..add(content)
      ..add(Uint8List((512 - content.length % 512) % 512));
  }
  out.add(Uint8List(1024));
  return gzip.encode(out.takeBytes());
}

/// The archive of a Linux build of [version], as the release packs it.
List<int> linuxArchive(String version, {Map<String, String>? files}) => tarGz([
  for (final MapEntry(key: name, value: content) in (files ?? linuxFiles(version)).entries)
    TarEntry(name, content: content, mode: name == 'ai_agent' ? 493 : 420),
]);

/// A Windows bundle's files.
Map<String, String> windowsFiles(String version) => {
  'ai_agent.exe': 'MZ $version',
  'flutter_windows.dll': 'engine',
  'plugin.dll': 'plugin',
  'data/icudtl.dat': 'icu',
  'data/app.so': version,
  'data/flutter_assets/AssetManifest.bin': 'assets',
};

String _plist(String version) =>
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<plist version="1.0">\n<dict>\n'
    '\t<key>CFBundleIdentifier</key>\n\t<string>dev.dudko.agent</string>\n'
    '\t<key>CFBundleShortVersionString</key>\n\t<string>$version</string>\n'
    '</dict>\n</plist>\n';

/// A macOS bundle's files, under `AI Agent.app/`. `Contents/team` is what the fake `codesign`
/// reads the signature from (none: unsigned).
Map<String, String> macFiles(String version, {String? team = 'TEAM000001'}) => {
  'Contents/Info.plist': _plist(version),
  'Contents/MacOS/AI Agent': 'program $version',
  'Contents/Frameworks/App.framework/App': '$version\n',
  'Contents/Frameworks/FlutterMacOS.framework/FlutterMacOS': 'engine',
  'Contents/team': ?team,
};

/// The stand-ins for `codesign`, `ditto`, `PlistBuddy` and `open` as shell scripts in [dir].
/// `codesign` fails a bundle that has `Contents/broken`, and a requirement that names another
/// team; `open` writes the opened app's version into `launched` beside it.
Map<String, String> fakeMacTools(String dir) {
  final scripts = {
    'codesign': r'''
for app; do :; done
team=$(cat "$app/Contents/team" 2>/dev/null)
case "$1" in
  -dv)
    echo "Identifier=dev.dudko.agent" >&2
    echo "TeamIdentifier=${team:-not set}" >&2 ;;
  --verify)
    [ -n "$team" ] && [ ! -f "$app/Contents/broken" ] || exit 1
    for arg; do
      case "$arg" in
        -R=*) case "$arg" in *"subject.OU] = \"$team\""*) ;; *) exit 3 ;; esac ;;
      esac
    done ;;
esac
''',
    'ditto': r'''
exec unzip -q "$3" -d "$4"
''',
    'PlistBuddy': r'''
key=${2#Print :}
sed -n "/<key>$key<\/key>/{n;s/.*<string>\(.*\)<\/string>.*/\1/p;}" "$3"
''',
    'open': r'''
cat "$2/Contents/Frameworks/App.framework/App" >> "$(dirname "$2")/launched"
''',
  };
  Directory(dir).createSync(recursive: true);
  return {
    for (final MapEntry(key: name, value: body) in scripts.entries)
      name: () {
        final path = p.join(dir, name);
        File(path).writeAsStringSync('#!/bin/sh\n$body');
        Process.runSync('chmod', ['755', path]);
        return path;
      }(),
  };
}

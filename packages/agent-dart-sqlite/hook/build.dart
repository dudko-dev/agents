// The build hook: compiles this package's C file (src/dudko_sqlite.c), which includes SQLite's
// official amalgamation (third_party/sqlite, public domain, unmodified), into one dynamic library
// with the host's C compiler - clang or gcc on Linux, Android and Apple, MSVC on Windows. Nothing
// is downloaded: the sources are in the package. What SQLite is compiled with (no extension
// loading, temporary storage in memory, no mmap, no URIs) is set at the top of the C file.

import 'package:code_assets/code_assets.dart';
import 'package:hooks/hooks.dart';
import 'package:logging/logging.dart';
import 'package:native_toolchain_c/native_toolchain_c.dart';

void main(List<String> args) async {
  await build(args, (input, output) async {
    if (!input.config.buildCodeAssets) return;
    final windows = input.config.code.targetOS == OS.windows;
    final builder = CBuilder.library(
      name: 'dudko_agent_sqlite',
      assetName: 'src/native.dart',
      // One translation unit: SQLite's symbols stay inside the library, only `dsq_*` is exported.
      sources: ['src/dudko_sqlite.c'],
      includes: ['third_party/sqlite'],
      defines: {if (windows) 'WIN32_LEAN_AND_MEAN': null},
      flags: windows
          ? ['/wd4996', '/wd4244', '/wd4267', '/O2']
          : ['-fvisibility=hidden', '-O2', '-w'],
      libraries: [if (!windows) 'm'],
    );
    await builder.run(
      input: input,
      output: output,
      logger: Logger('')
        ..level = Level.WARNING
        // ignore: avoid_print
        ..onRecord.listen((record) => print(record.message)),
    );
  });
}

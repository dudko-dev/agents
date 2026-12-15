// The build hook: compiles QuickJS (third_party/quickjs-ng, MIT) and this package's own C file
// (src/dudko_quickjs.c) into one dynamic library with the host's C compiler - clang or gcc on
// Linux, Android and Apple, MSVC on Windows. Nothing is downloaded: the sources are in the package.
// Not compiled, on purpose: quickjs-libc.c (std / os - files, processes, sockets).

import 'package:code_assets/code_assets.dart';
import 'package:hooks/hooks.dart';
import 'package:logging/logging.dart';
import 'package:native_toolchain_c/native_toolchain_c.dart';

const _quickjs = 'third_party/quickjs-ng';

void main(List<String> args) async {
  await build(args, (input, output) async {
    if (!input.config.buildCodeAssets) return;
    final windows = input.config.code.targetOS == OS.windows;
    final builder = CBuilder.library(
      name: 'dudko_agent_quickjs',
      assetName: 'src/native.dart',
      sources: [
        '$_quickjs/quickjs.c',
        '$_quickjs/libregexp.c',
        '$_quickjs/libunicode.c',
        '$_quickjs/dtoa.c',
        'src/dudko_quickjs.c',
      ],
      includes: [_quickjs],
      std: 'c11',
      defines: {
        '_GNU_SOURCE': null,
        if (windows) ...{'WIN32_LEAN_AND_MEAN': null, '_WIN32_WINNT': '0x0601'},
      },
      // QuickJS's own build flags (its CMakeLists.txt): chars are unsigned, and on MSVC the C11
      // atomics are behind a switch.
      flags: windows
          ? ['/J', '/experimental:c11atomics', '/wd4996', '/wd4244', '/wd4267']
          : ['-funsigned-char', '-fvisibility=hidden', '-w'],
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

// Files pasted into the page (`flutter test --platform chrome test/web`): the document's `paste`
// event carrying files, as the React composer reads it - taken only when the composer wants it
// (its default prevented then), a paste of text never touched, a file over every bound not read.

@TestOn('browser')
library;

import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show PickedFile;
import 'package:dudko_agent_flutter/src/composer/paste_web.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

web.ClipboardEvent pasteOf({List<web.File> files = const [], String? text}) {
  final data = web.DataTransfer();
  for (final f in files) {
    data.items.add(f);
  }
  if (text != null) data.setData('text/plain', text);
  return web.ClipboardEvent(
    'paste',
    web.ClipboardEventInit(clipboardData: data, cancelable: true, bubbles: true),
  );
}

web.File fileOf(String name, String type, List<int> bytes) =>
    web.File(<JSAny>[Uint8List.fromList(bytes).toJS].toJS, name, web.FilePropertyBag(type: type));

void main() {
  late web.HTMLDivElement target;
  setUp(() => target = web.document.createElement('div') as web.HTMLDivElement);

  test('files pasted while the composer wants them: taken, read, the default prevented', () async {
    final got = Completer<List<PickedFile>>();
    final stop = listenForPastedFiles(
      wants: () => true,
      onFiles: got.complete,
      readCap: 1000,
      target: target,
    );
    addTearDown(stop);
    final e = pasteOf(
      files: [
        fileOf('image.png', 'image/png', [0x89, 0x50, 0x4e, 0x47]),
        fileOf('', 'image/jpeg', [0xff, 0xd8, 0xff]),
        fileOf('big.bin', 'application/octet-stream', List.filled(2000, 1)),
      ],
    );
    target.dispatchEvent(e);
    expect(e.defaultPrevented, isTrue);
    final files = await got.future;
    expect(files[0].name, 'image.png');
    expect(files[0].mediaType, 'image/png');
    expect(files[0].bytes, [0x89, 0x50, 0x4e, 0x47]);
    expect(files[1].name, matches(RegExp(r'^pasted-.*\.jpg$')));
    expect(files[2].size, 2000);
    expect(files[2].bytes, isEmpty);
  });

  test('a paste of text, or one the composer does not want, is left alone', () async {
    var heard = 0;
    var wanted = true;
    final stop = listenForPastedFiles(
      wants: () => wanted,
      onFiles: (_) => heard += 1,
      readCap: 1000,
      target: target,
    );
    final text = pasteOf(text: 'hello');
    target.dispatchEvent(text);
    expect(text.defaultPrevented, isFalse);
    wanted = false;
    final notWanted = pasteOf(
      files: [
        fileOf('a.png', 'image/png', [1]),
      ],
    );
    target.dispatchEvent(notWanted);
    expect(notWanted.defaultPrevented, isFalse);
    stop();
    wanted = true;
    final afterStop = pasteOf(
      files: [
        fileOf('a.png', 'image/png', [1]),
      ],
    );
    target.dispatchEvent(afterStop);
    expect(afterStop.defaultPrevented, isFalse);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(heard, 0);
  });
}

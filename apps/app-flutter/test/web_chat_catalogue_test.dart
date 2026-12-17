// The Dart port of the web app's device-chat catalogue rules (`lib/device_chat/catalogue.dart`)
// held to the app's own answers: test/fixtures/web_chat_fit.json, written by
// tool/gen_device_chat.mjs from apps/app/src/device-chat (its `--check` is in flutter:gen-check).

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_app/device_chat/catalogue.dart';
import 'package:flutter_test/flutter_test.dart';

const _fits = {
  'ok': WebChatFit.ok,
  'f16': WebChatFit.f16,
  'memory': WebChatFit.memory,
  'unknown-memory': WebChatFit.unknownMemory,
  'small-window': WebChatFit.smallWindow,
  'window-memory': WebChatFit.windowMemory,
};

Map<String, Object?> _window(WebChatWindow w) => {
  'kind': w.kind,
  if (w.window != null) 'window': w.window,
  if (w.vram != null) 'vram': w.vram,
  if (w.maxWindow != null) 'maxWindow': w.maxWindow,
  if (w.affordable != null) 'affordable': w.affordable,
};

Map<String, Object?> _row(WebChatRow r) => {
  'id': r.record.id,
  'fit': _fits.entries.firstWhere((e) => e.value == r.fit).key,
  'window': _window(r.window),
  'math32': r.math32,
};

void main() {
  final fixture =
      jsonDecode(File('test/fixtures/web_chat_fit.json').readAsStringSync())
          as Map<String, Object?>;
  final kept = {for (final id in fixture['kept']! as List) id as String};

  test('the catalogue: the short list is about 4B and up, each pick in both builds', () {
    expect(webChatModels, isNotEmpty);
    expect(webChatShortlist, hasLength(6));
    for (final p in webChatShortlist) {
      expect(webChatRecordOf(p.f16)?.f16, isTrue, reason: p.key);
      expect(webChatRecordOf(p.f32)?.f16, isFalse, reason: p.key);
    }
    expect(webChatDownloadHosts, ['huggingface.co', 'raw.githubusercontent.com']);
    for (final r in webChatModels) {
      expect(Uri.parse(r.repo).host, 'huggingface.co', reason: r.id);
      expect(Uri.parse(r.lib).host, 'raw.githubusercontent.com', reason: r.id);
    }
  });

  for (final g in fixture['gpus']! as List) {
    g as Map<String, Object?>;
    final raw = g['gpu']! as Map<String, Object?>;
    final gpu = WebGpuInfo(
      f16: raw['f16']! as bool,
      maxBufferSize: raw['maxBufferSize']! as int,
      memoryMB: raw['memoryMB'] as num?,
    );
    group('as the app answers - ${g['name']}', () {
      test('the short list', () {
        expect(shortlistRows(gpu).map(_row).toList(), g['shortlist']);
      });
      test('the other models', () {
        expect(otherRows(gpu).map(_row).toList(), g['others']);
        expect(otherRows(gpu, kept).map((r) => r.record.id).toList(), g['othersKept']);
      });
      test('deviceChatFit', () {
        for (final e in (g['fits']! as Map<String, Object?>).entries) {
          expect(deviceChatFit(e.key, gpu), _fits[e.value], reason: e.key);
        }
        expect(deviceChatFit('not-a-model', gpu), isNull);
      });
    });
  }

  test('allowedWindow as the app answers', () {
    for (final a in fixture['allowed']! as List) {
      a as Map<String, Object?>;
      final r = webChatRecordOf(a['id']! as String)!;
      expect(allowedWindow(r, a['asked']), a['window'], reason: '${a['id']} ${a['asked']}');
    }
  });
}

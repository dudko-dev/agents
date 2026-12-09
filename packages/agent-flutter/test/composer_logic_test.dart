// The composer's pure logic (lib/src/composer/) against the TypeScript: every case of
// test/generated/composer_cases.json (written by tool/gen_composer_fixtures.mjs from agent-web-ui's
// `composer.ts` / `image-resize.ts` and the app's `model-search.ts`) is run through the Dart port
// with the same arguments, and the answers compared. The generator's --check is a test too.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/src/composer/composer_logic.dart';
import 'package:dudko_agent_flutter/src/composer/image_resize.dart';
import 'package:dudko_agent_flutter/src/composer/model_search.dart';
import 'package:flutter_test/flutter_test.dart';

typedef J = Map<String, Object?>;

ComposerAttachment attachment(J a) => ComposerAttachment(
  id: a['id'] as String?,
  name: a['name']! as String,
  mediaType: a['mediaType']! as String,
  kind: a['kind'] as String?,
  size: a['bytes'] as int?,
  text: a['text'] as String?,
  path: a['path'] as String?,
  converted: a['converted'] == true,
);

AttachmentBounds bounds(J b) => AttachmentBounds(
  maxBytes: b['maxBytes']! as int,
  maxSourceBytes: b['maxSourceBytes']! as int,
  imageMaxSourcePixels: b['imageMaxSourcePixels']! as int,
  maxImages: b['maxImages']! as int,
  maxTotalBytes: b['maxTotalBytes']! as int,
);

PickerModel model(Object? m) {
  final j = m! as J;
  return PickerModel(
    provider: j['provider']! as String,
    providerLabel: j['providerLabel']! as String,
    id: j['id']! as String,
    label: j['label']! as String,
  );
}

List<ModelChoice> choices(Object? l) => [
  for (final c in l! as List) (provider: (c as J)['provider']! as String, id: c['id']! as String),
];

List<Object?> choicesOut(List<ModelChoice> l) => [
  for (final c in l) {'provider': c.provider, 'id': c.id},
];

Object? rowOut(PickerRow r) => r.isHead
    ? {'head': true, 'key': r.key, 'label': r.label, 'special': r.special}
    : {
        'head': false,
        'key': r.key,
        'id': r.item!.id,
        'provider': r.item!.provider,
        'group': r.group,
      };

Future<Object?> run(String fn, List<Object?> a) async {
  switch (fn) {
    case 'parseSlash':
      final r = parseSlash(a[0]! as String);
      return r == null ? null : {'name': r.name, 'args': r.args};
    case 'steerIntent':
      final o = a[0]! as J;
      return steerIntent(
        raw: o['raw']! as String,
        busy: o['busy']! as bool,
        steering: o['steering']! as bool,
        hasAttachments: o['hasAttachments']! as bool,
      );
    case 'notReadyIntent':
      final o = a[0]! as J;
      return notReadyIntent(
        status: o['status']! as String,
        ready: o['ready']! as bool,
        disabled: o['disabled']! as bool,
        hasContent: o['hasContent']! as bool,
      );
    case 'notReadyReason':
      final o = a[0]! as J;
      return notReadyReason(status: o['status']! as String, disabled: o['disabled']! as bool);
    case 'waitingSendStep':
      final o = a[0]! as J;
      return waitingSendStep(
        status: o['status']! as String,
        ready: o['ready']! as bool,
        disabled: o['disabled']! as bool,
      );
    case 'commandNeedsText':
      final o = a[0]! as J;
      return commandNeedsText(kind: o['kind'] as String?, args: o['args'] as String?);
    case 'commandPickAction':
      final o = a[0]! as J;
      return commandPickAction(kind: o['kind'] as String?, args: o['args'] as String?);
    case 'commandSubmitIntent':
      final o = a[0]! as J;
      final c = o['command'] as J?;
      return commandSubmitIntent(
        hasCommand: c != null,
        kind: c?['kind'] as String?,
        argsRule: c?['args'] as String?,
        args: o['args']! as String,
        hasAttachments: o['hasAttachments']! as bool,
      );
    case 'commandNeedsTextNotice':
      final c = a[0]! as J;
      return commandNeedsTextNotice(
        name: c['name']! as String,
        description: c['description']! as String,
        argsHint: c['argsHint'] as String?,
        commandNeedsTextLabel: (n) => 'Type your text after /$n, then press Enter.',
      );
    case 'commandExampleTitle':
      return commandExampleTitle(a[0]! as String);
    case 'commandWithExample':
      return commandWithExample(a[0]! as String, a[1]! as String);
    case 'filterCommands':
      final list = [for (final c in a[0]! as List) c as J];
      return filterCommands(
        list,
        a[1]! as String,
        name: (c) => c['name']! as String,
        description: (c) => c['description']! as String,
      ).map((c) => c['name']).toList();
    case 'attachmentKindOf':
      return attachmentKindOf(a[0]! as String, a[1]! as String);
    case 'lineCountOf':
      return lineCountOf(a[0]! as String);
    case 'textExcerpt':
      return textExcerpt(a[0]! as String, a[1]! as num).toJson();
    case 'excerptNote':
      final e = a[0]! as J;
      return excerptNote(
        TextExcerpt(
          text: e['text']! as String,
          lastLine: e['lastLine']! as int,
          lineWhole: e['lineWhole']! as bool,
          totalLines: e['totalLines']! as int,
        ),
        a[1]! as int,
        a[2]! as String,
      );
    case 'withAttachments':
      final o = a[2]! as J;
      return withAttachments(
        a[0]! as String,
        [for (final f in a[1]! as List) attachment(f as J)],
        excerptChars: o['excerptChars'] as int?,
        readTool: (o['readTool'] as String?) ?? 'fs_read',
      );
    case 'attachmentTransformOf':
      final o = a[0]! as J;
      final d = o['imageMaxDimension'];
      return attachmentTransformOf(
        kind: o['kind']! as String,
        mediaType: o['mediaType']! as String,
        imageMaxDimension: d is int ? d : null,
        converts: o['converts']! as bool,
      );
    case 'attachmentOverLimit':
      final f = a[0]! as J;
      final r = attachmentOverLimit(
        bytes: f['bytes']! as int,
        pixels: f['pixels'] as int?,
        stage: a[1]! as String,
        transform: a[2]! as String,
        bounds: bounds(a[3]! as J),
      );
      return r == null ? null : {'bound': r.bound, 'limit': r.limit};
    case 'messageOverLimit':
      ({String kind, int bytes}) item(Object? x) =>
          (kind: (x! as J)['kind']! as String, bytes: (x as J)['bytes']! as int);
      return messageOverLimit(
        [for (final x in a[0]! as List) item(x)],
        item(a[1]),
        bounds: bounds(a[2]! as J),
      );
    case 'attachmentLabel':
      return attachmentLabel(a[0]! as String, [for (final n in a[1]! as List) n as String]);
    case 'attachmentRefusal':
      final c = a[1] as J?;
      return attachmentRefusal(
        a[0]! as String,
        c == null
            ? null
            : (images: c['images'] as bool?, pdf: c['pdf'] as bool?, files: c['files'] as bool?),
        a[2]! as bool,
      );
    case 'menuSections':
      final opts = [for (final o in a[0]! as List) o as J];
      return [
        for (final s in menuSections(opts, (o) => o['section'] as String?))
          {'section': s.section, 'ids': s.options.map((o) => o['id']).toList()},
      ];
    case 'menuKeyTarget':
      return menuKeyTarget(a[0]! as String, a[1]! as int, a[2]! as int);
    case 'formatElapsed':
      return formatElapsed(a[0]! as num);
    case 'formatClock':
      return formatClock(a[0]! as num);
    case 'inputCounterShown':
      return inputCounterShown(a[0]! as int, a[1]! as int);
    case 'isOneCharacter':
      return isOneCharacter(a[0]! as String);
    case 'boxLength':
      return boxLength(a[0]! as String);
    case 'insertionFits':
      return insertionFits(
        a[0]! as String,
        a[1]! as int,
        a[2]! as int,
        a[3]! as String,
        a[4]! as int,
      );
    case 'longTextRoute':
      final o = a[0]! as J;
      return longTextRoute(
        current: o['current']! as String,
        start: o['start']! as int,
        end: o['end']! as int,
        inserted: o['inserted']! as String,
        max: o['max'] as int?,
        attachments: o['attachments']! as bool,
        fromBox: o['fromBox'] == true,
      );
    case 'overflowOf':
      return overflowOf(a[0]! as String, a[1]! as String, a[2]! as int);
    case 'longTextName':
      final t = [for (final n in a[0]! as List) n as int];
      return longTextName(DateTime(t[0], t[1], t[2], t[3], t[4], t[5]), a[1]! as String, [
        for (final n in a[2]! as List) n as String,
      ]);
    case 'dataUrlParts':
      try {
        final r = dataUrlParts(a[0]! as String);
        return {'content': r.content, 'encoding': r.encoding, 'mimeType': r.mimeType};
      } on FormatException {
        return {'throws': true};
      }
    case 'attachmentFileName':
      return attachmentFileName(a[0]! as String);
    case 'freeAttachmentPath':
      final taken = [for (final p in a[1]! as List) p as String];
      return freeAttachmentPath(a[0]! as String, (p) async => taken.contains(p));
    case 'imageSizeOf':
      final r = imageSizeOf(base64Decode(a[1]! as String));
      return r == null ? null : {'width': r.width, 'height': r.height};
    case 'downscaleSize':
      final r = downscaleSize(
        a[0]! as int,
        a[1]! as int,
        maxDimension: a[2]! as int,
        maxPixels: a[3]! as int,
      );
      return r == null ? null : {'width': r.width, 'height': r.height};
    case 'pickerRows':
      return pickerRows(
        [for (final m in a[0]! as List) model(m)],
        query: a[1]! as String,
        pinned: choices(a[2]),
        recent: choices(a[3]),
      ).map(rowOut).toList();
    case 'queryWords':
      return queryWords(a[0]! as String);
    case 'findIn':
      final r = findIn(a[0]! as String, a[1]! as String);
      return r == null ? null : [r.$1, r.$2];
    case 'highlightsOf':
      return [
        for (final r in highlightsOf(a[0]! as String, [for (final w in a[1]! as List) w as String]))
          [r.$1, r.$2],
      ];
    case 'headingAt':
      final rows = pickerRows(
        [for (final m in a[0]! as List) model(m)],
        query: '',
        pinned: choices(a[1]),
        recent: choices(a[2]),
      );
      return headingAt(rows, a[3]! as int)?.key;
    case 'togglePin':
      final c = choices([a[1]]).single;
      return choicesOut(togglePin(choices(a[0]), c, a[2]! as int));
    case 'withRecent':
      final c = choices([a[1]]).single;
      return choicesOut(withRecent(choices(a[0]), c, a[2]! as int));
  }
  throw StateError('no case runner for $fn');
}

void main() {
  final cases = [
    for (final c
        in jsonDecode(File('test/generated/composer_cases.json').readAsStringSync()) as List)
      c as J,
  ];

  test('every function of the fixtures has a runner', () async {
    final fns = {for (final c in cases) c['fn']! as String};
    expect(fns.length, greaterThan(40));
  });

  final byFn = <String, List<J>>{};
  for (final c in cases) {
    (byFn[c['fn']! as String] ??= []).add(c);
  }
  for (final entry in byFn.entries) {
    test('${entry.key}: the TypeScript\'s ${entry.value.length} answers', () async {
      for (final c in entry.value) {
        final out = await run(c['fn']! as String, (c['args']! as List).cast<Object?>());
        expect(
          jsonDecode(jsonEncode(out)),
          c['out'],
          reason: '${c['fn']}(${jsonEncode(c['args'])})',
        );
      }
    });
  }

  test('the fixtures are up to date (tool/gen_composer_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_composer_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });
}

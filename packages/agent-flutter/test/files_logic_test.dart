// The files' pure logic (lib/src/files/) against the TypeScript: every case of
// test/generated/files_cases.json (tool/gen_files_fixtures.mjs: agent-web-ui's `html-preview.ts`,
// `named-files.ts`, `file-kinds.ts`) through the Dart port, and the generator's --check. Then a
// test for each guard of the sandboxed frame and of the names an answer gives files.

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/src/files/html_preview.dart';
import 'package:dudko_agent_flutter/src/files/named_files.dart';
import 'package:flutter_test/flutter_test.dart';

typedef J = Map<String, Object?>;

List<String> strings(Object? l) => [for (final x in l! as List) x as String];

Object? run(String fn, List<Object?> a) {
  switch (fn) {
    case 'sandboxedCsp':
      return sandboxedCsp(a[0]! as bool);
    case 'sandboxTokens':
      return sandboxTokens(a[0]! as bool);
    case 'escapeAttribute':
      return escapeAttribute(a[0]! as String);
    case 'withCspFirst':
      return withCspFirst(a[0]! as String, a[1]! as bool);
    case 'buildSandboxedDocument':
      return buildSandboxedDocument(a[0]! as String, scripts: a[1]! as bool);
    case 'withPolicyFirst':
      return withPolicyFirst(a[0]! as String, a[1]! as String);
    case 'cspMetaTag':
      return cspMetaTag(a[0]! as String);
    case 'linkedFilesOf':
      return linkedFilesOf(a[0]! as String, a[1]! as int);
    case 'tokenizeHtml':
      return [for (final t in tokenizeHtml(a[0]! as String)) t.toJson()];
    case 'clampFrameHeight':
      final h = a[0];
      return clampFrameHeight(
        h is num
            ? h
            : switch (h) {
                'NaN' => double.nan,
                'Infinity' => double.infinity,
                _ => double.negativeInfinity,
              },
      );
    case 'workspacePathOf':
      return workspacePathOf(a[0]! as String);
    case 'pathsNamedIn':
      return pathsNamedIn(a[0]! as String);
    case 'namedFilesOf':
      final listing = strings(a[1]);
      return namedFilesOf(
        strings(a[0]),
        listing.contains,
        exclude: strings(a[2]),
        max: (a[3] as int?) ?? namedFilesMax,
      );
    case 'fileKindOf':
      return fileKindOf(a[0]! as String, a[1]! as String);
    case 'fileNameOf':
      return fileNameOf(a[0]! as String);
    case 'mediaFamilyOf':
      return mediaFamilyOf(a[0]! as String);
  }
  throw StateError('no case runner for $fn');
}

void main() {
  final cases = [
    for (final c in jsonDecode(File('test/generated/files_cases.json').readAsStringSync()) as List)
      c as J,
  ];
  final byFn = <String, List<J>>{};
  for (final c in cases) {
    (byFn[c['fn']! as String] ??= []).add(c);
  }
  for (final entry in byFn.entries) {
    test('${entry.key}: the TypeScript\'s ${entry.value.length} answers', () {
      for (final c in entry.value) {
        final out = run(c['fn']! as String, (c['args']! as List).cast<Object?>());
        final args = jsonEncode(c['args']);
        expect(
          jsonDecode(jsonEncode(out)),
          c['out'],
          reason: '${c['fn']}(${args.length > 300 ? '${args.substring(0, 300)}…' : args})',
        );
      }
    });
  }

  test('the fixtures are up to date (tool/gen_files_fixtures.mjs --check)', () {
    final r = Process.runSync('node', ['tool/gen_files_fixtures.mjs', '--check']);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });

  group('guards of the sandboxed frame', () {
    test('never allow-same-origin, never a navigation / popup / form / modal / download token', () {
      for (final scripts in [false, true]) {
        final tokens = sandboxTokens(scripts);
        for (final t in [
          'allow-same-origin',
          'allow-top-navigation',
          'allow-popups',
          'allow-forms',
          'allow-modals',
          'allow-downloads',
        ]) {
          expect(tokens, isNot(contains(t)));
          expect(buildSandboxedDocument('<p>', scripts: scripts), isNot(contains(t)));
          expect(buildSandboxedHostPage('<p>', scripts: scripts), isNot(contains(t)));
        }
      }
      expect(sandboxTokens(), '');
      expect(sandboxTokens(true), 'allow-scripts');
      // The device's page holds the shell in a frame with the same tokens as the web's outer one.
      expect(buildSandboxedHostPage('<p>'), contains('<iframe sandbox="" referrerpolicy='));
      expect(
        buildSandboxedHostPage('<p>', scripts: true),
        contains('<iframe sandbox="allow-scripts" referrerpolicy='),
      );
    });

    test('the policy fetches nothing from anywhere and stops the frame navigating', () {
      for (final scripts in [false, true]) {
        final csp = sandboxedCsp(scripts);
        expect(csp, startsWith("default-src 'none'"));
        expect(csp, contains("connect-src 'none'"));
        expect(csp, contains("frame-src 'none'"));
        expect(csp, contains("form-action 'none'"));
        expect(csp, contains("base-uri 'none'"));
        expect(csp, isNot(contains('http')));
        expect(csp, contains(scripts ? "script-src 'unsafe-inline'" : "script-src 'none'"));
      }
    });

    // The device page's policy, by directive: `name -> sources`.
    Map<String, String> directives(String policy) => {
      for (final d in policy.split(';').map((d) => d.trim()).where((d) => d.isNotEmpty))
        d.split(' ').first: d.split(' ').skip(1).join(' '),
    };

    test('guard: the device page\'s policy, without scripts, runs none and fetches nothing', () {
      final host = directives(sandboxedHostPolicy());
      expect(sandboxedHostPolicy(false), sandboxedHostPolicy());
      expect(host['script-src'], "'none'");
      expect(host['default-src'], "'none'");
      for (final d in ['connect-src', 'frame-src', 'child-src', 'object-src', 'form-action']) {
        expect(host[d], "'none'", reason: d);
      }
      expect(host['base-uri'], "'none'");
      expect(sandboxedHostPolicy(), isNot(contains('unsafe-eval')));
    });

    test('guard: with scripts, inline scripts only - no eval, no source, no nonce or hash', () {
      final host = directives(sandboxedHostPolicy(true));
      // 'unsafe-inline' and nothing else: a nonce or a hash here, inherited by the document,
      // would switch its 'unsafe-inline' off; any source would let it load code.
      expect(host['script-src'], "'unsafe-inline'");
      expect(host['default-src'], "'none'");
      for (final d in ['connect-src', 'frame-src', 'child-src', 'object-src', 'form-action']) {
        expect(host[d], "'none'", reason: d);
      }
      expect(host['base-uri'], "'none'");
      for (final bad in [
        'unsafe-eval',
        'wasm',
        'nonce-',
        'sha256-',
        'strict-dynamic',
        'http',
        '*',
      ]) {
        expect(sandboxedHostPolicy(true), isNot(contains(bad)), reason: bad);
      }
      // No directive allows a network scheme, in either mode.
      for (final scripts in [false, true]) {
        for (final sources in directives(sandboxedHostPolicy(scripts)).values) {
          expect(sources, isNot(matches(RegExp(r'https?:|wss?:|\*|self'))), reason: sources);
        }
      }
    });

    test(
      'guard: the frames inherit the device page\'s policy - it is the web frame\'s, exactly',
      () {
        for (final scripts in [false, true]) {
          // Never stricter (the document would differ from the web's - scripts or `data:` pictures
          // refused), never looser (the inherited policy is the bound the document cannot lift).
          expect(sandboxedHostPolicy(scripts), sandboxedCsp(scripts));
          final page = buildSandboxedHostPage('<p>', scripts: scripts);
          // The device page's policy is its first element; the shell's and the document's follow,
          // inside the frame.
          expect(
            page,
            startsWith('<!doctype html><html><head>${cspMetaTag(sandboxedCsp(scripts))}'),
          );
          final shell = buildSandboxedDocument('<p>', scripts: scripts);
          expect(page, contains('srcdoc="${escapeAttribute(shell)}"'));
          expect(shell, contains(cspMetaTag(sandboxedCsp(scripts))));
          expect(shell, contains(escapeAttribute(withCspFirst('<p>', scripts))));
        }
        // The two modes differ only in what runs: script-src and the frames' allow-scripts.
        final a = directives(sandboxedHostPolicy())..remove('script-src');
        final b = directives(sandboxedHostPolicy(true))..remove('script-src');
        expect(a, b);
      },
    );

    test('guard: the device page has no code of its own, in either mode', () {
      for (final scripts in [false, true]) {
        const hostile = '<script>x()</script><img src=x onerror="y()"><a href="javascript:z()">';
        final page = buildSandboxedHostPage(hostile, scripts: scripts);
        // Everything but the escaped `srcdoc` is ours.
        final ours = page.replaceFirst(RegExp(r'srcdoc="[^"]*"'), 'srcdoc=""');
        expect(ours, isNot(contains('<script')));
        expect(ours, isNot(matches(RegExp(r'\son[a-z]+\s*=', caseSensitive: false))));
        expect(ours, isNot(contains('javascript:')));
        expect(ours.split('<iframe').length, 2, reason: 'one frame');
        expect(ours, contains('<iframe sandbox="${sandboxTokens(scripts)}" referrerpolicy='));
      }
    });

    test('our policy is the FIRST element - before the document\'s own meta, base or script', () {
      const hostile =
          '<meta http-equiv="Content-Security-Policy" content="default-src *"><base href="https://evil.test/"><script>x()</script>';
      final out = withCspFirst(hostile);
      expect(out, startsWith(cspMetaTag(sandboxedCsp())));
      final doc = withCspFirst('<!DOCTYPE html>$hostile');
      expect(doc, startsWith('<!DOCTYPE html>${cspMetaTag(sandboxedCsp())}'));
    });

    test('the document cannot break out of its srcdoc: quotes and brackets escaped', () {
      const breakout = '"></iframe><script>alert(1)</script><iframe srcdoc="';
      final shell = buildSandboxedDocument(breakout);
      expect(shell.split('<iframe').length, 2, reason: 'one frame only');
      expect(shell, isNot(contains('<script>')));
      expect(escapeAttribute('&"<>'), '&amp;&quot;&lt;&gt;');
      final page = buildSandboxedHostPage(breakout);
      expect(page.split('<iframe').length, 2);
      expect(page, isNot(contains('<script')));
    });

    test('too large is never framed; the frame\'s height is the host\'s', () {
      expect(htmlPreviewMaxChars, 1000000);
      expect(clampFrameHeight(5000), frameMaxHeight);
      expect(clampFrameHeight(-1), frameMinHeight);
      expect(clampFrameHeight(double.nan), 300);
    });
  });

  group('guards of the names an answer gives files', () {
    test('only a path that exists in the listing is kept, never looked up otherwise', () {
      final asked = <String>[];
      final named = pathsNamedIn('`/attachments/a.png` `/missing.png` [b](/media/b.jpg)');
      final kept = namedFilesOf(named, (p) {
        asked.add(p);
        return p != '/missing.png';
      });
      expect(kept, ['/attachments/a.png', '/media/b.jpg']);
      expect(asked, ['/attachments/a.png', '/missing.png', '/media/b.jpg']);
    });

    test('an encoded trick is never a path (decoded before the rules)', () {
      for (final t in [
        '[a](/a/%2e%2e/b.png)',
        '[d](/%2F%2Fhost/a.png)',
        '[g](/a%5Cb.png)',
        '[i](/a%00b.png)',
        '[k](/a/b%2F)',
      ]) {
        expect(pathsNamedIn(t), isEmpty, reason: t);
      }
    });

    test('the scan is linear: a hostile text is read in well under 50 ms', () {
      final texts = [
        '/${'[' * (namedFilesTextMax - 1)}',
        '/${'[a](' * 25000}',
        '[a](/x "' * 12500,
        ('[a](/x \''
                '[b](<'
                '` '
                '``` ') *
            7000,
        '${'`' * 100}${'x ' * 50000}/',
        [for (var i = 1; i <= 440; i++) '`' * i].join(' w '),
      ];
      for (final t in texts) {
        final w = Stopwatch()..start();
        final paths = pathsNamedIn(t);
        w.stop();
        expect(w.elapsedMilliseconds, lessThan(50), reason: t.substring(0, 20));
        expect(paths.length, lessThanOrEqualTo(1));
      }
    });

    test('at most namedFilesMax, among the files that exist; the text read up to its cap', () {
      final many = [for (var i = 0; i < 30; i++) '/f$i.md'];
      expect(namedFilesOf(many, (_) => true).length, namedFilesMax);
      expect(pathsNamedIn('${'y' * namedFilesTextMax} `/late.md`'), isEmpty);
    });
  });
}

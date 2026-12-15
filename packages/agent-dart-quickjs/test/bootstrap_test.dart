// The guest's runtime is a COPY of the browser core's: the same characters, so that a program
// prints, returns and fails the same way in a page and on the VM.

import 'dart:io';

import 'package:dudko_agent_quickjs/src/bootstrap.dart';
import 'package:test/test.dart';

void main() {
  test('the bootstrap is the browser core\'s, character for character', () {
    final ts = File('../agent-web/src/sandbox/engine.ts').readAsStringSync();
    const open = 'const BOOTSTRAP = `';
    final start = ts.indexOf(open) + open.length;
    final end = ts.indexOf('`\n', start);
    // The TypeScript template literal's only escape in it is `\\`.
    final source = ts.substring(start, end).replaceAll(r'\\', r'\');
    expect(bootstrapSource, source);
  });
}

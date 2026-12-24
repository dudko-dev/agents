// The check of a call's arguments against the contract: the generated schema is the contract's, and
// the validator refuses what the contract refuses.
import 'dart:io';

import 'package:dudko_agent_store/validate.dart';
import 'package:test/test.dart';

import '../tool/generate_schema.dart' as generator;
import 'support/contract.dart';

void main() {
  final validator = ArgsValidator();

  test('the generated argument schemas are current', () {
    expect(
      // A Windows checkout may have turned the line ends into CRLF.
      File('lib/src/args_schema.g.dart').readAsStringSync().replaceAll('\r\n', '\n'),
      generator.build(),
      reason: 'run `dart run tool/generate_schema.dart`',
    );
  });

  test('it knows every operation of the contract, and no other', () {
    final ops = ((readContractJson('spec/ports.json')! as Map)['ops']! as Map).keys.toSet();
    expect(validator.ops.toSet(), ops);
    expect(ops.length, 73);
  });

  group('check', () {
    test('a well-formed call has no complaint', () {
      expect(validator.check('chats.get', {'id': 'c1'}), isEmpty);
      expect(validator.check('chats.get', {'id': 'c1', 'owner': 'local'}), isEmpty);
    });

    test('a missing argument, an extra one and a wrong type are complaints', () {
      expect(validator.check('chats.get', <String, Object?>{}), isNotEmpty);
      expect(validator.check('chats.get', {'id': 'c1', 'extra': 1}), isNotEmpty);
      expect(validator.check('chats.get', {'id': 7}), isNotEmpty);
    });

    test('an id breaks the rules of an id when it has a control character or is empty', () {
      expect(validator.check('chats.get', {'id': 'a\nb'}), isNotEmpty);
      expect(validator.check('chats.get', {'id': ''}), isNotEmpty);
      expect(validator.check('chats.get', {'id': 'y' * 1025}), isNotEmpty);
      expect(validator.check('chats.get', {'id': 'y' * 1024}), isEmpty);
    });

    test('a list past its cap is a complaint, one at the cap is not', () {
      List<String> hashes(int n) => [for (var i = 0; i < n; i++) 'h$i'];
      expect(validator.check('vectors.delete', {'hashes': hashes(500)}), isEmpty);
      expect(validator.check('vectors.delete', {'hashes': hashes(501)}), isNotEmpty);
    });

    test('a legacy key is text', () {
      final put = {'id': '%0A', 'title': 't', 'createdAt': 1, 'contentAt': 1};
      expect(validator.check('chats.put', {...put, 'legacyKey': '\n'}), isEmpty);
      expect(validator.check('chats.put', {...put, 'legacyKey': 5}), isNotEmpty);
    });
  });
}

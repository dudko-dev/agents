// "Delete everything" and the end of a move remove files that something else may hold for a moment,
// or that go by themselves in the middle of it: neither is a failure to show the person.

import 'dart:io';

import 'package:dudko_agent_app/storage/start_io.dart' show removePath;
import 'package:flutter_test/flutter_test.dart';

/// Files and folders of the disk whose removal fails first, once for each of [failures].
final class _Busy extends IOOverrides {
  _Busy(this.failures, {this.before});
  final List<FileSystemException> failures;
  final void Function()? before;
  var asked = 0;

  Future<FileSystemEntity> delete(Future<FileSystemEntity> Function() real) async {
    asked++;
    before?.call();
    if (failures.isNotEmpty) throw failures.removeAt(0);
    return real();
  }

  @override
  File createFile(String path) => _File(super.createFile(path), this);

  @override
  Directory createDirectory(String path) => _Folder(super.createDirectory(path), this);
}

class _File implements File {
  _File(this.real, this.busy);
  final File real;
  final _Busy busy;

  @override
  Future<FileSystemEntity> delete({bool recursive = false}) =>
      busy.delete(() => real.delete(recursive: recursive));

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Folder implements Directory {
  _Folder(this.real, this.busy);
  final Directory real;
  final _Busy busy;

  @override
  Future<FileSystemEntity> delete({bool recursive = false}) =>
      busy.delete(() => real.delete(recursive: recursive));

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  late Directory dir;
  setUp(() => dir = Directory.systemTemp.createTempSync('remove-path'));
  tearDown(() => dir.deleteSync(recursive: true));

  FileSystemException held() =>
      const FileSystemException('Cannot delete', 'x', OSError('busy', 16));
  PathNotFoundException gone() => const PathNotFoundException('x', OSError('not found', 2));
  Future<void> remove(_Busy busy, String path) =>
      IOOverrides.runWithIOOverrides(() => removePath(path), busy);

  test('a file held for a moment is removed', () async {
    final file = File('${dir.path}/a')..writeAsStringSync('x');
    final busy = _Busy([held(), held()]);
    await remove(busy, file.path);
    expect(file.existsSync(), isFalse);
    expect(busy.asked, 3);
  });

  test('a file that went by itself in the middle is no failure', () async {
    final file = File('${dir.path}/a')..writeAsStringSync('x');
    final busy = _Busy([], before: file.deleteSync);
    await remove(busy, file.path);
    expect(busy.asked, 1);
  });

  test('something inside a folder went by itself: the folder is still removed', () async {
    final folder = Directory('${dir.path}/f')..createSync();
    File('${folder.path}/a').writeAsStringSync('x');
    await remove(_Busy([gone()]), folder.path);
    expect(folder.existsSync(), isFalse);
  });

  test('a file that stays held is told', () async {
    final file = File('${dir.path}/a')..writeAsStringSync('x');
    await expectLater(
      remove(_Busy([for (var i = 0; i < 9; i++) held()]), file.path),
      throwsA(isA<FileSystemException>()),
    );
    expect(file.existsSync(), isTrue);
  });

  test('nothing there is nothing to do', () async {
    final busy = _Busy([]);
    await remove(busy, '${dir.path}/none');
    expect(busy.asked, 0);
  });
}

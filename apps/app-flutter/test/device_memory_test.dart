// The memory rule of the models on this device (`device_models.dart`: `DeviceMemory`,
// `modelFits`, `modelMinimumGb`, `orderByFit`) and the reading of a device's memory
// (`engines/device_memory.dart`). The rule decides what a device is told fits; a model too big is
// listed and marked, never dropped.

import 'dart:io';

import 'package:dudko_agent_app/device_models.dart';
import 'package:dudko_agent_app/engines/device_memory.dart';
import 'package:flutter_test/flutter_test.dart';

const gib = 1024 * 1024 * 1024;

DeviceModelSpec model(String id, int bytes) => DeviceModelSpec(
  id: id,
  name: id,
  licence: 'MIT',
  licenceUrl: 'https://huggingface.co/acme/$id',
  repository: 'acme/$id',
  revision: '0123456789abcdef0123456789abcdef01234567',
  file: '$id.gguf',
  sha256: '0' * 64,
  bytes: bytes,
  family: 'acme',
);

DeviceModelSpec offered(String id) => curatedDeviceModels.firstWhere((m) => m.id == id);

void main() {
  test('a model takes its file, a fifth more and 1 GiB', () {
    final m = model('a', 5 * 1000 * 1000 * 1000);
    expect(modelMemoryBytes(m), 6 * 1000 * 1000 * 1000 + gib);
  });

  test('a phone gives a model half of its memory, a computer three quarters', () {
    const phone = DeviceMemory(kind: DeviceKind.phone, totalBytes: 8 * gib);
    const computer = DeviceMemory(kind: DeviceKind.computer, totalBytes: 8 * gib);
    expect(phone.usableBytes, 4 * gib);
    expect(computer.usableBytes, 6 * gib);
    expect(phone.totalGb, 8);
  });

  test('a memory the system did not give: 4 GB for a phone, 8 GB for a computer', () {
    const phone = DeviceMemory(kind: DeviceKind.phone);
    const computer = DeviceMemory(kind: DeviceKind.computer);
    expect(phone.assumedBytes, 4 * gib);
    expect(computer.assumedBytes, 8 * gib);
    // Low on purpose: an unknown phone is told no model fits rather than one that may not.
    expect(curatedDeviceModels.where((m) => modelFits(m, phone)), isEmpty);
  });

  test('fits exactly at the edge, and the minimum it names is the same rule', () {
    for (final kind in DeviceKind.values) {
      for (final m in curatedDeviceModels) {
        final gb = modelMinimumGb(m, kind);
        expect(
          modelFits(m, DeviceMemory(kind: kind, totalBytes: gb * gib)),
          isTrue,
          reason: m.id,
        );
        expect(
          modelFits(m, DeviceMemory(kind: kind, totalBytes: (gb - 1) * gib)),
          isFalse,
          reason: '${m.id}: $gb GB is the least',
        );
      }
    }
  });

  test('what fits where: a phone of 8 GB takes a 4B model, a Mac of 48 GB up to about 32B', () {
    const phone8 = DeviceMemory(kind: DeviceKind.phone, totalBytes: 8 * gib);
    const phone12 = DeviceMemory(kind: DeviceKind.phone, totalBytes: 12 * gib);
    const laptop16 = DeviceMemory(kind: DeviceKind.computer, totalBytes: 16 * gib);
    const mac48 = DeviceMemory(kind: DeviceKind.computer, totalBytes: 48 * gib);
    final phi = offered('phi-4-mini-instruct-q4');
    expect(modelFits(phi, phone8), isTrue);
    expect(modelMinimumGb(phi, DeviceKind.phone), 8);
    expect(modelFits(model('7b', 4400 * 1000 * 1000), phone8), isFalse);
    expect(modelFits(model('7b', 4400 * 1000 * 1000), phone12), isTrue);
    expect(modelFits(model('14b', 9000 * 1000 * 1000), laptop16), isTrue);
    expect(modelFits(model('32b', 19900 * 1000 * 1000), laptop16), isFalse);
    expect(modelFits(model('32b', 19900 * 1000 * 1000), mac48), isTrue);
    // Every model this app offers fits a 48 GB Mac (the biggest is 32B at Q4_K_M).
    for (final m in curatedDeviceModels) {
      expect(modelFits(m, mac48), isTrue, reason: m.id);
    }
  });

  test(
    'the order: those that fit, biggest first; then those too big, smallest first; none lost',
    () {
      final a = model('a', 2500 * 1000 * 1000);
      final b = model('b', 5000 * 1000 * 1000);
      final c = model('c', 9000 * 1000 * 1000);
      final d = model('d', 20000 * 1000 * 1000);
      const laptop = DeviceMemory(kind: DeviceKind.computer, totalBytes: 12 * gib);
      expect(orderByFit([d, a, c, b], laptop).map((m) => m.id), ['b', 'a', 'c', 'd']);
      expect(orderByFit([d, a, c, b], null).map((m) => m.id), ['d', 'a', 'c', 'b']);
      expect(orderByFit(curatedDeviceModels, laptop).toSet(), curatedDeviceModels.toSet());
    },
  );

  test('MemTotal is read from /proc/meminfo in bytes', () {
    const text = 'MemTotal:       16314228 kB\nMemFree:         1234 kB\n';
    expect(memTotalFromMeminfo(text), 16314228 * 1024);
    expect(memTotalFromMeminfo('MemFree: 1 kB\n'), isNull);
    expect(memTotalFromMeminfo(''), isNull);
  });

  test('this machine: its kind, and its total memory read from the system', () {
    final memory = nativeDeviceMemory();
    expect(memory.kind, DeviceKind.computer);
    if (Platform.isLinux || Platform.isMacOS || Platform.isWindows) {
      expect(memory.totalBytes, isNotNull);
      expect(memory.totalBytes, greaterThan(gib ~/ 2));
    }
  });
}

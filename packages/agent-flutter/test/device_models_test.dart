// "Models on this device" (`DeviceModels`, the React package's): host-driven - the rows the host
// hands it, its consent before a byte is fetched (guard: `onDownload` only from the consent's
// confirm), the progress with Stop, Delete asked first (guard: `onDelete` only from the
// question's confirm), the host's lines and buttons, a row in use, the total, the show* flags,
// the dialogs at most 440 px on a wide window - at 320 px with the tap-target, label and contrast
// guidelines.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/web_targets.dart';

const phi = DeviceModelInfo(
  id: 'phi',
  name: 'Phi-4 mini Instruct',
  bytes: 2491874272,
  licence: DeviceModelLicence(name: 'MIT', url: 'https://example.com/LICENSE'),
);
const big = DeviceModelInfo(
  id: 'big',
  name: 'A big model',
  bytes: 18556686752,
  licence: DeviceModelLicence(name: 'Apache-2.0'),
  fit: DeviceModelFit.tooBig,
  fitNote: 'Too big for this device.',
);

Future<void> guidelines(WidgetTester tester) async {
  await expectLater(tester, meetsGuideline(webTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
}

Future<void> pump(WidgetTester tester, Widget list, {double width = 320}) async {
  tester.view.physicalSize = Size(width, 900) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: ListView(padding: const EdgeInsets.all(16), children: [list]),
      ),
    ),
  );
  await tester.pump();
}

void main() {
  testWidgets('each row: its name, licence and size, its fit; Download; the total', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      DeviceModels(
        models: const [phi, big],
        states: const {
          'big': DeviceModelRowState(phase: DeviceModelRowPhase.partial, loaded: 150000000),
        },
        onDownload: (_) {},
        onDelete: (_) {},
        lead: const Text('Models that run here.'),
      ),
    );
    expect(find.text('Models on this device'), findsOneWidget);
    expect(find.text('Models that run here.'), findsOneWidget);
    expect(find.text('MIT · 2.5 GB'), findsOneWidget);
    expect(find.text('Download 2.5 GB'), findsOneWidget);
    // Too big: marked, still offered - the person decides.
    expect(find.text('Too big for this device.'), findsOneWidget);
    expect(find.text('Partly downloaded: 150 MB'), findsOneWidget);
    expect(find.text('Continue the download'), findsOneWidget);
    expect(find.text('Delete the model'), findsOneWidget, reason: 'only what is on the device');
    expect(find.text('On this device: 150 MB'), findsOneWidget);
    expect(tester.takeException(), isNull, reason: 'no overflow at 320 px');
    await guidelines(tester);
    handle.dispose();
  });

  testWidgets('guard: onDownload only from the consent\'s confirm, never on a no', (tester) async {
    final handle = tester.ensureSemantics();
    final downloads = <String>[];
    await pump(
      tester,
      DeviceModels(
        models: const [phi],
        hosts: const ['huggingface.co'],
        onDownload: downloads.add,
        onOpenLink: (_) {},
        consentExtraBuilder: (context, model) => const [Text('Checked by its SHA-256.')],
      ),
    );
    await tester.tap(find.text('Download 2.5 GB'));
    await tester.pumpAndSettle();
    expect(find.text('Download Phi-4 mini Instruct?'), findsOneWidget);
    expect(find.textContaining('2.5 GB will be downloaded'), findsOneWidget);
    expect(find.text('From: huggingface.co.'), findsOneWidget);
    expect(find.text('Checked by its SHA-256.'), findsOneWidget);
    expect(find.textContaining('MIT'), findsWidgets);
    expect(downloads, isEmpty, reason: 'the question alone downloads nothing');
    expect(tester.takeException(), isNull, reason: 'the consent fits 320 px');
    await guidelines(tester);

    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(downloads, isEmpty);
    // Dismissed by a tap outside: a no.
    await tester.tap(find.text('Download 2.5 GB'));
    await tester.pumpAndSettle();
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();
    expect(downloads, isEmpty);

    await tester.tap(find.text('Download 2.5 GB'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(deviceModelConsentOk));
    await tester.pumpAndSettle();
    expect(downloads, ['phi']);
    handle.dispose();
  });

  testWidgets('the host\'s consent text replaces the browser\'s words', (tester) async {
    await pump(
      tester,
      DeviceModels(
        models: const [phi],
        onDownload: (_) {},
        consentText: (model, size) => '$size into this app, ${model.name}.',
      ),
    );
    await tester.tap(find.text('Download 2.5 GB'));
    await tester.pumpAndSettle();
    expect(find.text('2.5 GB into this app, Phi-4 mini Instruct.'), findsOneWidget);
    expect(find.textContaining('in this browser'), findsNothing);
  });

  testWidgets('downloading: the bar in bytes and Stop; the other rows wait', (tester) async {
    final handle = tester.ensureSemantics();
    final stops = <String>[];
    await pump(
      tester,
      DeviceModels(
        models: const [phi, big],
        states: const {
          'phi': DeviceModelRowState(
            phase: DeviceModelRowPhase.downloading,
            loaded: 1245937136,
            total: 2491874272,
          ),
        },
        onDownload: (_) {},
        onStop: stops.add,
      ),
    );
    expect(find.byType(ModelLoadBar), findsOneWidget);
    expect(find.text('Downloading: 1.2 GB of 2.5 GB'), findsOneWidget);
    expect(find.text('Download 2.5 GB'), findsNothing);
    final other = tester.widget<ChatButton>(
      find.descendant(
        of: find.byKey(const ValueKey('device-download-big')),
        matching: find.byType(ChatButton),
      ),
    );
    expect(other.onPressed, isNull, reason: 'one download at a time');
    await tester.tap(find.text('Stop the download'));
    expect(stops, ['phi']);
    expect(tester.takeException(), isNull);
    await guidelines(tester);
    handle.dispose();
  });

  testWidgets('the host\'s words while it starts; stopped and failed said in words', (
    tester,
  ) async {
    await pump(
      tester,
      DeviceModels(
        models: const [phi, big],
        states: const {
          'phi': DeviceModelRowState(
            phase: DeviceModelRowPhase.downloading,
            progress: 0.95,
            progressText: 'Starting the model',
          ),
          'big': DeviceModelRowState(phase: DeviceModelRowPhase.stopped, loaded: 2000000),
        },
        onDownload: (_) {},
      ),
    );
    expect(find.text('Starting the model'), findsOneWidget);
    expect(find.textContaining('Stopped'), findsOneWidget);
    expect(find.text('Partly downloaded: 2 MB'), findsOneWidget);

    await pump(
      tester,
      DeviceModels(
        key: const ValueKey('f'),
        models: const [phi, big],
        states: const {
          'phi': DeviceModelRowState(phase: DeviceModelRowPhase.failed),
          'big': DeviceModelRowState(error: 'The model server answered 503.'),
        },
        onDownload: (_) {},
      ),
    );
    expect(find.text('The download did not finish. Nothing broken is kept - try again.'), findsOne);
    expect(find.text('The model server answered 503.'), findsOneWidget);
  });

  testWidgets('guard: Delete asks first; onDelete only on its confirm', (tester) async {
    final handle = tester.ensureSemantics();
    final deleted = <String>[];
    await pump(
      tester,
      DeviceModels(
        models: const [phi],
        states: const {'phi': DeviceModelRowState(phase: DeviceModelRowPhase.ready)},
        onDownload: (_) {},
        onDelete: deleted.add,
      ),
    );
    expect(find.text('On the device'), findsOneWidget);
    expect(find.text('Download 2.5 GB'), findsNothing);
    await tester.tap(find.text('Delete the model'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Delete Phi-4 mini Instruct from this device?'), findsOneWidget);
    await guidelines(tester);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(deleted, isEmpty);
    await tester.tap(find.text('Delete the model'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(deviceModelDeleteOk));
    await tester.pumpAndSettle();
    expect(deleted, ['phi']);
    handle.dispose();
  });

  testWidgets('a row in use: the host\'s lines and buttons only; the host\'s actions after ours', (
    tester,
  ) async {
    var started = 0;
    await pump(
      tester,
      DeviceModels(
        models: const [phi, big],
        states: const {
          'phi': DeviceModelRowState(phase: DeviceModelRowPhase.ready, inUse: true),
          'big': DeviceModelRowState(phase: DeviceModelRowPhase.ready),
        },
        onDownload: (_) {},
        onDelete: (_) {},
        rowExtraBuilder: (context, row) => [if (row.state.inUse) const Text('Loaded.')],
        rowActionsBuilder: (context, row) => [
          DeviceModelButton(
            label: row.state.inUse ? 'Start ${row.model.id}' : 'Load ${row.model.id}',
            onPressed: () => started++,
          ),
        ],
        footer: const [
          DeviceModelCard(children: [Text('A file of your own')]),
        ],
      ),
    );
    expect(find.text('Loaded.'), findsOneWidget);
    expect(find.text('Start phi'), findsOneWidget);
    expect(find.text('Load big'), findsOneWidget);
    // In use: no Delete on it; the other row has its own.
    expect(find.text('Delete the model'), findsOneWidget);
    expect(find.text('A file of your own'), findsOneWidget);
    await tester.tap(find.text('Start phi'));
    expect(started, 1);
  });

  testWidgets('show* flags hide the title, the totals, the licence, the size and the fit', (
    tester,
  ) async {
    await pump(
      tester,
      DeviceModels(
        models: const [big],
        states: const {'big': DeviceModelRowState(phase: DeviceModelRowPhase.ready)},
        onDownload: (_) {},
        showTitle: false,
        showTotals: false,
        showLicence: false,
        showSize: false,
        showFit: false,
      ),
    );
    expect(find.text('Models on this device'), findsNothing);
    expect(find.textContaining('On this device:'), findsNothing);
    expect(find.textContaining('Apache'), findsNothing);
    expect(find.textContaining('18.6 GB'), findsNothing);
    expect(find.text('Too big for this device.'), findsNothing);
  });

  testWidgets('an unsupported model is listed, never offered', (tester) async {
    await pump(
      tester,
      DeviceModels(
        models: const [
          DeviceModelInfo(id: 'x', name: 'X', bytes: 1000, fit: DeviceModelFit.unsupported),
        ],
        onDownload: (_) {},
      ),
    );
    expect(find.text('X'), findsOneWidget);
    expect(find.textContaining('Download'), findsNothing);
  });

  testWidgets('the consent and the delete question stay 440 px wide on a wide window', (
    tester,
  ) async {
    await pump(
      tester,
      DeviceModels(
        models: const [phi],
        states: const {'phi': DeviceModelRowState(phase: DeviceModelRowPhase.partial)},
        onDownload: (_) {},
        onDelete: (_) {},
      ),
      width: 2000,
    );
    await tester.tap(find.text('Continue the download'));
    await tester.pumpAndSettle();
    final consent = tester.getSize(find.byType(DeviceModelConsent));
    expect(consent.width, lessThanOrEqualTo(deviceModelDialogWidth + 1));
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete the model'));
    await tester.pumpAndSettle();
    expect(
      tester.getSize(find.byType(DeviceModelQuestion)).width,
      lessThanOrEqualTo(deviceModelDialogWidth + 1),
    );
    expect(tester.takeException(), isNull);
  });

  test('the row view: what a row offers', () {
    DeviceModelRowView row(DeviceModelRowState s, {bool busy = false}) =>
        DeviceModelRowView(phi, s, busy: busy);
    final absent = row(const DeviceModelRowState());
    expect((absent.offersDownload, absent.canDownload, absent.canDelete), (true, true, false));
    expect(row(const DeviceModelRowState(), busy: true).canDownload, isFalse);
    final ready = row(const DeviceModelRowState(phase: DeviceModelRowPhase.ready));
    expect((ready.offersDownload, ready.canDelete, ready.bytesOnDevice), (false, true, phi.bytes));
    final inUse = row(const DeviceModelRowState(phase: DeviceModelRowPhase.ready, inUse: true));
    expect((inUse.offersDownload, inUse.canDelete), (false, false));
    final going = row(
      const DeviceModelRowState(phase: DeviceModelRowPhase.downloading, loaded: 5, total: 10),
    );
    expect((going.canStop, going.offersDownload, going.canDelete), (true, false, false));
    expect(going.bytesOnDevice, 0);
    final part = row(const DeviceModelRowState(phase: DeviceModelRowPhase.failed, loaded: 7));
    expect((part.resume, part.canDelete, part.bytesOnDevice), (true, true, 7));
    expect(formatDeviceModelBytes(2491874272), '2.5 GB');
    expect(formatDeviceModelBytes(150000000), '150 MB');
  });
}

// "On this device" in search by meaning's picker, as the app draws it (`CapabilityPicker`'s device
// rows, `DeviceModel` with its consent opened, "Manage downloads"): a model's row in words, the
// download of the model picked - its consent first (the size, where from, where it is kept, the
// licence; only its confirm downloads), then its progress with Stop, a stop or a failure said -
// and the model on the device with Delete (asked first). English as the app's `en.ts` (`od.*`,
// `pick.*`).

import 'package:material_ui/material_ui.dart';

import '../../app/controls.dart';
import '../../settings/controls.dart';
import '../../settings/look.dart';
import 'catalog.dart';
import 'download.dart';
import 'model.dart';

// ── the app's words ──

const odTitle = 'On this device';
const pickChoose = 'Choose a model…';
const pickChecking = 'Checking…';
const pickDownloaded = 'Downloaded';
String pickDownload(String size) => 'Download · $size';
String pickDownloading(int percent) => 'Downloading $percent%';
String pickNeedsDownload(String size) => 'Needs download · $size';
String pickRedownload(String size) => 'Download again · $size';
String pickNeedsNote(String model) =>
    '$model is no longer on this device (deleted, or cleared by the browser). Nothing else is used '
    'instead: download it again, or choose another.';
const pickManage = 'Manage downloads';
const pickKeep = 'Keep the current choice';
const pickDeviceLead =
    'Models on this device are free, and what they work on stays here. A model that is not '
    'downloaded yet shows its size, licence and source first, and is chosen once the download is '
    'done.';
String odDownloading(String loaded, String total) => 'Downloading: $loaded of $total';
const odStop = 'Stop';
String odReady(String size) => 'Downloaded: $size on this device.';
const odDelete = 'Delete the downloaded model';
const odStopped =
    'Stopped. The files that arrived whole are kept: downloading again goes on from there.';
const odFailed = 'The download did not finish. Nothing broken is kept - try again.';
String odConsentAsk(String model) => 'Download $model to this device?';

/// The app's `od.consentWhat`, with where the files are kept and where the runtime comes from as
/// this platform has them.
String odConsentWhat(String size, {required String keptWhere, required String runtime}) =>
    '$size from Hugging Face (huggingface.co), $keptWhere. It runs here: your recordings and the '
    'text of your files and chats are not sent anywhere for it. What it makes goes on like '
    'anything you write: a transcript into your message, the passages a search finds to the '
    'chat’s model. $runtime';

/// Before the licence's name (the app's `dm.licence`).
const odLicenceLead = 'Licence:';

/// The app's `od.consentReader` (a voice model that reads aloud), as [odConsentWhat] is built.
String odConsentReader(String size, {required String keptWhere, required String runtime}) =>
    '$size from Hugging Face (huggingface.co), $keptWhere. It runs here: the text it reads is not '
    'sent anywhere for it, and it is free. $runtime';

/// The consent's word on the licence (every model): it comes with it.
String odLicenceTaken(String license) =>
    'The model comes under its own licence ($license), from its authors: by downloading it you '
    'take it under that licence.';
String odDownload(String size) => 'Download ($size)';
String odStart(String size) => 'Download the model ($size)…';
const odResume = 'Continue the download';
String odSemNote(String model) =>
    'The text of the indexed files and chats is turned into vectors by $model on this device: '
    'nothing is sent to make them, and it is free. What a search finds still goes to the chat’s '
    'model, as with any provider. The first time it takes a while.';
String odSemSwitchAsk(String model) =>
    'Switch to $model on this device? Your whole index is turned into vectors again by it - '
    'nothing is sent, but it takes a while - and the vectors made so far are deleted.';
const odSemSwitch = 'Switch and make again';
String odDeleteAskSearch(String model, String size) =>
    'Delete $model ($size) from this device? Search by meaning turns off and its vectors are '
    'deleted. You can download it again and turn it back on.';
const semOffDevice =
    'Search by meaning turned itself off: its model is not on this device - deleted, cleared by '
    'the browser, or this is another device (a backup does not carry it). Nothing was sent to a '
    'provider, and the vectors were deleted. Download the model again to turn it back on.';

/// "On this device" as search by meaning's picker sees it.
class DeviceChoice {
  const DeviceChoice({
    required this.controller,
    required this.runtimeNote,
    required this.keptWhere,
    required this.onOpenLink,
    this.deleteAsk = odDeleteAskSearch,
    this.detail,
    this.consentWhat = odConsentWhat,
    this.useRestrictions,
  });
  final DeviceFilesController controller;

  /// What its licence forbids, said in the consent before the yes (OpenRAIL-M's Attachment A), if
  /// it limits use.
  final String? useRestrictions;

  /// Where the runtime comes from, and where the files are kept, on this platform.
  final String runtimeNote;
  final String keptWhere;
  final void Function(String href) onOpenLink;

  /// What Delete asks first (search by meaning's words by default).
  final String Function(String model, String size) deleteAsk;

  /// A line about the model under its name (speech to text's languages), if any.
  final String? detail;

  /// What the consent says the download is and does (search's and speech to text's words by
  /// default; reading aloud's `od.consentReader`).
  final String Function(String size, {required String keptWhere, required String runtime})
  consentWhat;

  DeviceModel get model => controller.model;
  DeviceModelStatus get status => controller.status;
  Listenable get listenable => controller;
}

/// A model's row in the picker, in words (the app's `deviceStateText`).
String deviceRowText(DeviceModel model, DeviceModelStatus status, {required bool chosen}) {
  final size = formatModelSize(model.bytes);
  final state = switch (status.phase) {
    'unknown' => pickChecking,
    'ready' => pickDownloaded,
    'downloading' => pickDownloading(
      status.total == 0 ? 0 : (status.loaded * 100 / status.total).floor(),
    ),
    _ => chosen ? pickNeedsDownload(size) : pickDownload(size),
  };
  return '${model.label} · $state';
}

/// The licence's line: "Licence: MIT", the licence's name a link to its text
/// ([DeviceModel.licenseTextUrl]), and its holder, a link to the model card.
class LicenceLine extends StatelessWidget {
  const LicenceLine({super.key, required this.model, required this.onOpenLink});
  final DeviceModel model;
  final void Function(String href) onOpenLink;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Wrap(
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: 4,
      children: [
        Text(odLicenceLead, style: look.text(size: 13, color: look.muted)),
        LinkLine(
          model.license,
          key: const ValueKey('device-licence'),
          onTap: () => onOpenLink(model.licenseTextUrl),
        ),
        Text('·', style: look.text(size: 13, color: look.muted)),
        LinkLine(model.licenseHolder, onTap: () => onOpenLink(model.licenseUrl)),
      ],
    );
  }
}

/// The download of the model picked, attached to the picker (the app's `DeviceModel` with its
/// consent opened): the consent first - only its confirm downloads - then the progress with Stop.
class DeviceDownloadCard extends StatefulWidget {
  const DeviceDownloadCard({super.key, required this.device, required this.onCancel});
  final DeviceChoice device;

  /// The person said no: the picker keeps what it had.
  final VoidCallback onCancel;

  @override
  State<DeviceDownloadCard> createState() => _DeviceDownloadCardState();
}

class _DeviceDownloadCardState extends State<DeviceDownloadCard> {
  late var _asking = !widget.device.status.ready && widget.device.status.phase != 'downloading';

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final d = widget.device;
    final m = d.model;
    final size = formatModelSize(m.bytes);
    final muted = look.text(size: 13, color: look.muted).copyWith(height: 1.5);
    return ListenableBuilder(
      listenable: d.listenable,
      builder: (context, _) {
        final status = d.status;
        final phase = status.phase;
        return KeyedSubtree(
          key: ValueKey('device-model-card-${m.id}'),
          child: AppCard(
            padding: const EdgeInsets.all(14),
            child: Gapped(
              gap: 6,
              children: [
                Text(m.label, style: look.text(size: 15, weight: const FontWeight(600))),
                if (d.detail case final detail?)
                  Text(detail, key: const ValueKey('device-detail'), style: muted),
                Text(odDownload(size), key: const ValueKey('device-size'), style: muted),
                LicenceLine(model: m, onOpenLink: d.onOpenLink),
                if (_asking && phase != 'downloading')
                  Padding(padding: const EdgeInsets.only(top: 6), child: _consent(look, d, size)),
                if (phase == 'downloading') ..._progress(look, d, status),
                if (phase == 'stopped' && !_asking)
                  const AppNote(odStopped, key: ValueKey('device-stopped')),
                if (phase == 'failed' && !_asking)
                  Text(
                    odFailed,
                    key: const ValueKey('device-failed'),
                    style: look.text(size: 14, color: look.danger),
                  ),
                if ((phase == 'stopped' || phase == 'failed') && !_asking)
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: AppButton(
                      key: const ValueKey('device-download'),
                      label: phase == 'stopped' ? odResume : odStart(size),
                      primary: true,
                      onPressed: () => setState(() => _asking = true),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _consent(DemoLook look, DeviceChoice d, String size) => Container(
    key: const ValueKey('device-consent'),
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: look.panel,
      border: Border.all(color: look.border),
      borderRadius: BorderRadius.circular(look.radiusSm),
    ),
    child: Gapped(
      gap: 8,
      children: [
        Semantics(
          header: true,
          child: Text(
            odConsentAsk(d.model.label),
            style: look.text(size: 15, weight: const FontWeight(600)),
          ),
        ),
        Text(
          d.consentWhat(size, keptWhere: d.keptWhere, runtime: d.runtimeNote),
          key: const ValueKey('device-consent-text'),
          style: look.text(size: 14).copyWith(height: 1.55),
        ),
        Text(
          odLicenceTaken(d.model.license),
          key: const ValueKey('device-consent-licence'),
          style: look.text(size: 13, color: look.muted).copyWith(height: 1.5),
        ),
        if (d.useRestrictions != null)
          Text(
            d.useRestrictions!,
            key: const ValueKey('device-use-restrictions'),
            style: look.text(size: 13, color: look.muted).copyWith(height: 1.5),
          ),
        LicenceLine(
          key: const ValueKey('device-consent-licence-link'),
          model: d.model,
          onOpenLink: d.onOpenLink,
        ),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            AppButton(label: 'Cancel', onPressed: widget.onCancel),
            AppButton(
              key: const ValueKey('device-consent-ok'),
              label: odDownload(size),
              primary: true,
              onPressed: () {
                setState(() => _asking = false);
                // The ONE caller of the download: the person's yes to this model at this size.
                d.controller.download(DownloadConsent(d.model.id, d.model.bytes));
              },
            ),
          ],
        ),
      ],
    ),
  );

  List<Widget> _progress(DemoLook look, DeviceChoice d, DeviceModelStatus s) {
    final total = s.total == 0 ? d.model.bytes : s.total;
    final text = odDownloading(formatModelSize(s.loaded), formatModelSize(total));
    return [
      Semantics(
        key: const ValueKey('device-progress'),
        label: d.model.label,
        value: text,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: SizedBox(
            height: 8,
            child: Stack(
              children: [
                Positioned.fill(child: ColoredBox(color: look.panel2)),
                FractionallySizedBox(
                  widthFactor: (s.loaded / total).clamp(0, 1).toDouble(),
                  child: ColoredBox(color: look.accent),
                ),
              ],
            ),
          ),
        ),
      ),
      Text(text, style: look.text(size: 13, color: look.muted)),
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: AppButton(
          key: const ValueKey('device-stop'),
          label: odStop,
          onPressed: d.controller.stop,
        ),
      ),
    ];
  }
}

/// "Manage downloads": each model with its licence, what it takes here, and Delete (asked first).
class DeviceManage extends StatefulWidget {
  const DeviceManage({super.key, required this.device, this.id = 'semantic-manage'})
    : others = const [];

  /// Several models (speech to text's): [device] first, then [others].
  const DeviceManage.of({super.key, required this.device, required this.others, required this.id});
  final DeviceChoice device;
  final List<DeviceChoice> others;

  /// Its key (the app's test id).
  final String id;
  @override
  State<DeviceManage> createState() => _DeviceManageState();
}

class _DeviceManageState extends State<DeviceManage> {
  var _open = false;

  /// The model whose Delete is being asked.
  String? _deleting;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final all = [widget.device, ...widget.others];
    final many = all.length > 1;
    return DetailsCard(
      key: ValueKey(widget.id),
      open: _open,
      onToggle: (v) => setState(() => _open = v),
      summary: Text(pickManage, style: look.text(size: 15, weight: const FontWeight(550))),
      children: [
        Gapped(gap: 16, children: [for (final d in all) _one(look, d, many)]),
      ],
    );
  }

  Widget _one(DemoLook look, DeviceChoice d, bool many) {
    final m = d.model;
    final size = formatModelSize(m.bytes);
    final asking = _deleting == m.id;
    String key(String k) => many ? '$k-${m.id}' : k;
    return ListenableBuilder(
      listenable: d.listenable,
      builder: (context, _) => Gapped(
        key: many ? ValueKey('device-manage-${m.id}') : null,
        gap: 6,
        children: [
          Text(m.label, style: look.text(size: 15, weight: const FontWeight(600))),
          LicenceLine(model: m, onOpenLink: d.onOpenLink),
          if (d.status.ready)
            Text(
              odReady(size),
              key: ValueKey(key('device-ready')),
              style: look.text(size: 14, color: look.ok),
            ),
          if (asking)
            Container(
              key: ValueKey(key('device-delete-ask')),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: look.panel2,
                border: Border.all(color: look.border),
                borderRadius: BorderRadius.circular(look.radiusSm),
              ),
              child: Gapped(
                gap: 8,
                children: [
                  Text(d.deleteAsk(m.label, size), style: look.text(size: 14)),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      AppButton(label: 'Cancel', onPressed: () => setState(() => _deleting = null)),
                      AppButton(
                        key: ValueKey(key('device-delete-confirm')),
                        label: odDelete,
                        danger: true,
                        onPressed: () {
                          setState(() => _deleting = null);
                          d.controller.delete();
                        },
                      ),
                    ],
                  ),
                ],
              ),
            )
          else if (d.status.phase != 'downloading' && (!many || d.status.ready))
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: AppButton(
                key: ValueKey(key('device-delete')),
                label: odDelete,
                danger: true,
                onPressed: () => setState(() => _deleting = m.id),
              ),
            ),
        ],
      ),
    );
  }
}

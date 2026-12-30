// "Models on this device" (the React package's `DeviceModels`): the models a host can run on the
// device - each with its licence, its size and its fit for this device -, what is on the device,
// the total, a consent before a byte is fetched (its size, where from, the licence), the download's
// progress with Stop, Delete (asked first), and the host's own actions on a row (load, unload,
// start the chat). HOST-DRIVEN: the engines, the disk and the downloads are the host's (the Flutter
// app's llama.cpp picker); this widget imports none - it draws what the host hands it and calls it
// back. `onDownload` is called ONLY from the consent's confirm button, `onDelete` only from its
// question's: a guard the host's consent rests on (`test/device_models_test.dart`).
//
// Where it differs from the web's: one list (no sections, no "Show all", no limit warning, no
// persistence line - a browser's), a model too big for the device is still offered (marked: the
// person decides), the consent and the delete question are dialogs of the app's width (440 px), and
// a row may be "in use" (the host has it loaded: only the host's actions then).

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../theme/theme.dart';
import 'parts.dart';

/// How a model fits this device, decided by the host before it is offered: `ok`, `heavy` (it may
/// run slowly), `unknown` (the device does not say enough), `tooBig` (it does not fit: offered,
/// marked), `unsupported` (this device cannot run it: not offered).
enum DeviceModelFit { ok, heavy, unknown, tooBig, unsupported }

/// Where a model stands on this device (the web's `DeviceModelPhase`): not here, some of its file
/// here, downloading (or starting: the host's [DeviceModelRowState.progressText] says which),
/// stopped by the person, failed, whole on the device, or not read yet.
enum DeviceModelRowPhase { absent, partial, downloading, stopped, failed, ready, unknown }

/// A model's licence: its name as its card says, and where to read it.
class DeviceModelLicence {
  const DeviceModelLicence({this.name, this.url});
  final String? name;
  final String? url;
}

/// One model of the host's catalogue (the web's `DeviceModelInfo`).
class DeviceModelInfo {
  const DeviceModelInfo({
    required this.id,
    required this.name,
    required this.bytes,
    this.licence,
    this.fit = DeviceModelFit.ok,
    this.fitNote,
    this.notes = const [],
    this.warnings = const [],
    this.consentNote,
  });

  /// The host's id (stable: the states are keyed by it).
  final String id;

  /// The name a person reads.
  final String name;

  /// Bytes of the download (what the consent states).
  final int bytes;
  final DeviceModelLicence? licence;
  final DeviceModelFit fit;

  /// The host's words for its fit, in place of the widget's.
  final String? fitNote;

  /// Short facts the host adds to the row, said one after another (muted).
  final List<String> notes;

  /// What the host warns of on the row (in the danger colour): a check that failed, say.
  final List<String> warnings;

  /// The host's words in this model's consent, after the consent's text.
  final String? consentNote;
}

/// A model's state on this device, as the host reads it (the web's `DeviceModelStatus`).
class DeviceModelRowState {
  const DeviceModelRowState({
    this.phase = DeviceModelRowPhase.absent,
    this.loaded,
    this.total,
    this.progress,
    this.progressText,
    this.error,
    this.inUse = false,
  });

  final DeviceModelRowPhase phase;

  /// Bytes on the device (a part, while partial / stopped / failed; downloaded so far while
  /// downloading - with [total], the progress said in bytes).
  final int? loaded;
  final int? total;

  /// 0..1 while downloading, when the host knows a fraction.
  final double? progress;

  /// The host's words for the progress when it is not bytes (a model starting, say).
  final String? progressText;

  /// The host's words for a failure (the widget says a generic one without).
  final String? error;

  /// The host has the model loaded: no Download or Delete on its row, only the host's actions.
  final bool inUse;
}

/// One row as the widget draws it, with what it offers (the web's `DeviceModelRowView`).
class DeviceModelRowView {
  DeviceModelRowView(this.model, DeviceModelRowState? state, {bool busy = false})
    : state = state ?? const DeviceModelRowState() {
    final p = this.state.phase;
    final downloading = p == DeviceModelRowPhase.downloading;
    final loadedBytes = this.state.loaded ?? 0;
    partialBytes = !downloading && p != DeviceModelRowPhase.ready && loadedBytes > 0
        ? loadedBytes
        : 0;
    resume = p == DeviceModelRowPhase.partial || partialBytes > 0;
    canStop = downloading;
    offersDownload =
        !downloading &&
        p != DeviceModelRowPhase.ready &&
        !this.state.inUse &&
        model.fit != DeviceModelFit.unsupported;
    canDownload = offersDownload && !busy;
    canDelete = !downloading && !this.state.inUse && (p == DeviceModelRowPhase.ready || resume);
  }

  final DeviceModelInfo model;
  final DeviceModelRowState state;
  DeviceModelRowPhase get phase => state.phase;
  DeviceModelFit get fit => model.fit;

  /// On the device, whole.
  bool get onDevice => phase == DeviceModelRowPhase.ready;

  /// Bytes of a part on the device (0: none).
  late final int partialBytes;

  /// The download goes on from a part already here.
  late final bool resume;
  late final bool canStop;

  /// Download (or Continue) is drawn: not here whole, not in use, it can run here.
  late final bool offersDownload;

  /// ... and can be pressed now (nothing else is busy).
  late final bool canDownload;

  /// Something of it is on the device, and no download is under way.
  late final bool canDelete;

  /// What it takes on the device now.
  int get bytesOnDevice => onDevice ? model.bytes : partialBytes;
}

/// A size as a person reads it on a model's card: "386 MB", "2.5 GB" (decimal units, as the hub
/// shows them).
String formatDeviceModelBytes(int bytes) {
  const mb = 1000 * 1000;
  if (bytes >= 1000 * mb) return '${(bytes / (1000 * mb)).toStringAsFixed(1)} GB';
  if (bytes >= mb) return '${(bytes / mb).round()} MB';
  return '${(bytes / 1000).ceil()} kB';
}

/// The widest the consent and the delete question get (the app's dialogs, `.dialog`): a
/// consent's text read in lines of a sane length on a wide window.
const double deviceModelDialogWidth = 440;

/// The consent's "Download" (the list behind it has a button with the same words).
const deviceModelConsentOk = ValueKey<String>('device-model-consent-ok');

/// The delete question's "Delete".
const deviceModelDeleteOk = ValueKey<String>('device-model-delete-ok');

/// Draws more of a row (lines, or buttons) from what the host knows of it.
typedef DeviceModelRowBuilder = List<Widget> Function(BuildContext context, DeviceModelRowView row);

/// "Models on this device".
class DeviceModels extends StatelessWidget {
  const DeviceModels({
    super.key,
    required this.models,
    required this.onDownload,
    this.states = const {},
    this.onStop,
    this.onDelete,
    this.onOpenLink,
    this.hosts = const [],
    this.busy = false,
    this.extraBytes = 0,
    this.showTitle = true,
    this.showTotals = true,
    this.showLicence = true,
    this.showSize = true,
    this.showFit = true,
    this.lead,
    this.notice,
    this.footer = const [],
    this.rowExtraBuilder,
    this.rowActionsBuilder,
    this.consentText,
    this.consentExtraBuilder,
    this.dialogMaxWidth = deviceModelDialogWidth,
    this.formatBytes = formatDeviceModelBytes,
  });

  /// The catalogue, in the order to show (the host orders it: what fits first, say).
  final List<DeviceModelInfo> models;

  /// What is on the device now, by model id (the host reads it).
  final Map<String, DeviceModelRowState> states;

  /// Starts a download. Called ONLY from the consent's confirm button - never on a render or on
  /// the row's Download, which opens the consent.
  final FutureOr<void> Function(String id) onDownload;

  /// Stops a download (no Stop button without it).
  final void Function(String id)? onStop;

  /// Deletes a model from the device (no Delete button without it). Asked first.
  final FutureOr<void> Function(String id)? onDelete;

  /// Opens a model's licence (none: the licence is named, not linked).
  final void Function(String url)? onOpenLink;

  /// The hosts the download comes from, named in the consent.
  final List<String> hosts;

  /// The host is loading something: the widget's buttons wait (one load at a time).
  final bool busy;

  /// Bytes of other models on the device the host counts in the total.
  final int extraBytes;
  final bool showTitle;

  /// The total on the device, under the heading (only when something counts).
  final bool showTotals;
  final bool showLicence;
  final bool showSize;

  /// The fit's note on a row.
  final bool showFit;

  /// Under the heading: the host's lead.
  final Widget? lead;

  /// Above the list: the host's notice.
  final Widget? notice;

  /// After the list: the host's own rows (a file of the person's own, say - [DeviceModelCard]).
  final List<Widget> footer;

  /// In a row, after its state: the host's lines (the model is loaded, a check runs).
  final DeviceModelRowBuilder? rowExtraBuilder;

  /// In a row's buttons, after the widget's (Load, Start the chat, Unload). A row in use has
  /// these only.
  final DeviceModelRowBuilder? rowActionsBuilder;

  /// The consent's text in place of `dm.consentText` (the web's words name a browser): its size
  /// as [formatBytes] writes it.
  final String Function(DeviceModelInfo model, String size)? consentText;

  /// In a consent, after where it comes from and before the licence: the host's lines.
  final List<Widget> Function(BuildContext context, DeviceModelInfo model)? consentExtraBuilder;

  /// The widest the dialogs get.
  final double dialogMaxWidth;

  /// How a size is written.
  final String Function(int bytes) formatBytes;

  /// The rows as drawn.
  List<DeviceModelRowView> get rows => [
    for (final m in models) DeviceModelRowView(m, states[m.id], busy: busy || _downloading),
  ];

  bool get _downloading => states.values.any((s) => s.phase == DeviceModelRowPhase.downloading);

  /// What the models take on the device, parts included (and [extraBytes]).
  int get totalBytes =>
      extraBytes +
      [
        for (final m in models) DeviceModelRowView(m, states[m.id]).bytesOnDevice,
      ].fold(0, (a, b) => a + b);

  /// The consent before [row]'s model is fetched; [onDownload] only on its "Download".
  Future<void> _ask(BuildContext context, DeviceModelRowView row) async {
    final agreed = await showDeviceModelDialog(
      context,
      maxWidth: dialogMaxWidth,
      builder: (context) => DeviceModelConsent(
        model: row.model,
        hosts: hosts,
        size: formatBytes(row.model.bytes),
        text: consentText,
        extra: consentExtraBuilder,
        onOpenLink: onOpenLink,
      ),
    );
    if (agreed != true) return;
    await onDownload(row.model.id);
  }

  Future<void> _delete(BuildContext context, DeviceModelRowView row) async {
    final delete = onDelete;
    if (delete == null) return;
    final l = AgentLabels.of(context);
    final agreed = await showDeviceModelDialog(
      context,
      maxWidth: dialogMaxWidth,
      builder: (context) => DeviceModelQuestion(
        text: l.t('dm.deleteAsk', {'model': row.model.name}),
        confirm: l.t('delete'),
        confirmKey: deviceModelDeleteOk,
        danger: true,
      ),
    );
    if (agreed != true) return;
    await delete(row.model.id);
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final total = totalBytes;
    final muted = t.text(size: 13, color: t.muted);
    // `.awr-dm`: a column 12 px apart.
    final parts = <Widget>[
      if (showTitle)
        Semantics(
          header: true,
          child: Text(l.t('dm.title'), style: t.text(size: 18, weight: FontWeight.w600)),
        ),
      if (lead != null)
        DefaultTextStyle.merge(
          style: t.text(color: t.muted),
          child: lead!,
        ),
      if (notice != null)
        DefaultTextStyle.merge(
          style: t.text(color: t.muted),
          child: notice!,
        ),
      if (showTotals && total > 0)
        Text(
          l.t('dm.total', {'size': formatBytes(total)}),
          key: const ValueKey('device-models-total'),
          style: muted.copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
        ),
      // `.awr-dm__list`: the rows 8 px apart.
      if (models.isNotEmpty || footer.isNotEmpty)
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, row) in rows.indexed) ...[
              if (i > 0) const SizedBox(height: 8),
              _row(context, row),
            ],
            for (final (i, w) in footer.indexed) ...[
              if (i > 0 || models.isNotEmpty) const SizedBox(height: 8),
              w,
            ],
          ],
        ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (final (i, p) in parts.indexed) ...[if (i > 0) const SizedBox(height: 12), p],
      ],
    );
  }

  String? _fitNote(AgentLabels l, DeviceModelRowView row) => row.fit == DeviceModelFit.ok
      ? null
      : row.model.fitNote ??
            switch (row.fit) {
              DeviceModelFit.heavy => l.t('dm.fitHeavy'),
              DeviceModelFit.unknown => l.t('dm.fitUnknown'),
              DeviceModelFit.tooBig => l.t('dm.fitTooBig'),
              DeviceModelFit.unsupported => l.t('dm.fitUnsupported'),
              DeviceModelFit.ok => null,
            };

  Widget _row(BuildContext context, DeviceModelRowView row) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final m = row.model;
    final s = row.state;
    final size = formatBytes(m.bytes);
    final meta = t.text(size: 13, color: t.muted);
    final fitNote = showFit ? _fitNote(l, row) : null;
    final bad = row.fit == DeviceModelFit.tooBig || row.fit == DeviceModelFit.unsupported;
    final licence = showLicence ? m.licence?.name : null;
    final line = [?licence, if (showSize) size].join(' · ');
    final error = s.error ?? (row.phase == DeviceModelRowPhase.failed ? l.t('dm.failed') : null);
    final host = rowActionsBuilder?.call(context, row) ?? const <Widget>[];
    final actions = <Widget>[
      if (row.offersDownload)
        DeviceModelButton(
          key: ValueKey('device-download-${m.id}'),
          label: row.resume ? l.t('dm.resume') : l.t('dm.size', {'size': size}),
          filled: true,
          onPressed: row.canDownload ? () => unawaited(_ask(context, row)) : null,
        ),
      if (row.canDelete && onDelete != null)
        DeviceModelButton(
          key: ValueKey('device-delete-${m.id}'),
          label: l.t('dm.delete'),
          danger: true,
          onPressed: busy || _downloading ? null : () => unawaited(_delete(context, row)),
        ),
      ...host,
    ];
    final progress =
        s.progress ?? (s.total != null && s.total! > 0 ? (s.loaded ?? 0) / s.total! : 0);
    final progressText = s.loaded != null && s.total != null && s.total! > 0
        ? l.t('dm.progressBytes', {
            'loaded': formatBytes(s.loaded!),
            'total': formatBytes(s.total!),
          })
        : s.progressText ?? l.t('dm.progress', {'percent': (progress * 100).floor()});
    return DeviceModelCard(
      key: ValueKey('device-model-${m.id}'),
      ready: row.onDevice,
      children: [
        Text(m.name, style: t.text(weight: FontWeight.w600)),
        if (m.notes.isNotEmpty) Text(m.notes.join(' · '), style: meta),
        if (line.isNotEmpty) Text(line, style: meta),
        if (fitNote != null) Text(fitNote, style: meta.copyWith(color: bad ? t.danger : t.warn)),
        for (final w in m.warnings) Text(w, style: meta.copyWith(color: t.danger)),
        if (row.onDevice)
          Text(l.t('dm.onDevice'), style: meta)
        else if (row.resume && row.partialBytes > 0)
          Text('${l.t('dm.partial')}: ${formatBytes(row.partialBytes)}', style: meta)
        else if (row.resume)
          Text(l.t('dm.partial'), style: meta),
        ...?rowExtraBuilder?.call(context, row),
        if (row.phase == DeviceModelRowPhase.downloading) ...[
          const SizedBox(height: 4),
          ModelLoadBar(progress: progress.toDouble(), text: progressText),
          if (onStop != null)
            DeviceModelActions(
              children: [
                DeviceModelButton(
                  key: ValueKey('device-stop-${m.id}'),
                  label: l.t('dm.stop'),
                  onPressed: () => onStop!(m.id),
                ),
              ],
            ),
        ] else if (actions.isNotEmpty)
          DeviceModelActions(children: actions),
        if (row.phase == DeviceModelRowPhase.stopped)
          Semantics(liveRegion: true, child: Text(l.t('dm.stopped'), style: meta)),
        if (error != null)
          Semantics(
            liveRegion: true,
            child: Text(error, style: meta.copyWith(color: t.danger)),
          ),
      ],
    );
  }
}

/// A row of "Models on this device" (`.awr-dm__row`): 12 / 14 px inside, the border (the ok
/// colour's when the model is on the device), the theme's corner, the subtle fill; its parts 4 px
/// apart. A host's own row (a file of the person's own) uses it to look the same.
class DeviceModelCard extends StatelessWidget {
  const DeviceModelCard({super.key, required this.children, this.ready = false});
  final List<Widget> children;
  final bool ready;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: t.subtle,
        borderRadius: BorderRadius.circular(t.radius),
        border: Border.all(color: ready ? Color.lerp(t.border, t.ok, 0.55)! : t.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final (i, c) in children.indexed) ...[if (i > 0) const SizedBox(height: 4), c],
        ],
      ),
    );
  }
}

/// A row's buttons (`.awr-dm__actions`): 8 px below the words over them - a button is taller
/// than a line of text and would touch it otherwise -, 8 px apart, wrapping.
class DeviceModelActions extends StatelessWidget {
  const DeviceModelActions({super.key, required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 4),
    child: Wrap(spacing: 8, runSpacing: 8, children: children),
  );
}

/// A button of a row (`.awr-btn` in `.awr-dm__actions`): 40 px tall, 44 under a finger.
class DeviceModelButton extends StatelessWidget {
  const DeviceModelButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.filled = false,
    this.danger = false,
  });
  final String label;
  final VoidCallback? onPressed;
  final bool filled;
  final bool danger;

  @override
  Widget build(BuildContext context) => ChatButton(
    label: label,
    onPressed: onPressed,
    filled: filled,
    danger: danger,
    minHeight: ChatPointerScope.coarseOf(context) ? minTarget : 40,
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
    fontSize: 14,
    // Large text on a narrow screen: the size to be downloaded is never cut off.
    maxLines: 3,
  );
}

/// Shows a dialog of "Models on this device" ([DeviceModelConsent], [DeviceModelQuestion]) with
/// the chat's theme and labels, at most [maxWidth] wide. True only on its confirm button; a tap
/// outside, Esc or Cancel is a no.
Future<bool?> showDeviceModelDialog(
  BuildContext context, {
  required WidgetBuilder builder,
  double maxWidth = deviceModelDialogWidth,
}) {
  final theme = AgentChatTheme.of(context);
  final labels = AgentLabels.of(context);
  return showDialog<bool>(
    context: context,
    builder: (ctx) => AgentChatThemeScope(
      theme: theme,
      child: AgentLabelsScope(
        labels: labels,
        child: Dialog(
          backgroundColor: theme.bg,
          insetPadding: const EdgeInsets.all(16),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: BorderSide(color: theme.border),
          ),
          child: ConstrainedBox(
            constraints: BoxConstraints(maxWidth: maxWidth),
            child: Builder(builder: builder),
          ),
        ),
      ),
    ),
  );
}

/// A question with Cancel and one confirm button (the delete question). Pops true only on the
/// confirm.
class DeviceModelQuestion extends StatelessWidget {
  const DeviceModelQuestion({
    super.key,
    required this.text,
    required this.confirm,
    this.title,
    this.confirmKey,
    this.danger = false,
    this.children = const [],
  });
  final String? title;
  final String text;
  final String confirm;
  final Key? confirmKey;
  final bool danger;

  /// More under the text (a licence and its link).
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    // The words scroll, the buttons stay in view (as a dialog's actions do).
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Flexible(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 0),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (title != null) ...[
                  Semantics(
                    header: true,
                    child: Text(title!, style: t.text(size: 18, weight: FontWeight.w600)),
                  ),
                  const SizedBox(height: 12),
                ],
                Text(text, style: t.text(size: 15, color: t.fg)),
                for (final c in children) ...[const SizedBox(height: 8), c],
              ],
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
          child: Wrap(
            alignment: WrapAlignment.end,
            spacing: 10,
            runSpacing: 10,
            children: [
              DeviceModelButton(
                label: l.t('cancel'),
                onPressed: () => Navigator.of(context).pop(false),
              ),
              DeviceModelButton(
                key: confirmKey,
                label: confirm,
                filled: true,
                danger: danger,
                onPressed: () => Navigator.of(context).pop(true),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// The consent before a model is fetched: its size, the hosts it comes from, the host's words,
/// its licence. Pops true only on "Download".
class DeviceModelConsent extends StatelessWidget {
  const DeviceModelConsent({
    super.key,
    required this.model,
    required this.size,
    this.hosts = const [],
    this.text,
    this.extra,
    this.onOpenLink,
  });
  final DeviceModelInfo model;

  /// Its size as the list writes it.
  final String size;
  final List<String> hosts;
  final String Function(DeviceModelInfo model, String size)? text;
  final List<Widget> Function(BuildContext context, DeviceModelInfo model)? extra;
  final void Function(String url)? onOpenLink;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final body = t.text(size: 14, color: t.fg);
    final licence = model.licence;
    final url = licence?.url;
    final open = onOpenLink;
    final words = text?.call(model, size) ?? l.t('dm.consentText', {'size': size});
    return DeviceModelQuestion(
      title: l.t('dm.consentTitle', {'model': model.name}),
      text: words,
      confirm: l.t('dm.consentOk', {'size': size}),
      confirmKey: deviceModelConsentOk,
      children: [
        if (model.consentNote case final note?) Text(note, style: body),
        if (hosts.isNotEmpty) Text(l.t('dm.consentFrom', {'hosts': hosts.join(', ')}), style: body),
        ...?extra?.call(context, model),
        if (licence?.name != null)
          Text('${l.t('dm.consentLicence')} ${licence!.name}', style: body),
        if (url != null && open != null)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: ChatLinkButton(
              label: l.t('dm.licenceOnCard'),
              fontSize: 14,
              onPressed: () => open(url),
            ),
          ),
        if (model.fit != DeviceModelFit.ok && model.fitNote != null)
          Text(model.fitNote!, style: body.copyWith(color: t.warn)),
      ],
    );
  }
}

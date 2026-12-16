// "Search by meaning" in Settings → Memory, under the index's switch, as the app draws it
// (`ui/settings/MemorySection.tsx`' `SemanticSearch` over `CapabilityPicker`): what it does, the
// switch (off until turned on), why it turned itself off, the provider and its embedding model
// attached under it, what is sent where, the estimate, the switch to another model asked first,
// and the progress with Stop / Resume / Try again; "On this device" among the providers, with its
// model, its download (consent first) and "Manage downloads" (`device/device_ui.dart`). English as
// the app's `en.ts` (`ks.sem*`).

import 'package:dudko_agent/dudko_agent.dart' show ModelInfo;
import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'device/catalog.dart';
import 'device/device_ui.dart';
import 'embed.dart';
import 'semantic.dart';
import 'vectors.dart';
import '../app/i18n.dart';

// ── the app's words (`ks.sem*`) ──

String get semLead => tr('ks.semLead');
String get semOn => tr('ks.semTitle');
String get semNoProvider => tr('ks.semNoProvider');
String get semModel => tr('ks.semModel');
String semNoModel(String provider) => tr('ks.semNoModel', {'provider': provider});
String semNoAuto(String provider) => tr('ks.semNoAuto', {'provider': provider});
String semUnread(String provider) => tr('ks.semUnread', {'provider': provider});
String semOffProvider(String provider) => tr('ks.semOffProvider', {'provider': provider});
String semOffModel(String provider, String model) =>
    tr('ks.semOffModel', {'provider': provider, 'model': model});
String get semOffUnsaved => tr('ks.semOffUnsaved');
String semSends(String provider, String model) =>
    tr('ks.semSends', {'provider': provider, 'model': model});
String semSwitchAsk(String provider, String model) =>
    tr('ks.semSwitchAsk', {'provider': provider, 'model': model});
String get semSwitch => tr('ks.semSwitch');
String semCost(String tokens, String cost) => tr('ks.semCost', {'tokens': tokens, 'cost': cost});
String semCostUnknown(String tokens) => tr('ks.semCostUnknown', {'tokens': tokens});
String semProgress(int embedded, int chunks) =>
    tr('ks.semProgress', {'embedded': embedded, 'chunks': chunks});
Map<String, String> get _stateText => {
  'starting': tr('ks.semStarting'),
  'building': tr('ks.semBuilding'),
  'waiting': tr('ks.semWaiting'),
  'done': tr('ks.semDone'),
  'paused': tr('ks.semPaused'),
  'full': tr('ks.semFull', {'max': EmbeddingLimits.maxVectors}),
};
String semFailed(String reason) => tr('ks.semFailed', {'reason': reason});
Map<String, String> get semFailure => {
  'refused': tr('ks.semFail.refused'),
  'quota': tr('ks.semFail.quota'),
  'no-balance': tr('ks.semFail.noBalance'),
  'not-offered': tr('ks.semFail.notOffered'),
  'network': tr('ks.semFail.network'),
  'unusable': tr('ks.semFail.unusable'),
  'failed': tr('ks.semFail.failed'),
  'device-missing': tr('ks.semFail.deviceMissing'),
  'device-failed': tr('ks.semFail.deviceFailed'),
  // The demo's own: the consent before anything goes to a provider (`privacy/`).
  'consent': tr('fl.sem.consent'),
};
String get semQueryFailed => tr('ks.semQueryFailed');
String semSent(String tokens, {required bool about}) =>
    tr(about ? 'ks.semSentAbout' : 'ks.semSent', {'tokens': tokens});

/// A count of tokens as the app writes it (`Intl.NumberFormat` compact, one decimal): 999,
/// 1.2K, 12.3K, 1.5M.
String compactTokens(int n) {
  if (trCompact(n) case final s?) return s;
  String one(double v, String unit) {
    final r = (v * 10).round() / 10;
    return '${r == r.roundToDouble() ? r.round() : r}$unit';
  }

  if (n < 1000) return '$n';
  if (n < 999950) return one(n / 1000, 'K');
  if (n < 999950000) return one(n / 1000000, 'M');
  return one(n / 1000000000, 'B');
}

/// US dollars as the app writes them (`Intl.NumberFormat` currency): $0.15, `< $0.01`.
String usd(double v) {
  if (v < 0.01) return '< \$0.01';
  final fixed = v.toStringAsFixed(2);
  final dot = fixed.indexOf('.');
  final whole = fixed
      .substring(0, dot)
      .replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  return '\$$whole${fixed.substring(dot)}';
}

/// A provider's listing as Settings reads it (null: not read yet).
typedef SemanticListing = ({List<ModelInfo> models, bool unread});

/// Search by meaning, under the index's switch (shown only with the index on).
class SemanticSearch extends StatefulWidget {
  const SemanticSearch({
    super.key,
    required this.on,
    required this.connected,
    required this.provider,
    required this.model,
    required this.stopped,
    required this.listingOf,
    required this.settled,
    required this.nameOf,
    required this.progress,
    required this.onSuggest,
    required this.onTurnOn,
    required this.onOff,
    required this.onRefresh,
    required this.onStop,
    required this.onResume,
    required this.onRetry,
    this.device,
  });

  /// "On this device" - absent where this build runs no model on the device.
  final DeviceChoice? device;

  final bool on;

  /// The connected cloud providers.
  final List<String> connected;

  /// On: the provider and model saved. Off: Settings' suggestion (the person's pick, else the
  /// chat's provider, else the first that can; the model '' : the provider's default).
  final String? provider;
  final String model;

  /// Why it turned itself off (shown while off).
  final SemanticOff? stopped;
  final SemanticListing? Function(String provider) listingOf;

  /// Whether that provider's listing was read and is not being read again.
  final bool Function(String provider) settled;
  final String Function(String provider) nameOf;
  final ValueListenable<SemanticProgress> progress;

  /// Off: another provider or model shown ('' : the default).
  final void Function(String provider, String model) onSuggest;

  /// Turn it on with (or switch it to) this provider's model: the person's consent first.
  final void Function(String provider, String model) onTurnOn;
  final VoidCallback onOff;
  final ValueChanged<String> onRefresh;
  final VoidCallback onStop;
  final VoidCallback onResume;
  final VoidCallback onRetry;

  @override
  State<SemanticSearch> createState() => _SemanticSearchState();
}

class _SemanticSearchState extends State<SemanticSearch> {
  /// On: another provider or model chosen, not switched to yet.
  ({String provider, String? model})? _draft;

  /// "On this device" shown while nothing of it is the selection yet (its model not here).
  var _deviceShown = false;

  /// The device's model picked but not here: its download (consent first) attached to the picker.
  var _pending = false;

  @override
  void initState() {
    super.initState();
    widget.device?.listenable.addListener(_onDevice);
  }

  @override
  void didUpdateWidget(SemanticSearch old) {
    super.didUpdateWidget(old);
    if (!widget.on) _draft = null;
    if (old.device?.controller != widget.device?.controller) {
      old.device?.listenable.removeListener(_onDevice);
      widget.device?.listenable.addListener(_onDevice);
    }
  }

  @override
  void dispose() {
    widget.device?.listenable.removeListener(_onDevice);
    super.dispose();
  }

  /// The device's model changed: a pending one whole on the device becomes the selection.
  void _onDevice() {
    final d = widget.device;
    if (!mounted || d == null) return;
    if (_pending && d.status.ready) {
      _pending = false;
      _selectDevice();
    }
    setState(() {});
  }

  /// The device's model, here, becomes the one shown (off) or switched to (on).
  void _selectDevice() {
    final d = widget.device!;
    if (widget.on) {
      _choose(deviceProvider, d.model.id);
    } else {
      widget.onSuggest(deviceProvider, d.model.id);
    }
  }

  void _chooseProvider(String id) {
    final d = widget.device;
    setState(() => _pending = false);
    if (id != deviceProvider || d == null) {
      setState(() => _deviceShown = false);
      if (widget.on) {
        _choose(id, null);
      } else {
        widget.onSuggest(id, '');
      }
      return;
    }
    setState(() => _deviceShown = true);
    if (d.status.ready) {
      _selectDevice();
    } else if (!widget.on) {
      // Off, the provider is only shown: no model here yet turns on nothing.
      widget.onSuggest(deviceProvider, '');
    }
  }

  void _pickDevice() {
    final d = widget.device!;
    if (d.status.ready) {
      setState(() => _pending = false);
      _selectDevice();
    } else {
      setState(() => _pending = true);
    }
  }

  void _choose(String provider, String? model) {
    final same = provider == widget.provider && (model ?? widget.model) == widget.model;
    setState(() => _draft = same ? null : (provider: provider, model: model));
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final w = widget;
    final on = w.on;
    final able = w.connected.where(canEmbed).toList();
    final draft = _draft;
    final device = w.device;
    final embeds = draft?.provider ?? w.provider;
    final onDevice = device != null && embeds == deviceProvider;
    final deviceReady = device != null && device.status.ready;
    final deviceLabel = device?.model.label ?? '';
    // The provider SHOWN: the selection's, or "On this device" while the person looks at it.
    final shown = device != null && (onDevice || _deviceShown) ? deviceProvider : embeds;
    final shownDevice = shown == deviceProvider;
    // Only a model that is here is the one shown (off) or switched to (on).
    final chosenDevice = onDevice && (deviceReady || on);
    final provider = embeds == deviceProvider ? null : embeds;
    final listing = provider == null ? null : w.listingOf(provider);
    final listed = listing?.models ?? const <ModelInfo>[];
    final override = draft != null ? draft.model : (w.model.isEmpty ? null : w.model);
    final pick = provider == null ? null : pickEmbeddingModel(provider, listed, override);
    final auto = provider == null ? null : pickEmbeddingModel(provider, listed);
    final candidates = provider == null ? const <ModelInfo>[] : embeddingModels(provider, listed);
    final settled = provider != null && w.settled(provider);
    final unread = listing?.unread ?? false;
    final name = provider == null ? '' : w.nameOf(provider);
    final unable = able.isEmpty && device == null;
    final small = look.text(size: 14, color: look.muted).copyWith(height: 1.55);
    Widget label(String text) =>
        Text(text, style: look.text(weight: const FontWeight(550)).copyWith(height: 1.55));
    // `.capick__attached`: the model under the provider, a line of the strong border at its start.
    Widget attached(List<Widget> children) => Container(
      margin: const EdgeInsetsDirectional.only(start: 12),
      padding: const EdgeInsetsDirectional.only(start: 12),
      decoration: BoxDecoration(
        border: BorderDirectional(start: BorderSide(color: look.borderStrong, width: 2)),
      ),
      child: Gapped(gap: 8, children: children),
    );
    final stopped = on ? null : w.stopped;
    return ValueListenableBuilder<SemanticProgress>(
      valueListenable: w.progress,
      builder: (context, progress, _) {
        final tokens = on && draft == null && progress.state != 'off'
            ? progress.pendingTokens
            : progress.tokens;
        final estimate = provider != null && pick != null
            ? embeddingEstimate(provider, pick.model.id, tokens, pick.model)
            : null;
        final stateText = on ? _stateText[progress.state] : null;
        // No Semantics of its own: a labelled container would take in the switch's toggle and be
        // read as one switch the size of the section.
        return KeyedSubtree(
          key: const ValueKey('semantic-search'),
          child: Gapped(
            gap: 12,
            children: [
              Text(semLead, style: small),
              SwitchRow(
                key: const ValueKey('semantic-switch'),
                label: semOn,
                value: on && !unable,
                onChanged:
                    unable || (!on && !(onDevice ? deviceReady : provider != null && pick != null))
                    ? null
                    : (next) {
                        if (!next) return w.onOff();
                        if (onDevice) {
                          if (deviceReady) w.onTurnOn(deviceProvider, device.model.id);
                        } else if (provider != null && pick != null) {
                          w.onTurnOn(provider, pick.model.id);
                        }
                      },
              ),
              if (stopped != null)
                AppNote(key: const ValueKey('semantic-stopped'), switch (stopped.reason) {
                  'unsaved' => semOffUnsaved,
                  'device' => semOffDevice,
                  'model' => semOffModel(w.nameOf(stopped.provider ?? ''), stopped.model ?? ''),
                  _ => semOffProvider(w.nameOf(stopped.provider ?? '')),
                }),
              // No provider that embeds: said - and the model on this device is still offered.
              if (able.isEmpty) AppNote(semNoProvider, key: ValueKey('semantic-unable')),
              if (!unable)
                Gapped(
                  gap: 8,
                  children: [
                    Gapped(
                      gap: 6,
                      children: [
                        label(tr('chat.provider')),
                        SelectBox<String>(
                          key: const ValueKey('semantic-provider'),
                          app: true,
                          value: shown ?? '',
                          semanticLabel: tr('chat.provider'),
                          options: [
                            if (shown == null) SelectOption('', tr('fl.sem.chooseProvider')),
                            for (final id in [
                              if (provider != null && !able.contains(provider)) provider,
                              ...able,
                            ])
                              SelectOption(id, w.nameOf(id)),
                            if (device != null) SelectOption(deviceProvider, odTitle),
                          ],
                          onChanged: (id) {
                            if (id.isEmpty) return;
                            _chooseProvider(id);
                          },
                        ),
                      ],
                    ),
                    if (shownDevice && device != null) ...[
                      attached([
                        Gapped(
                          gap: 6,
                          children: [
                            label(semModel),
                            SelectBox<String>(
                              key: const ValueKey('semantic-device-model'),
                              app: true,
                              value: _pending || chosenDevice ? device.model.id : '',
                              semanticLabel: semModel,
                              options: [
                                if (!chosenDevice && !_pending) SelectOption('', pickChoose),
                                SelectOption(
                                  device.model.id,
                                  deviceRowText(device.model, device.status, chosen: chosenDevice),
                                ),
                              ],
                              onChanged: (id) {
                                if (id.isNotEmpty) _pickDevice();
                              },
                            ),
                          ],
                        ),
                      ]),
                      if (onDevice &&
                          !_pending &&
                          !deviceReady &&
                          on &&
                          device.status.phase != 'unknown' &&
                          device.status.phase != 'downloading')
                        // The model chosen went away: said, with ONE click to download it again.
                        Gapped(
                          key: const ValueKey('semantic-needs'),
                          gap: 8,
                          children: [
                            AppNote(pickNeedsNote(deviceLabel)),
                            Align(
                              alignment: AlignmentDirectional.centerStart,
                              child: AppButton(
                                key: const ValueKey('semantic-redownload'),
                                label: pickRedownload(formatModelSize(device.model.bytes)),
                                primary: true,
                                onPressed: () => setState(() => _pending = true),
                              ),
                            ),
                          ],
                        ),
                      if (_pending)
                        Gapped(
                          key: const ValueKey('semantic-pending'),
                          gap: 8,
                          children: [
                            DeviceDownloadCard(
                              device: device,
                              onCancel: () => setState(() => _pending = false),
                            ),
                            Align(
                              alignment: AlignmentDirectional.centerStart,
                              child: LinkLine(
                                pickKeep,
                                key: const ValueKey('semantic-keep'),
                                onTap: () => setState(() => _pending = false),
                              ),
                            ),
                          ],
                        ),
                    ],
                    if (!shownDevice && provider != null && candidates.isNotEmpty)
                      attached([
                        Gapped(
                          gap: 6,
                          children: [
                            label(semModel),
                            SelectBox<String>(
                              key: const ValueKey('semantic-model'),
                              app: true,
                              value: pick != null && (on || pick.chosen) ? pick.model.id : '',
                              semanticLabel: semModel,
                              options: [
                                if (!on || pick == null)
                                  SelectOption(
                                    '',
                                    auto != null
                                        ? tr('img.auto', {'model': auto.model.label})
                                        : tr('tiers.chooseHere'),
                                  ),
                                for (final m in candidates)
                                  SelectOption(
                                    m.id,
                                    m.label == m.id ? m.id : '${m.label} · ${m.id}',
                                  ),
                              ],
                              onChanged: (id) {
                                if (on) {
                                  _choose(provider, id.isEmpty ? auto?.model.id : id);
                                } else {
                                  w.onSuggest(provider, id);
                                }
                              },
                            ),
                          ],
                        ),
                        if (auto == null && pick == null)
                          AppNote(semNoAuto(name), key: const ValueKey('semantic-no-auto')),
                      ]),
                    if (!shownDevice &&
                        provider != null &&
                        settled &&
                        candidates.isEmpty &&
                        !unread)
                      AppNote(semNoModel(name), key: const ValueKey('semantic-no-model')),
                    if (!shownDevice && provider != null && settled && unread)
                      Gapped(
                        key: const ValueKey('semantic-unread'),
                        gap: 8,
                        children: [
                          AppNote(semUnread(name)),
                          Align(
                            alignment: AlignmentDirectional.centerStart,
                            child: AppButton(
                              label: tr('tiers.refresh'),
                              onPressed: () => w.onRefresh(provider),
                            ),
                          ),
                        ],
                      ),
                  ],
                ),
              if (!unable && shownDevice)
                onDevice && deviceReady
                    ? AppNote(odSemNote(deviceLabel), key: const ValueKey('semantic-sends-device'))
                    : Text(
                        pickDeviceLead,
                        key: const ValueKey('semantic-device-first'),
                        style: small,
                      ),
              if (!unable &&
                  device != null &&
                  (shownDevice || onDevice) &&
                  (deviceReady || device.status.phase == 'stopped'))
                DeviceManage(device: device),
              if (!unable && provider != null && pick != null && draft == null)
                AppNote(semSends(name, pick.model.label), key: const ValueKey('semantic-sends')),
              if (!unable && draft != null && provider != null && pick != null)
                AppNote(
                  semSwitchAsk(name, pick.model.label),
                  key: const ValueKey('semantic-switch-ask'),
                ),
              if (!unable && draft != null && onDevice)
                AppNote(odSemSwitchAsk(deviceLabel), key: const ValueKey('semantic-switch-ask')),
              if (!unable && estimate != null && tokens > 0)
                Text(
                  estimate.usd != null
                      ? semCost(compactTokens(estimate.tokens), usd(estimate.usd!))
                      : semCostUnknown(compactTokens(estimate.tokens)),
                  key: const ValueKey('semantic-estimate'),
                  style: small,
                ),
              if (on && draft != null)
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    AppButton(
                      key: const ValueKey('semantic-switch-confirm'),
                      label: onDevice ? odSemSwitch : semSwitch,
                      primary: true,
                      onPressed: onDevice
                          ? (!deviceReady
                                ? null
                                : () {
                                    setState(() => _draft = null);
                                    w.onTurnOn(deviceProvider, device.model.id);
                                  })
                          : provider == null || pick == null
                          ? null
                          : () {
                              setState(() => _draft = null);
                              w.onTurnOn(provider, pick.model.id);
                            },
                    ),
                    AppButton(
                      label: tr('common.cancel'),
                      onPressed: () => setState(() => _draft = null),
                    ),
                  ],
                ),
              if (on && !unable && draft == null)
                Gapped(
                  key: const ValueKey('semantic-progress'),
                  gap: 8,
                  children: [
                    if (progress.state != 'off' && progress.state != 'starting')
                      Text(
                        semProgress(progress.embedded, progress.chunks),
                        key: const ValueKey('semantic-count'),
                        style: look.text(size: 14).copyWith(height: 1.55),
                      ),
                    if (stateText != null)
                      Text(
                        stateText,
                        key: ValueKey('semantic-state-${progress.state}'),
                        style: small,
                      ),
                    if (progress.state == 'failed')
                      AppNote(
                        semFailed(
                          semFailure[progress.failure ?? 'failed'] ?? semFailure['failed']!,
                        ),
                        key: const ValueKey('semantic-state-failed'),
                      ),
                    if (progress.queryFailed) AppNote(semQueryFailed),
                    if (progress.sentTokens > 0)
                      Text(
                        semSent(compactTokens(progress.sentTokens), about: progress.estimated),
                        key: const ValueKey('semantic-sent'),
                        style: small,
                      ),
                    if (progress.state == 'building' || progress.state == 'waiting')
                      _action('semantic-stop', tr('pdf.scanStop'), w.onStop),
                    if (progress.state == 'paused')
                      _action('semantic-resume', tr('ks.semResume'), w.onResume),
                    if (progress.state == 'failed')
                      _action('semantic-retry', tr('ks.semRetry'), w.onRetry),
                  ],
                ),
            ],
          ),
        );
      },
    );
  }

  Widget _action(String key, String text, VoidCallback onPressed) => Align(
    alignment: AlignmentDirectional.centerStart,
    child: AppButton(key: ValueKey(key), label: text, onPressed: onPressed),
  );
}

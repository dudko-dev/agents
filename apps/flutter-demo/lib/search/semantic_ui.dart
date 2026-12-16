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

// ── the app's words (`ks.sem*`) ──

const semLead =
    'Also finds what you mean, not only the words you type: “the invoice from the plumber” can '
    'find a note about “payment for the pipe repair”. It needs a connected provider that makes '
    'embeddings, or a model downloaded to this device, and it is off until you turn it on.';
const semOn = 'Search by meaning';
const semNoProvider =
    'None of your connected providers makes embeddings here (Google, OpenAI, OpenRouter and Qwen '
    'do). Connect one of them to turn this on; search by words works as it is.';
const semModel = 'Embedding model';
String semNoModel(String provider) => '$provider lists no embedding model for this key.';
String semNoAuto(String provider) =>
    'No model of $provider is chosen automatically here (only a paid one made for many '
    'languages, with room for a long part, would be): choose one to turn this on.';
String semUnread(String provider) =>
    'The embedding models of $provider could not be read just now: nothing is sent until they '
    'are. Search by words works as it is.';
String semOffProvider(String provider) =>
    'Search by meaning turned itself off: $provider, which made the vectors, is no longer '
    'connected or can no longer make them. Nothing was sent to another provider, and the vectors '
    'were deleted. Turn it on again to choose who makes them.';
String semOffModel(String provider, String model) =>
    'Search by meaning turned itself off: $model is no longer in the list of models of $provider. '
    'Nothing was sent to another model, and the vectors were deleted. Turn it on again to choose '
    'a model.';
const semOffUnsaved =
    'Search by meaning turned itself off: no provider was saved to make the vectors. Nothing was '
    'sent to another provider, and the vectors were deleted. Turn it on again to choose who makes '
    'them.';
String semSends(String provider, String model) =>
    'On, the text of your indexed files and chats is sent to $provider ($model) with your key, a '
    'few parts at a time, and turned into vectors - lists of numbers that stand for the meaning. '
    'Each search sends its query too. The vectors stay on this device; a backup does not carry '
    'them (they are made again from the text). Off deletes them.';
String semSwitchAsk(String provider, String model) =>
    'Switch to $provider ($model)? The text of your whole index is sent to it again with your '
    'key, and the vectors made so far are deleted.';
const semSwitch = 'Switch and send again';
String semCost(String tokens, String cost) =>
    'To send for what the index holds now: about $tokens tokens, about $cost at the provider’s '
    'list price.';
String semCostUnknown(String tokens) =>
    'To send for what the index holds now: about $tokens tokens.';
String semProgress(int embedded, int chunks) =>
    'Parts of the index with vectors: $embedded of $chunks.';
const _stateText = {
  'starting': 'Starts when a chat is open.',
  'building': 'Making vectors, a few parts at a time…',
  'waiting': 'The provider’s per-minute limit was reached: trying again in a minute.',
  'done': 'Ready: the whole index is searched by meaning too.',
  'paused': 'Stopped: nothing is sent until you resume (or open the app again).',
  'full':
      'The cap of ${EmbeddingLimits.maxVectors} vectors is reached: the rest of the index is '
      'searched by words only.',
};
String semFailed(String reason) => 'Stopped: $reason Search by words works as before.';
const semFailure = {
  'refused': 'the provider refused the key.',
  'quota': 'the provider’s quota was reached.',
  'no-balance': 'the account has no balance left.',
  'not-offered': 'this model is not available to this key.',
  'network': 'the provider did not answer.',
  'unusable':
      'the model sent vectors that cannot be kept (another size than asked for, or than the ones '
      'kept): choose another embedding model.',
  'failed': 'the provider’s answer could not be used.',
  'device-missing': 'the model is not on this device any more.',
  'device-failed': 'the model on this device could not run (the browser may be short of memory).',
  // The demo's own: the consent before anything goes to a provider (`privacy/`).
  'consent':
      'this provider is not allowed to receive your text (Settings → App and data → Your data).',
};
const semQueryFailed = 'The last search could not use meaning, so it searched by words only.';
String semSent(String tokens, {required bool about}) =>
    'Sent from this page so far: ${about ? 'about ' : ''}$tokens tokens.';

/// A count of tokens as the app writes it (`Intl.NumberFormat` compact, one decimal): 999,
/// 1.2K, 12.3K, 1.5M.
String compactTokens(int n) {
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
              if (able.isEmpty) const AppNote(semNoProvider, key: ValueKey('semantic-unable')),
              if (!unable)
                Gapped(
                  gap: 8,
                  children: [
                    Gapped(
                      gap: 6,
                      children: [
                        label('Provider'),
                        SelectBox<String>(
                          key: const ValueKey('semantic-provider'),
                          app: true,
                          value: shown ?? '',
                          semanticLabel: 'Provider',
                          options: [
                            if (shown == null) const SelectOption('', 'Choose a provider…'),
                            for (final id in [
                              if (provider != null && !able.contains(provider)) provider,
                              ...able,
                            ])
                              SelectOption(id, w.nameOf(id)),
                            if (device != null) const SelectOption(deviceProvider, odTitle),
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
                                if (!chosenDevice && !_pending) const SelectOption('', pickChoose),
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
                                    auto != null ? 'Automatic: ${auto.model.label}' : 'Choose here',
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
                              label: 'Refresh',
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
                    AppButton(label: 'Cancel', onPressed: () => setState(() => _draft = null)),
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
                    if (progress.queryFailed) const AppNote(semQueryFailed),
                    if (progress.sentTokens > 0)
                      Text(
                        semSent(compactTokens(progress.sentTokens), about: progress.estimated),
                        key: const ValueKey('semantic-sent'),
                        style: small,
                      ),
                    if (progress.state == 'building' || progress.state == 'waiting')
                      _action('semantic-stop', 'Stop', w.onStop),
                    if (progress.state == 'paused')
                      _action('semantic-resume', 'Resume', w.onResume),
                    if (progress.state == 'failed')
                      _action('semantic-retry', 'Try again', w.onRetry),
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

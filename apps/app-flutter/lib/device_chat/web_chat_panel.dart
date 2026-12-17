// "Chat on this device" in the web build, WebLLM's part (under the browser's own model): the web
// app's OnDeviceSetup in Flutter - what the graphics chip can run, found out from WebGPU before
// anything is offered; the short list (about 4B parameters and up) and "Show all models"; each
// model's size, memory, build, window and licence, or why it does not run here; a consent before a
// download (its size, where from, that it stays here, the licence and its link); the progress with
// Stop; whether the browser keeps it; Delete; and "Use it for the chat". The web app's own words
// (`device.*`) where it has them.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart' show confirmDialog;
import '../app/i18n.dart';
import '../search/device/catalog.dart' show formatModelSize;
import '../settings/controls.dart';
import '../settings/look.dart';
import 'catalogue.dart';
import 'web_chat.dart';

const _mib = 1024 * 1024;

/// A window as the rows say it: "16k".
String _thousands(int tokens) => '${(tokens / 1024).round()}k';

/// Why a row does not run here, in the web app's words.
String webChatFitText(WebChatRow row) => switch (row.fit) {
  WebChatFit.ok => '',
  WebChatFit.f16 => tr('device.noF16'),
  WebChatFit.memory => tr('device.tooBig'),
  WebChatFit.unknownMemory => tr('device.unknownRow'),
  WebChatFit.smallWindow => tr('device.windowTooSmall', {
    'window': _thousands(row.record.maxWindow),
    'need': _thousands(webChatMinWindow),
  }),
  WebChatFit.windowMemory =>
    (row.window.affordable ?? 0) >= 1024
        ? tr('device.windowMemory', {
            'window': _thousands(row.window.affordable!),
            'need': _thousands(webChatMinWindow),
          })
        : tr('device.tooBig'),
};

/// A failed download's words.
String webChatFailureText(String? failure) => switch (failure) {
  'network' => tr('device.failedNetwork'),
  'gpu' => tr('device.failedGpu'),
  'stopped' => tr('device.stopped'),
  _ => tr('device.failed'),
};

/// What WebGPU said, when it is not "go ahead" (null: nothing to say).
String? webChatNotice(WebDeviceChat chat) {
  if (chat.failedToOpen) return tr('fl.wc.unavailable');
  final probe = chat.probe;
  if (probe == null) return tr('device.checking');
  return switch (probe.kind) {
    WebGpuProbeKind.noWebgpu => tr('fl.wc.noWebgpu'),
    WebGpuProbeKind.noAdapter || WebGpuProbeKind.limits => tr('fl.wc.noAdapter'),
    WebGpuProbeKind.ok =>
      probe.gpu!.memoryMB == null
          ? tr('device.memoryUnknown', {'limit': formatModelSize(webChatUnknownMemoryMB * _mib)})
          : null,
  };
}

class WebChatPanel extends StatefulWidget {
  const WebChatPanel({
    super.key,
    required this.chat,
    required this.loader,
    this.onStart,
    this.onOpenLink,
  });

  final WebDeviceChat chat;

  /// The chat's device controller (the browser's own model and these share it).
  final LocalModelController<OnDeviceLanguageModel> loader;

  /// After a model is loaded for the chat.
  final VoidCallback? onStart;
  final ValueChanged<String>? onOpenLink;

  @override
  State<WebChatPanel> createState() => _WebChatPanelState();
}

class _WebChatPanelState extends State<WebChatPanel> {
  @override
  void initState() {
    super.initState();
    widget.chat.addListener(_changed);
    widget.loader.addListener(_changed);
    unawaited(widget.chat.open());
  }

  @override
  void didUpdateWidget(WebChatPanel old) {
    super.didUpdateWidget(old);
    if (old.chat != widget.chat) {
      old.chat.removeListener(_changed);
      widget.chat.addListener(_changed);
      unawaited(widget.chat.open());
    }
    if (old.loader != widget.loader) {
      old.loader.removeListener(_changed);
      widget.loader.addListener(_changed);
    }
  }

  @override
  void dispose() {
    widget.chat.removeListener(_changed);
    widget.loader.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  /// The consent: its size, where from, that it stays here, the licence. The download only on yes.
  Future<void> _download(WebChatRow row) async {
    final r = row.record;
    final size = formatModelSize(r.download);
    final yes = await confirmDialog(
      context,
      title: tr('device.consentTitle', {'model': r.label}),
      text: tr('device.consentText', {'size': size, 'hosts': webChatDownloadHosts.join(', ')}),
      confirm: tr('device.consentOk', {'size': size}),
      extra: (_) => [_licence(r.licence, consent: true)],
    );
    if (!yes || !mounted) return;
    if (!widget.chat.allow(r.id)) return;
    await widget.chat.download(r.id);
  }

  Future<void> _delete(WebChatRow row) async {
    final yes = await confirmDialog(
      context,
      title: tr('device.delete'),
      text: tr('device.deleteConfirm', {'model': row.record.label}),
      confirm: tr('device.delete'),
      danger: true,
    );
    if (!yes || !mounted) return;
    final loader = widget.loader;
    if (loader.modelId == row.record.id) await loader.unload();
    await widget.chat.delete(row.record.id);
  }

  Future<void> _use(WebChatRow row) async {
    final loader = widget.loader;
    final id = row.record.id;
    loader.modelId = id;
    loader.contextWindowTokens = widget.chat.windowOf(id);
    await loader.load();
    if (loader.modelId == id && loader.ready) widget.onStart?.call();
  }

  Widget _licence(WebChatLicence l, {bool consent = false}) {
    final open = widget.onOpenLink;
    final lead = consent ? tr('device.consentLicence') : tr('device.licenceLabel');
    final name = l.name ?? tr('device.licenceOnCard');
    return Gapped(
      gap: 4,
      children: [
        Wrap(
          spacing: 6,
          runSpacing: 2,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Note(lead),
            if (open == null) Note(name) else LinkLine('$name \u2197', onTap: () => open(l.url)),
          ],
        ),
        if (l.commercial == 'no') Note(tr('device.nonCommercial'), tone: NoteTone.warn),
        if (l.commercial == 'limited') Note(tr('device.commercialLimited'), tone: NoteTone.warn),
      ],
    );
  }

  Widget _row(WebChatRow row, DemoLook look) {
    final chat = widget.chat;
    final loader = widget.loader;
    final r = row.record;
    final id = r.id;
    final state = chat.states[id];
    final busy = chat.busy?.id == id ? chat.busy : null;
    final runs = row.fit == WebChatFit.ok;
    final mine = loader.modelId == id;
    final memory = (row.window.ok ? row.window.vram! : r.vram) * _mib;
    final notes = [
      if (row.window.ok) tr('device.window', {'window': _thousands(row.window.window!)}),
      tr('device.bits', {'bits': '${r.bits}'}),
      if (r.window1k) tr('device.window1k'),
      if (row.math32) tr('device.math32'),
    ];
    final downloading = busy?.phase == WebChatPhase.downloading;
    return Container(
      key: ValueKey('web-chat-row-$id'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        border: Border.all(color: look.border),
        borderRadius: BorderRadius.circular(look.radiusSm),
      ),
      child: Gapped(
        gap: 6,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(r.label, style: look.text(size: 15, weight: FontWeight.w600)),
              if (state == 'downloaded')
                Note(tr('device.downloaded'), tone: NoteTone.ok)
              else if (state == 'partial')
                Note(tr('device.partial')),
            ],
          ),
          Note(
            tr('device.size', {
              'size': formatModelSize(r.download),
              'memory': formatModelSize(memory.round()),
            }),
          ),
          Note(notes.join(' · ')),
          _licence(r.licence),
          if (!runs) Note(webChatFitText(row), tone: NoteTone.warn),
          if (downloading) ...[
            ModelLoadBar(
              progress: busy!.progress,
              text: tr('device.progress', {'percent': '${(busy.progress * 100).round()}'}),
            ),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: PanelButton(
                key: const ValueKey('web-chat-stop'),
                label: tr('device.stop'),
                ghost: true,
                onPressed: chat.stop,
              ),
            ),
          ] else ...[
            if (busy?.phase == WebChatPhase.stopped) Note(tr('device.stopped')),
            if (busy?.phase == WebChatPhase.failed)
              Note(webChatFailureText(busy!.failure), tone: NoteTone.warn),
            if (busy?.phase == WebChatPhase.ready) ...[
              Note(tr('device.ready', {'model': r.label}), tone: NoteTone.ok),
              if (busy!.persistence == 'kept') Note(tr('device.kept')),
              if (busy.persistence == 'may-evict') Note(tr('device.mayEvict')),
            ],
            if (mine && loader.error != null) Note(loader.error!, tone: NoteTone.warn),
            if (mine && loader.loading)
              ModelLoadBar(progress: loader.progress, text: loader.text)
            else if (mine && loader.ready)
              Note(
                tr('fl.dev.loadedWindow', {'window': _thousands(loader.contextWindow ?? 0)}),
                tone: NoteTone.ok,
              ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (state == 'downloaded' && runs && !(mine && (loader.loading || loader.ready)))
                  PanelButton(
                    key: ValueKey('web-chat-use-$id'),
                    label: tr('fl.wc.use'),
                    onPressed: chat.busy?.phase == WebChatPhase.downloading
                        ? null
                        : () => unawaited(_use(row)),
                  ),
                if (mine && loader.ready)
                  PanelButton(
                    label: tr('fl.dev.unload'),
                    ghost: true,
                    onPressed: () => unawaited(loader.unload()),
                  ),
                if (state != 'downloaded' && runs)
                  PanelButton(
                    key: ValueKey('web-chat-download-$id'),
                    label: state == 'partial' ? tr('device.resume') : tr('device.download'),
                    onPressed: chat.busy?.phase == WebChatPhase.downloading
                        ? null
                        : () => unawaited(_download(row)),
                  ),
                if (state != null)
                  PanelButton(
                    key: ValueKey('web-chat-delete-$id'),
                    label: tr('device.delete'),
                    ghost: true,
                    onPressed: chat.busy?.phase == WebChatPhase.downloading
                        ? null
                        : () => unawaited(_delete(row)),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final chat = widget.chat;
    final notice = webChatNotice(chat);
    final rows = chat.rows;
    return Gapped(
      key: const ValueKey('web-chat'),
      gap: 8,
      children: [
        Semantics(
          header: true,
          child: Text(tr('fl.wc.title'), style: look.text(size: 15, weight: FontWeight.w600)),
        ),
        Note(tr('fl.wc.lead')),
        if (notice != null)
          Note(
            notice,
            key: const ValueKey('web-chat-notice'),
            tone: chat.probe == null && !chat.failedToOpen ? NoteTone.muted : NoteTone.warn,
          ),
        for (final row in rows) _row(row, look),
        if (chat.gpu != null)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: PanelButton(
              key: const ValueKey('web-chat-all'),
              label: chat.showAll ? tr('fl.wc.shortList') : tr('device.showAll'),
              ghost: true,
              onPressed: chat.toggleAll,
            ),
          ),
      ],
    );
  }
}

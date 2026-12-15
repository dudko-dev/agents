// A provider's key form, as the app draws it (`apps/app`'s `ui/KeyForm.tsx` under `app.css`):
// `.card.keyform` - the fields stacked 14 px apart (the label above its input, the key hidden
// until the eye shows it, a region where the provider has them), where to get a key, the note
// that the key is checked by asking for the provider's models, the error in words, and Connect
// across the card. Connect CHECKS the key before anything is stored: the listing is read with the
// key typed (`onConnect`), and only a key the provider accepted reaches the vault.

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'providers.dart';
import 'providers.g.dart';
import 'unsaved.dart';

/// `.field`: the label (550) above its control, 6 px apart; a `.hint` under it.
class AppField extends StatelessWidget {
  const AppField({super.key, required this.label, required this.child, this.hint});
  final String label;
  final Widget child;
  final String? hint;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Gapped(
      gap: 6,
      children: [
        Text(label, style: look.text(weight: FontWeight.w600)),
        child,
        if (hint != null) Text(hint!, style: look.text(size: 14, color: look.muted)),
      ],
    );
  }
}

/// `.field__reveal`: the eye inside the field's end, 44 px wide.
class RevealButton extends StatelessWidget {
  const RevealButton({super.key, required this.shown, required this.onToggle});
  final bool shown;
  final VoidCallback onToggle;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final label = shown ? 'Hide' : 'Show';
    return Tooltip(
      message: label,
      child: Semantics(
        button: true,
        toggled: shown,
        label: label,
        excludeSemantics: true,
        child: InkResponse(
          key: const ValueKey('key-reveal'),
          onTap: onToggle,
          containedInkWell: true,
          child: SizedBox(
            width: 44,
            height: 44,
            child: Center(
              child: AwrIcon(
                shown ? AwrIcons.eyeOff : AwrIcons.eye,
                size: 20,
                color: shown ? look.fg : look.muted,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class KeyForm extends StatefulWidget {
  const KeyForm({
    super.key,
    required this.provider,
    required this.onConnect,
    required this.onOpenLink,
    this.region,
  });

  final DemoProvider provider;

  /// The region the form starts on (Qwen, Kimi).
  final String? region;

  /// Check [key] (in [region]) and keep it: null when it was accepted, else what to say.
  final Future<String?> Function(String key, String? region) onConnect;
  final void Function(String href) onOpenLink;

  @override
  State<KeyForm> createState() => _KeyFormState();
}

class _KeyFormState extends State<KeyForm> {
  String _key = '';
  bool _shown = false;
  bool _busy = false;
  String? _error;
  late String? _region = widget.provider.regions.isEmpty
      ? null
      : (widget.region ?? widget.provider.regions.first.value);

  UnsavedInput? _unsaved;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // A key typed and not connected yet is what closing the screen would lose.
    _unsaved = UnsavedInput.maybeOf(context)?..watch(this, () => _key.trim().isNotEmpty);
  }

  @override
  void dispose() {
    _unsaved?.watch(this, null);
    super.dispose();
  }

  Future<void> _connect() async {
    if (_busy) return;
    final key = _key.trim();
    if (key.isEmpty) {
      setState(() => _error = 'Fill in this field.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final error = await widget.onConnect(key, _region);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _error = error;
      // Accepted and stored: nothing typed is left to lose.
      if (error == null) _key = '';
    });
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final p = widget.provider;
    // The app's key form: its placeholder and where to get a key (`providers.g.dart`).
    final page = appProviders.where((a) => a.id == p.id).firstOrNull;
    return AppCard(
      child: Gapped(
        key: ValueKey('key-form-${p.id}'),
        gap: 14,
        children: [
          AppField(
            label: page?.keyLabel ?? 'API key',
            child: TextBox(
              key: const ValueKey('key-input'),
              app: true,
              value: _key,
              obscure: !_shown,
              placeholder: page?.keyPlaceholder,
              semanticLabel: page?.keyLabel ?? 'API key',
              keyboardType: TextInputType.visiblePassword,
              enabled: !_busy,
              onChanged: (v) => setState(() {
                _key = v;
                _error = null;
              }),
              onSubmitted: () => unawaited(_connect()),
              trailing: RevealButton(
                shown: _shown,
                onToggle: () => setState(() => _shown = !_shown),
              ),
            ),
          ),
          if (p.regions.isNotEmpty)
            AppField(
              label: 'Region',
              hint: 'A key works only in the region where it was made.',
              child: SelectBox<String>(
                key: const ValueKey('key-region'),
                app: true,
                semanticLabel: 'Region',
                value: _region ?? p.regions.first.value,
                options: [for (final r in p.regions) SelectOption(r.value, r.label)],
                onChanged: _busy ? null : (v) => setState(() => _region = v),
              ),
            ),
          if (page != null)
            LinkLine('Where to get a key ↗', size: 15, onTap: () => widget.onOpenLink(page.keyUrl)),
          Text(
            'To check the key, the app asks the provider for its list of models. Then the key is '
            'stored encrypted on this device.',
            style: look.text(size: 14, color: look.muted),
          ),
          if (_error != null)
            Semantics(
              liveRegion: true,
              child: Text(
                _error!,
                key: const ValueKey('key-error'),
                style: look.text(color: look.danger),
              ),
            ),
          SizedBox(
            width: double.infinity,
            child: AppButton(
              key: const ValueKey('key-connect'),
              label: _busy ? 'Checking…' : 'Connect',
              primary: true,
              onPressed: _busy ? null : () => unawaited(_connect()),
            ),
          ),
        ],
      ),
    );
  }
}

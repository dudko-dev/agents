// The form of the person's Cloudflare AI Gateway, as the web app draws it (`ui/KeyForm.tsx` with
// the fields of `providers/cloudflare-gateway.ts`): its address, the gateway token and the Access
// service token (both only when the gateway asks for them), the picture model, "Test connection"
// and Connect. Nothing is kept before the gateway answered with its models, and what is typed
// goes to that address only.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../app/key_form.dart' show AppField, RevealButton;
import '../app/unsaved.dart';
import '../app/words.dart' show providerErrorText;
import '../settings/controls.dart';
import '../settings/demo_settings.dart' show storableAddress;
import '../settings/look.dart';
import 'gateway.dart';
import 'probe.dart' show pageOrigin;

/// The page of the gateway's documentation (the web's `GATEWAY_DOCS_URL`).
const gatewayDocsUrl = 'https://developers.cloudflare.com/ai-gateway/';

/// The host's own name for the address the help names on a device (no page, so no origin).
const _appOrigin = 'https://agent.dudko.dev';

/// How many of the listed models "Test connection" names, and of the ones that make pictures.
const _testedNames = 5;
const _testedImages = 20;

String _named(List<String> names, int most) =>
    names.take(most).join(', ') + (names.length > most ? ', …' : '');

class GatewayForm extends StatefulWidget {
  const GatewayForm({
    super.key,
    required this.onConnect,
    required this.onOpenLink,
    this.client,
    this.web = kIsWeb,
  });

  /// The client of the listing (tests).
  final http.Client? client;

  /// Keep what was checked: null when kept, else what to say.
  final Future<String?> Function(GatewayConnection gateway, GatewaySecrets secrets, Listing listing)
  onConnect;
  final void Function(String href) onOpenLink;

  /// A page: it needs a gateway that lets it call (a device does not).
  final bool web;

  @override
  State<GatewayForm> createState() => _GatewayFormState();
}

class _GatewayFormState extends State<GatewayForm> {
  String _url = '';
  String _token = '';
  String _accessId = '';
  String _accessSecret = '';
  String _imageModel = '';
  final Set<String> _shown = {};

  bool _busy = false;
  bool _testing = false;
  bool _missing = false;
  bool _dirty = false;
  String? _error;
  ({String url, List<String> names, List<String> images})? _tested;

  UnsavedInput? _unsaved;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _unsaved = UnsavedInput.maybeOf(context)?..watch(this, () => _dirty);
  }

  @override
  void dispose() {
    _unsaved?.watch(this, null);
    super.dispose();
  }

  void _typed(VoidCallback change) => setState(() {
    change();
    _dirty = true;
    _error = null;
    _tested = null;
  });

  /// What was typed, checked: null when a field keeps it from being used (said on the form).
  ({GatewayConnection gateway, GatewaySecrets secrets})? _read() {
    setState(() {
      _error = null;
      _tested = null;
      _missing = _url.trim().isEmpty;
    });
    if (_missing) return null;
    try {
      final url = gatewayRootUrl(_url.trim());
      // One the settings would not keep (too long, or with a credential in it) is refused here.
      if (storableAddress(url) == null) throw ProviderError('cf-url-invalid');
      final secrets = (
        token: cleanGatewayToken(_token),
        accessId: _accessId.trim(),
        accessSecret: _accessSecret.trim(),
      );
      gatewayHeadersOf(secrets);
      final gateway = GatewayConnection(url: url, imageModel: _imageModel.trim());
      gateway.spec.pictureModel;
      return (gateway: gateway, secrets: secrets);
    } on ProviderError catch (e) {
      _fail(e);
      return null;
    }
  }

  void _fail(Object error) {
    if (!mounted) return;
    setState(() => _error = error is ProviderError ? providerErrorText(error) : tr('err.network'));
  }

  Future<void> _test() async {
    if (_busy || _testing) return;
    final typed = _read();
    if (typed == null) return;
    setState(() => _testing = true);
    try {
      final listing = await listGateway(typed.gateway, typed.secrets, client: widget.client);
      if (mounted) {
        setState(
          () => _tested = (
            url: typed.gateway.url,
            names: [
              for (final m in listing.models)
                if (!m.image) m.label,
            ],
            images: [
              for (final m in listing.models)
                if (m.image) m.label,
            ],
          ),
        );
      }
    } on Object catch (e) {
      _fail(e);
    }
    if (mounted) setState(() => _testing = false);
  }

  Future<void> _connect() async {
    if (_busy || _testing) return;
    final typed = _read();
    if (typed == null) return;
    setState(() => _busy = true);
    Listing? listing;
    try {
      listing = await listGateway(typed.gateway, typed.secrets, client: widget.client);
    } on Object catch (e) {
      _fail(e);
    }
    if (listing != null && mounted) {
      final error = await widget.onConnect(typed.gateway, typed.secrets, listing);
      if (mounted) {
        setState(() {
          _error = error;
          if (error == null) {
            _dirty = false;
            _token = _accessId = _accessSecret = '';
          }
        });
      }
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final busy = _busy || _testing;
    Widget hint(String text) => Text(text, style: look.text(size: 14, color: look.muted));
    // The words are given, not their keys: `tool/gen_i18n.mjs` takes the keys that `tr` is
    // called with by name.
    Widget field(
      String key,
      String label,
      String help,
      String value,
      ValueChanged<String> onChanged, {
      String? placeholder,
      TextInputType? keyboard,
      bool secret = false,
    }) => AppField(
      label: label,
      hint: help,
      child: TextBox(
        key: ValueKey(key),
        app: true,
        value: value,
        obscure: secret && !_shown.contains(key),
        placeholder: placeholder,
        semanticLabel: label,
        keyboardType: secret ? TextInputType.visiblePassword : keyboard,
        enabled: !_busy,
        trailing: secret
            ? RevealButton(
                shown: _shown.contains(key),
                onToggle: () =>
                    setState(() => _shown.contains(key) ? _shown.remove(key) : _shown.add(key)),
              )
            : null,
        onChanged: (v) => _typed(() => onChanged(v)),
        onSubmitted: () => unawaited(_connect()),
      ),
    );
    return AppCard(
      child: Gapped(
        key: const ValueKey('gateway-form'),
        gap: 14,
        children: [
          field(
            'gateway-url',
            tr('cfg.address'),
            tr('cfg.addressHint'),
            _url,
            (v) {
              _url = v;
              _missing = false;
            },
            placeholder: 'https://ai.example.com',
            keyboard: TextInputType.url,
          ),
          if (_missing)
            Semantics(
              liveRegion: true,
              child: Text(
                tr('key.required'),
                key: const ValueKey('gateway-url-missing'),
                style: look.text(color: look.danger),
              ),
            ),
          field(
            'gateway-token',
            tr('cfg.token'),
            tr('cfg.tokenHint'),
            _token,
            (v) => _token = v,
            secret: true,
          ),
          field(
            'gateway-access-id',
            tr('cfg.accessId'),
            tr('cfg.accessIdHint'),
            _accessId,
            (v) => _accessId = v,
            secret: true,
          ),
          field(
            'gateway-access-secret',
            tr('cfg.accessSecret'),
            tr('cfg.accessSecretHint'),
            _accessSecret,
            (v) => _accessSecret = v,
            secret: true,
          ),
          field(
            'gateway-image-model',
            tr('cfg.imageModel'),
            tr('cfg.imageModelHint'),
            _imageModel,
            (v) => _imageModel = v,
            placeholder: '@cf/black-forest-labs/flux-1-schnell',
          ),
          // A page can call only a gateway that lets it; a device calls any.
          if (widget.web) hint(tr('cfg.help', {'origin': pageOrigin() ?? _appOrigin})),
          LinkLine('${tr('cfg.docs')} ↗', size: 15, onTap: () => widget.onOpenLink(gatewayDocsUrl)),
          hint(widget.web ? tr('local.note') : tr('fl.keyNote')),
          if (_error case final error?)
            Semantics(
              liveRegion: true,
              child: Text(
                error,
                key: const ValueKey('gateway-error'),
                style: look.text(color: look.danger),
              ),
            ),
          if (_tested case final tested?)
            AppNote(
              [
                tr('local.testOk', {
                  'url': tested.url,
                  'count': '${tested.names.length}',
                  'models': _named(tested.names, _testedNames),
                }),
                if (tested.images.isNotEmpty)
                  tr('local.testImages', {'models': _named(tested.images, _testedImages)}),
              ].join('\n'),
              key: const ValueKey('gateway-tested'),
            ),
          Wrap(
            alignment: WrapAlignment.end,
            spacing: 8,
            runSpacing: 8,
            children: [
              AppButton(
                key: const ValueKey('gateway-test'),
                label: _testing ? tr('local.testing') : tr('local.test'),
                onPressed: busy ? null : () => unawaited(_test()),
              ),
              AppButton(
                key: const ValueKey('gateway-connect'),
                label: _busy ? tr('key.checking') : tr('key.connect'),
                primary: true,
                onPressed: busy ? null : () => unawaited(_connect()),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

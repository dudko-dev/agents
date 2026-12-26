// The form of one of the person's servers, as the web app draws it (`ui/KeyForm.tsx`'s
// `ServerKeyForm`): its name, address, optional key, how its models call tools, what it can make,
// its extra headers, "Test connection" and Connect - plus a model id that can be typed, for a
// server that does not list the one wanted. A new server, or one edited: then what it holds is
// shown but no secret, and a secret left empty is the stored one only while the address stays
// (`server_edit.dart`).

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show AwrIcon, AwrIcons, ProviderCredentialStore;
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../app/key_form.dart' show AppField, RevealButton;
import '../app/unsaved.dart';
import '../app/words.dart' show providerErrorText;
import '../settings/controls.dart';
import '../settings/look.dart';
import 'own_server.dart';
import 'plain_http.dart';
import 'probe.dart' show pageOrigin;
import 'server_edit.dart';
import 'server_secrets.dart';

/// The most extra headers (the web's `HEADER_LIMITS.count`).
const _maxHeaders = 8;

/// How many of the listed models "Test connection" names (the web's `TESTED_NAMES`), and of the
/// ones that make pictures.
const _testedNames = 5;
const _testedImages = 20;

String _named(List<String> names, int most) =>
    names.take(most).join(', ') + (names.length > most ? ', …' : '');

class _Row {
  _Row(this.id, [this.name = '']);
  final int id;
  String name;
  String value = '';
  bool shown = false;
}

class ServerForm extends StatefulWidget {
  const ServerForm({
    super.key,
    required this.servers,
    required this.id,
    required this.keys,
    required this.onConnect,
    required this.onOpenLink,
    this.stored,
    this.client,
  });

  /// The person's servers (a name is one server's).
  final List<OwnServer> servers;

  /// The id of the server edited, or the one a new server gets.
  final String id;

  /// The server edited (null: a new one).
  final OwnServer? stored;

  final ProviderCredentialStore keys;

  /// The client of the listing (tests).
  final http.Client? client;

  /// Keep what was checked ([listing] null: it listed nothing and a model was typed): null when
  /// kept, else what to say.
  final Future<String?> Function(ServerEdit edit, Listing? listing) onConnect;
  final void Function(String href) onOpenLink;

  @override
  State<ServerForm> createState() => _ServerFormState();
}

class _ServerFormState extends State<ServerForm> {
  late final OwnServer? _stored = widget.stored;
  late String _name = _stored?.name ?? '';
  late String _url = _stored?.url ?? '';
  late bool _native = _stored?.nativeTools ?? false;
  late bool _vision = _stored?.vision ?? false;
  late String _imageModel = _stored?.imageModel ?? '';
  late bool _imageEdits = _stored?.imageEdits ?? false;
  late String _speechModel = _stored?.speechModel ?? '';
  late String _model = _stored?.model ?? '';
  String _key = '';
  bool _keyShown = false;
  final List<_Row> _headers = [];
  int _rows = 0;

  bool _busy = false;
  bool _testing = false;
  bool _missing = false;
  bool _help = false;
  bool _dirty = false;
  String? _error;
  ({String url, List<String> names, List<String> images})? _tested;

  UnsavedInput? _unsaved;

  @override
  void initState() {
    super.initState();
    if (_stored case final stored?) unawaited(_readHeaderNames(stored));
  }

  /// The names of the stored headers (their values stay in the vault).
  Future<void> _readHeaderNames(OwnServer stored) async {
    final Map<String, String> headers;
    try {
      headers = await serverHeaders(widget.keys, stored);
    } catch (_) {
      return;
    }
    if (!mounted || _headers.isNotEmpty) return;
    setState(() {
      for (final name in headers.keys) {
        _headers.add(_Row(_rows++, name));
      }
    });
  }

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

  bool get _nameTaken => serverNameTaken(widget.servers, widget.id, _name);

  ServerDraft get _draft => ServerDraft(
    name: _name,
    url: _url,
    apiKey: _key,
    headers: [for (final r in _headers) (r.name, r.value)],
    nativeTools: _native,
    vision: _vision,
    imageModel: _imageModel,
    imageEdits: _imageEdits,
    speechModel: _speechModel,
    model: _model,
  );

  /// What the form makes now, with the stored secrets read for this one use; null when a field
  /// keeps it from being used (said on the form).
  Future<ServerEdit?> _edit() async {
    setState(() {
      _error = null;
      _tested = null;
      _missing = _url.trim().isEmpty;
    });
    if (_missing || _nameTaken) return null;
    final stored = _stored;
    try {
      return serverOfDraft(
        _draft,
        id: widget.id,
        servers: widget.servers,
        stored: stored,
        storedKey: stored == null ? '' : await serverKey(widget.keys, stored) ?? '',
        storedHeaders: stored == null ? const {} : await serverHeaders(widget.keys, stored),
      );
    } on Object catch (e) {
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
    setState(() => _testing = true);
    final edit = await _edit();
    if (edit != null) {
      try {
        final listing = await listServer(edit, client: widget.client);
        if (mounted) {
          setState(
            () => _tested = (
              url: edit.server.url,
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
    }
    if (mounted) setState(() => _testing = false);
  }

  Future<void> _connect() async {
    if (_busy || _testing) return;
    setState(() => _busy = true);
    final edit = await _edit();
    if (edit != null) {
      Listing? listing;
      var go = true;
      try {
        listing = await listServer(edit, client: widget.client);
      } on Object catch (e) {
        go = e is ProviderError && edit.server.model.isNotEmpty && typedModelSuffices(e);
        if (!go) _fail(e);
      }
      if (go && mounted) {
        final error = await widget.onConnect(edit, listing);
        if (mounted) {
          setState(() {
            _error = error;
            if (error == null) {
              _dirty = false;
              _key = '';
              for (final r in _headers) {
                r.value = '';
              }
            }
          });
        }
      }
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final editing = _stored != null;
    final busy = _busy || _testing;
    Widget hint(String text) => Text(text, style: look.text(size: 14, color: look.muted));
    Widget problem(String text, Key key) => Semantics(
      liveRegion: true,
      child: Text(
        text,
        key: key,
        style: look.text(color: look.danger),
      ),
    );
    Widget field(
      String key,
      String label,
      String value,
      ValueChanged<String> onChanged, {
      String? placeholder,
      TextInputType? keyboard,
      bool obscure = false,
      Widget? trailing,
    }) => TextBox(
      key: ValueKey(key),
      app: true,
      value: value,
      obscure: obscure,
      placeholder: placeholder,
      semanticLabel: label,
      keyboardType: keyboard,
      enabled: !_busy,
      trailing: trailing,
      onChanged: (v) => _typed(() => onChanged(v)),
      onSubmitted: () => unawaited(_connect()),
    );
    Widget select(
      String key,
      String label,
      bool value,
      (String, String) options,
      ValueChanged<bool> onChanged,
    ) => SelectBox<bool>(
      key: ValueKey(key),
      app: true,
      semanticLabel: label,
      value: value,
      options: [SelectOption(false, options.$1), SelectOption(true, options.$2)],
      onChanged: _busy ? null : (v) => _typed(() => onChanged(v)),
    );
    return AppCard(
      child: Gapped(
        key: const ValueKey('server-form'),
        gap: 14,
        children: [
          AppField(
            label: tr('srv.name'),
            hint: tr('srv.nameHint'),
            child: field('server-name', tr('srv.name'), _name, (v) => _name = v),
          ),
          if (_nameTaken) problem(tr('srv.nameTaken'), const ValueKey('server-name-taken')),
          AppField(
            label: tr('key.baseUrl'),
            hint: tr(plainHttpServers ? 'key.baseUrlHintApp' : 'key.baseUrlHint'),
            child: field(
              'server-url',
              tr('key.baseUrl'),
              _url,
              (v) {
                _url = v;
                _missing = false;
              },
              placeholder: 'http://localhost:11434/v1',
              keyboard: TextInputType.url,
            ),
          ),
          if (_missing) problem(tr('key.required'), const ValueKey('server-url-missing')),
          // Said, not asked about: a server on the home network is the usual reason.
          if (plainHttpServers && travelsUnencrypted(_url))
            Text(
              tr('key.plainHttp'),
              key: const ValueKey('server-plain-http'),
              style: look.text(size: 14),
            ),
          AppField(
            label: tr('key.apiKeyOptional'),
            hint: tr('key.apiKeyOptionalHint'),
            child: field(
              'server-key',
              tr('key.apiKeyOptional'),
              _key,
              (v) => _key = v,
              obscure: !_keyShown,
              keyboard: TextInputType.visiblePassword,
              trailing: RevealButton(
                shown: _keyShown,
                onToggle: () => setState(() => _keyShown = !_keyShown),
              ),
            ),
          ),
          if (editing) hint(tr('srv.keepSecret')),
          AppField(
            label: tr('key.headers'),
            hint: tr('key.headersHint'),
            child: Gapped(
              gap: 8,
              children: [
                for (final (i, row) in _headers.indexed) _headerRow(context, i, row, field),
                if (_headers.length < _maxHeaders)
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: AppButton(
                      key: const ValueKey('server-header-add'),
                      label: tr('srv.headerAdd'),
                      small: true,
                      onPressed: _busy ? null : () => setState(() => _headers.add(_Row(_rows++))),
                    ),
                  ),
              ],
            ),
          ),
          if (editing && _headers.isNotEmpty) hint(tr('srv.keepSecret')),
          AppField(
            label: tr('fl.modelId'),
            hint: tr('fl.modelIdHint'),
            child: field('server-model', tr('fl.modelId'), _model, (v) => _model = v),
          ),
          AppField(
            label: tr('key.tools'),
            hint: tr('key.toolsHint'),
            child: select('server-tools', tr('key.tools'), _native, (
              tr('opt.toolsPrompted'),
              tr('opt.toolsNative'),
            ), (v) => _native = v),
          ),
          AppField(
            label: tr('key.images'),
            child: select('server-images', tr('key.images'), _vision, (
              tr('opt.imagesNo'),
              tr('opt.imagesYes'),
            ), (v) => _vision = v),
          ),
          AppField(
            label: tr('key.imageModel'),
            hint: tr('key.imageModelHint'),
            child: field(
              'server-image-model',
              tr('key.imageModel'),
              _imageModel,
              (v) => _imageModel = v,
              placeholder: 'x/z-image-turbo',
            ),
          ),
          AppField(
            label: tr('key.imageEdits'),
            child: select('server-image-edits', tr('key.imageEdits'), _imageEdits, (
              tr('opt.editsNo'),
              tr('opt.editsYes'),
            ), (v) => _imageEdits = v),
          ),
          AppField(
            label: tr('key.speechModel'),
            hint: tr('key.speechModelHint'),
            child: field(
              'server-speech-model',
              tr('key.speechModel'),
              _speechModel,
              (v) => _speechModel = v,
              placeholder: 'tts-1-hd',
            ),
          ),
          if (kIsWeb) _serverHelp(context),
          hint(kIsWeb ? tr('local.note') : tr('fl.keyNote')),
          if (_error case final error?) problem(error, const ValueKey('server-error')),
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
              key: const ValueKey('server-tested'),
            ),
          Wrap(
            alignment: WrapAlignment.end,
            spacing: 8,
            runSpacing: 8,
            children: [
              AppButton(
                key: const ValueKey('server-test'),
                label: _testing ? tr('local.testing') : tr('local.test'),
                onPressed: busy ? null : () => unawaited(_test()),
              ),
              AppButton(
                key: const ValueKey('server-connect'),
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

  /// One header: its name and its value (hidden until the eye shows it), and the cross that takes
  /// it off. On a narrow screen the value goes under the name.
  Widget _headerRow(
    BuildContext context,
    int at,
    _Row row,
    Widget Function(
      String key,
      String label,
      String value,
      ValueChanged<String> onChanged, {
      String? placeholder,
      TextInputType? keyboard,
      bool obscure,
      Widget? trailing,
    })
    field,
  ) {
    final look = DemoLook.read(context);
    final name = field(
      'server-header-name-$at',
      tr('srv.headerName'),
      row.name,
      (v) => row.name = v,
      placeholder: tr('srv.headerName'),
    );
    final value = field(
      'server-header-value-$at',
      tr('srv.headerValue'),
      row.value,
      (v) => row.value = v,
      placeholder: tr('srv.headerValue'),
      obscure: !row.shown,
      keyboard: TextInputType.visiblePassword,
      trailing: RevealButton(
        shown: row.shown,
        onToggle: () => setState(() => row.shown = !row.shown),
      ),
    );
    final remove = IconButton(
      key: ValueKey('server-header-remove-$at'),
      tooltip: tr('srv.headerRemove'),
      constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
      onPressed: _busy ? null : () => _typed(() => _headers.remove(row)),
      icon: AwrIcon(AwrIcons.x, size: 18, color: look.muted),
    );
    return LayoutBuilder(
      key: ValueKey('header-row-${row.id}'),
      builder: (context, box) => box.maxWidth < 420
          ? Gapped(
              gap: 6,
              children: [
                Row(
                  children: [
                    Expanded(child: name),
                    const SizedBox(width: 4),
                    remove,
                  ],
                ),
                value,
              ],
            )
          : Row(
              children: [
                Expanded(flex: 2, child: name),
                const SizedBox(width: 8),
                Expanded(flex: 3, child: value),
                const SizedBox(width: 4),
                remove,
              ],
            ),
    );
  }

  /// The web's "How to start your server for this page" (only in a browser: there a server must
  /// let the page call it).
  Widget _serverHelp(BuildContext context) {
    final look = DemoLook.read(context);
    final origin = pageOrigin() ?? 'https://agent.dudko.dev';
    final code = look.text(size: 13, mono: true);
    final small = look.text(size: 14, color: look.muted);
    // Each server's usual address and the setting that lets this page call it (the servers' own
    // commands, not translated).
    final servers = <(String, String, List<(String?, String?)>, String?)>[
      (
        'Ollama',
        'http://localhost:11434/v1',
        [
          (null, 'OLLAMA_ORIGINS=$origin ollama serve'),
          (tr('local.help.ollamaMac'), 'launchctl setenv OLLAMA_ORIGINS "$origin"'),
          (tr('local.help.ollamaLinux'), 'Environment="OLLAMA_ORIGINS=$origin"'),
        ],
        null,
      ),
      (
        'LM Studio',
        'http://localhost:1234/v1',
        [(tr('local.help.lmstudioApp'), null), (null, 'lms server start --cors')],
        null,
      ),
      (
        'llama.cpp (llama-server)',
        'http://localhost:8080/v1',
        [(null, 'llama-server -m model.gguf --port 8080 --cors-origins $origin')],
        tr('local.help.llamaNote'),
      ),
      (
        'vLLM',
        'http://localhost:8000/v1',
        [(null, "vllm serve <model> --allowed-origins '[\"$origin\"]'")],
        null,
      ),
    ];
    return DetailsCard(
      key: const ValueKey('server-help'),
      open: _help,
      onToggle: (v) => setState(() => _help = v),
      semanticLabel: tr('local.help.title'),
      summary: Text(tr('local.help.title'), style: look.text()),
      children: [
        Text(tr('local.help.intro', {'origin': origin}), style: small),
        for (final (name, url, allow, note) in servers) ...[
          Text(name, style: look.text(weight: FontWeight.w600)),
          Text(tr('local.help.address'), style: small),
          SelectableText(url, style: code),
          Text(tr('local.help.allow'), style: small),
          for (final (say, command) in allow) ...[
            if (say != null) Text(say, style: small),
            if (command != null) SelectableText(command, style: code),
          ],
          if (note != null) Text(note, style: small),
        ],
        for (final text in [
          tr('local.help.window'),
          tr('local.help.permission'),
          tr('local.help.safari'),
          tr('local.help.lan'),
        ])
          Text(text, style: small),
        LinkLine(
          '${tr('local.help.more')} ↗',
          size: 14,
          onTap: () => widget.onOpenLink(
            'https://github.com/dudko-dev/agents/tree/main/apps/app#your-server-openai-compatible',
          ),
        ),
      ],
    );
  }
}

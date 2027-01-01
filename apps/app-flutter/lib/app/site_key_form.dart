// The form of one site's access (Settings → Tools, the web app's `SiteKeyForm`): a Bearer token,
// or headers of the person's own, and whether the assistant may change data there. A stored value
// is never shown: an empty field keeps it. What is typed goes from the form into the vault and
// nowhere else.
import 'package:dudko_agent/dudko_agent.dart' show siteHeadersMax;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show AwrIcon, AwrIconData;
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:material_ui/material_ui.dart';

import '../settings/controls.dart';
import '../settings/look.dart';
import '../settings/site_keys.dart';
import 'controls.dart';
import 'i18n.dart';
import 'key_form.dart' show AppField, RevealButton;
import 'unsaved.dart';

/// The sites with keys as Settings shows and changes them: what is not secret of each, the hosts
/// whose values are on this device, and the vault behind them.
typedef SiteAccess = ({
  List<SiteKeyRecord> sites,
  Set<String> present,
  Future<Map<String, String>?> Function(SiteKeyRecord record) read,
  Future<void> Function(SiteKeyRecord record, Map<String, String> values) save,
  Future<void> Function(String host) remove,
});

/// A header row of the form. Its id is its own: a row's fields, and whether its value is shown,
/// go with the row - not with the place it is at, which another row takes when one is removed.
class _Row {
  _Row(this.id, [this.name = '']);
  final int id;
  String name;
  String value = '';
}

class SiteKeyForm extends StatefulWidget {
  const SiteKeyForm({
    super.key,
    this.host,
    this.record,
    this.missing = false,
    required this.access,
    required this.listed,
    required this.onDone,
    this.onDelete,
  });

  /// The site of the list the key is for; null: a new site, whose address is typed.
  final String? host;

  /// The site's key as it is, being changed; null: none yet.
  final SiteKeyRecord? record;

  /// Its values are not on this device: every one has to be typed.
  final bool missing;
  final SiteAccess access;

  /// There is a list of allowed sites, which a new site appears in.
  final bool listed;
  final VoidCallback onDone;
  final VoidCallback? onDelete;

  @override
  State<SiteKeyForm> createState() => _SiteKeyFormState();
}

class _SiteKeyFormState extends State<SiteKeyForm> {
  String _address = '';
  late bool _bearer = widget.record?.bearer ?? true;
  String _token = '';
  int _ids = 0;
  late List<_Row> _headers = [
    for (final name in widget.record?.headers ?? const <String>[])
      if (!((widget.record?.bearer ?? false) && isAuthorization(name))) _Row(++_ids, name),
  ];

  /// The row the custom way shows before anything is typed.
  final _Row _first = _Row(0);
  late bool _write = widget.record?.write ?? false;
  ({SiteKeyWhy? why, String host, String name})? _problem;
  bool _busy = false;
  UnsavedInput? _unsaved;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // A key typed and not saved yet is what closing the screen would lose.
    _unsaved = UnsavedInput.maybeOf(context)
      ?..watch(this, () => _token.trim().isNotEmpty || _rows.any((r) => r.value.trim().isNotEmpty));
  }

  @override
  void dispose() {
    _unsaved?.watch(this, null);
    super.dispose();
  }

  String? get _fixed => widget.record?.host ?? widget.host;

  /// The custom way always shows a row to type in.
  List<_Row> get _rows => !_bearer && _headers.isEmpty ? [_first] : _headers;

  bool _saved(String name) =>
      !widget.missing &&
      (widget.record?.headers.any((n) => n.toLowerCase() == name.trim().toLowerCase()) ?? false);

  void _change(VoidCallback change) => setState(() {
    _problem = null;
    change();
  });

  /// A row is typed into: the one shown before anything was typed is a row from then on.
  void _changeRow(_Row row, VoidCallback change) => _change(() {
    if (identical(row, _first) && _headers.isEmpty) _headers = [row];
    change();
  });

  Future<void> _save() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final record = widget.record;
      final stored = record == null ? null : await widget.access.read(record);
      final made = siteKeyOf(
        SiteKeyInput(
          host: _fixed ?? _address,
          bearer: _bearer,
          token: _token,
          headers: [for (final r in _rows) (name: r.name, value: r.value)],
          write: _write,
        ),
        widget.access.sites,
        before: record,
        stored: stored,
      );
      if (!mounted) return;
      switch (made) {
        case SiteKeyProblem(:final why, :final host, :final name):
          setState(() => _problem = (why: why, host: host, name: name));
        case SiteKeyMade(:final record, :final values):
          await widget.access.save(record, values);
          if (mounted) widget.onDone();
      }
    } on Object {
      if (mounted) setState(() => _problem = (why: null, host: '', name: ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _words(({SiteKeyWhy? why, String host, String name}) p) => switch (p.why) {
    SiteKeyWhy.host => tr('set.keyBadHost'),
    SiteKeyWhy.taken => tr('set.keyHasOne', {'host': p.host}),
    SiteKeyWhy.full => tr('set.keyTooMany', {'max': '$siteKeysMax'}),
    SiteKeyWhy.token => tr('set.keyNoToken'),
    SiteKeyWhy.noName => tr('set.keyNoName'),
    SiteKeyWhy.badName => tr('set.keyBadName', {'name': p.name}),
    SiteKeyWhy.refused => tr(kIsWeb ? 'set.keyRefusedName' : 'fl.keyRefusedName', {'name': p.name}),
    SiteKeyWhy.twice => tr('set.keyTwice', {'name': p.name}),
    SiteKeyWhy.noValue => tr('set.keyNoValue'),
    SiteKeyWhy.badValue => tr('set.keyBadValue'),
    SiteKeyWhy.many => tr('set.keyManyHeaders', {'max': '$siteHeadersMax'}),
    null => tr('set.keyNotSaved'),
  };

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final fixed = _fixed;
    final target = fixed ?? keyHostOf(_address);
    final savedToken = !widget.missing && (widget.record?.bearer ?? false);
    final rows = _rows;
    final hint = look.text(size: 14, color: look.muted);
    // Said once, under the first value the form asks for.
    Widget unseen() => Text(
      [
        target == null ? tr('set.keyPrivateSite') : tr('set.keyPrivate', {'host': target}),
        // Only a page is held to what a site lets a browser do.
        if (kIsWeb) tr('set.keyCors'),
      ].join(' '),
      key: const ValueKey('sitekey-unseen'),
      style: hint,
    );
    final problem = _problem;
    return Semantics(
      key: const ValueKey('site-key-form'),
      container: true,
      explicitChildNodes: true,
      label: fixed == null ? tr('set.keyAddSite') : '${tr('set.keyAdd')} $fixed',
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Gapped(
          gap: 12,
          children: [
            if (fixed == null)
              AppField(
                label: tr('set.hosts'),
                hint: widget.listed ? tr('set.keyListed') : null,
                child: TextBox(
                  key: const ValueKey('sitekey-host'),
                  app: true,
                  autofocus: true,
                  invalid: problem?.why == SiteKeyWhy.host || problem?.why == SiteKeyWhy.taken,
                  keyboardType: TextInputType.url,
                  semanticLabel: tr('set.hosts'),
                  value: _address,
                  onChanged: (text) => _change(() => _address = text),
                  onSubmitted: _save,
                ),
              ),
            Gapped(
              gap: 0,
              children: [
                Text(tr('set.keyHow'), style: look.text(weight: FontWeight.w600)),
                Semantics(
                  container: true,
                  explicitChildNodes: true,
                  label: tr('set.keyHow'),
                  child: Wrap(
                    spacing: 20,
                    children: [
                      RadioOption(
                        key: const ValueKey('sitekey-bearer'),
                        label: tr('set.keyBearer'),
                        selected: _bearer,
                        onSelect: () => _change(() => _bearer = true),
                      ),
                      RadioOption(
                        key: const ValueKey('sitekey-custom'),
                        label: tr('set.keyCustom'),
                        selected: !_bearer,
                        onSelect: () => _change(() => _bearer = false),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            if (_bearer) ...[
              AppField(
                label: tr('set.keyToken'),
                hint: savedToken ? tr('set.keyReplace') : null,
                child: _Secret(
                  key: const ValueKey('sitekey-token'),
                  label: tr('set.keyToken'),
                  value: _token,
                  saved: savedToken,
                  invalid: problem?.why == SiteKeyWhy.token,
                  onChanged: (text) => _change(() => _token = text),
                  onSubmitted: _save,
                ),
              ),
              unseen(),
            ],
            for (final (at, row) in rows.indexed)
              Container(
                key: ValueKey('sitekey-header-${row.id}'),
                padding: at > 0 ? const EdgeInsets.only(top: 12) : null,
                decoration: at > 0
                    ? BoxDecoration(
                        border: Border(top: BorderSide(color: look.border)),
                      )
                    : null,
                child: Gapped(
                  gap: 8,
                  children: [
                    AppField(
                      label: tr('mcp.headerName'),
                      child: TextBox(
                        key: ValueKey('sitekey-name-$at'),
                        app: true,
                        semanticLabel: tr('mcp.headerName'),
                        value: row.name,
                        onChanged: (text) => _changeRow(row, () => row.name = text),
                        onSubmitted: _save,
                      ),
                    ),
                    AppField(
                      label: tr('mcp.headerValue'),
                      hint: _saved(row.name) ? tr('set.keyReplace') : null,
                      child: _Secret(
                        key: ValueKey('sitekey-value-$at'),
                        label: tr('mcp.headerValue'),
                        value: row.value,
                        saved: _saved(row.name),
                        onChanged: (text) => _changeRow(row, () => row.value = text),
                        onSubmitted: _save,
                      ),
                    ),
                    if (!_bearer && at == 0) unseen(),
                    if (_bearer || at > 0)
                      Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: AppButton(
                          key: ValueKey('sitekey-remove-header-$at'),
                          small: true,
                          label: tr('set.keyRemoveHeader'),
                          onPressed: () => _change(
                            () => _headers = [
                              for (final r in rows)
                                if (!identical(r, row)) r,
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            if (rows.length + (_bearer ? 1 : 0) < siteHeadersMax)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: AppButton(
                  key: const ValueKey('sitekey-more'),
                  small: true,
                  label: tr('set.keyMoreHeader'),
                  onPressed: () => setState(() => _headers = [...rows, _Row(++_ids)]),
                ),
              ),
            Gapped(
              gap: 4,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        tr('set.keyWrite'),
                        style: look.text(weight: const FontWeight(650)),
                      ),
                    ),
                    const SizedBox(width: 12),
                    AppSwitch(
                      key: const ValueKey('sitekey-write'),
                      value: _write,
                      semanticLabel: tr('set.keyWrite'),
                      onChanged: (on) => setState(() => _write = on),
                    ),
                  ],
                ),
                Text(tr('set.keyWriteNote'), style: hint),
              ],
            ),
            if (problem != null)
              Semantics(
                liveRegion: true,
                child: Text(
                  _words(problem),
                  key: const ValueKey('sitekey-problem'),
                  style: look.text(size: 15, color: look.danger),
                ),
              ),
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 8,
              runSpacing: 8,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    AppButton(
                      key: const ValueKey('sitekey-save'),
                      primary: true,
                      label: tr('mem.save'),
                      onPressed: _busy ? null : () => _save(),
                    ),
                    AppButton(
                      key: const ValueKey('sitekey-cancel'),
                      label: tr('common.cancel'),
                      onPressed: _busy ? null : widget.onDone,
                    ),
                  ],
                ),
                if (widget.onDelete case final delete?)
                  AppButton(
                    key: const ValueKey('sitekey-delete'),
                    danger: true,
                    label: tr('set.keyDeleteSite'),
                    onPressed: _busy ? null : delete,
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// A field that holds a secret: hidden until "Show", and never filled with what is stored.
class _Secret extends StatefulWidget {
  const _Secret({
    super.key,
    required this.label,
    required this.value,
    required this.saved,
    required this.onChanged,
    required this.onSubmitted,
    this.invalid = false,
  });
  final String label;
  final String value;

  /// A value is stored for it: said in the empty field.
  final bool saved;
  final bool invalid;
  final ValueChanged<String> onChanged;
  final VoidCallback onSubmitted;

  @override
  State<_Secret> createState() => _SecretState();
}

class _SecretState extends State<_Secret> {
  bool _shown = false;

  @override
  Widget build(BuildContext context) {
    // Emptied, it hides again: what is typed next starts unseen.
    if (widget.value.isEmpty) _shown = false;
    return TextBox(
      app: true,
      value: widget.value,
      obscure: !_shown,
      invalid: widget.invalid,
      placeholder: widget.saved ? tr('set.keySaved') : null,
      semanticLabel: widget.label,
      keyboardType: TextInputType.visiblePassword,
      onChanged: widget.onChanged,
      onSubmitted: widget.onSubmitted,
      trailing: widget.value.isEmpty
          ? null
          : RevealButton(shown: _shown, onToggle: () => setState(() => _shown = !_shown)),
    );
  }
}

/// Under the answer: a site with a key that did not answer the browser (CORS, or the site is
/// down) - and, after a write, that the change may still have been made (the web app's note).
class SiteBlockedNote extends StatelessWidget {
  const SiteBlockedNote({super.key, required this.host, required this.write});
  final String host;
  final bool write;

  static const _info = AwrIconData([
    'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0',
    'M12 16v-4',
    'M12 8h.01',
  ]);

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: AwrIcon(_info, size: 16, color: look.muted),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              [
                tr('chat.siteBlocked', {'host': host}),
                if (write) tr('chat.siteBlockedWrite'),
              ].join(' '),
              style: bodyText(look, size: 14, color: look.muted),
            ),
          ),
        ],
      ),
    );
  }
}

// Settings → App and data → Backup, as the app has it (`BackupSection.tsx`): what a backup is,
// when the last one was made, "Back up" (one file to save: the files unless unticked, the keys
// only under a passphrase typed twice) and "Restore from a backup" (the file read and checked
// whole, what is in it shown part by part before anything is written, the keys only with the
// backup's passphrase - a wrong one writes nothing). After a restore the app reads its stores
// again ("Restart the app").

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ZipLimits;
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../app/controls.dart';
import '../app/key_form.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import '../settings/site_keys.dart';
import 'file_error.dart' if (dart.library.js_interop) 'file_error_web.dart';
import 'format.dart';
import 'keys.dart';
import 'read.dart';
import 'restore.dart';
import 'web.dart';
import 'write.dart';
import '../skills/import.dart' show SkillDraft;
import '../app/i18n.dart';

/// Hands the backup to the platform: a download on the web, a save dialog elsewhere. False: the
/// person cancelled (nothing saved).
typedef SaveBackupFile = Future<bool> Function(String name, Uint8List bytes);

/// The platform's file picker for a backup (a `.zip`): its bytes, or null when cancelled.
typedef PickBackupFile = Future<Uint8List?> Function();

/// What the dialogs read and write through: the demo's stores (`DemoBackupIo`), a test's fakes.
abstract class BackupIo implements BackupSource, RestoreTarget {}

/// Everything the section needs from the app.
class BackupDeps {
  const BackupDeps({
    required this.io,
    required this.save,
    required this.pick,
    required this.builtinSkills,
    required this.readLast,
    required this.writeLast,
    required this.onRestored,
    this.flush,
    this.hold,
    this.derive = deriveBackupKey,
  });
  final BackupIo io;
  final SaveBackupFile? save;
  final PickBackupFile? pick;
  final Iterable<String> builtinSkills;
  final Future<int?> Function() readLast;
  final Future<void> Function(int at) writeLast;

  /// "Restart the app": every store read again.
  final Future<void> Function() onRestored;

  /// Before a backup reads: every chat is written with what it has.
  final Future<void> Function()? flush;

  /// Before a restore writes: the app stops what still writes - the chats being answered and their
  /// saves -, asking first when that ends an answer. Returns what takes the saves back, for a
  /// restore that wrote nothing; null when the person said no.
  final Future<void Function()?> Function()? hold;

  /// The passphrase's key derivation (a test's fast one).
  final DeriveKey derive;
}

// ── words ─────────────────────────────────────────────────────────────────────────────────────

String get _lead => tr('fl.bk.lead');
String get _passphraseHint => tr('bk.passphraseHint', {'min': passphraseMin});
String get _noKeys => tr('bk.noKeys');
String get _withKeys => tr('bk.withKeys');
String get _oauthNote => tr('bk.oauthNote');
String get _restoreLead => tr('fl.bk.restoreLead');
String get _fromWeb => tr('fl.bk.fromWeb');

/// What of a web backup does not come back here, each in words (`WebNotes.leftOut`).
List<String> webLeftOutLines(WebNotes notes) {
  return [
    for (final e in notes.leftOut.entries)
      switch (e.key) {
        'chatApps' => trn('fl.bk.web.chatApps', e.value),
        'skillBuiltin' => trn('fl.bk.web.skillBuiltin', e.value),
        'deviceChat' => tr('fl.bk.web.deviceChat'),
        'servers' => tr('bk.fl.server'),
        'roles' => trn('fl.bk.web.roles', e.value),
        'voices' => tr('fl.bk.web.voices'),
        'siteKeys' => tr('set.keySites'),
        'semantic' => tr('fl.bk.web.semantic'),
        'settings' => tr('fl.bk.web.settings'),
        _ => tr('fl.bk.web.other'),
      },
  ];
}

String get _merge => tr('bk.merge');
String get _partBad => tr('bk.part.bad');
String get _writeFailed => tr('bk.err.write');

String _openProblem(String code) => switch (code) {
  'not-backup' => tr('bk.err.notBackup'),
  'too-large' || 'files-too-large' => tr('bk.err.tooLarge'),
  'newer' => tr('fl.bk.newer'),
  _ => tr('bk.err.damaged'),
};

/// What exactly failed, for a report: technical and short, shown small under the message. Never
/// what is in the file: an error of the platform by its code, any other by its kind and place.
String restoreReason(Object err, [StackTrace? at]) => switch (err) {
  BackupError() => '${err.code}: ${err.message}',
  PlatformException() => 'PlatformException: ${err.code}',
  _ when fileErrorCode(err) != null => '${err.runtimeType}: ${fileErrorCode(err)}',
  _ => [
    '${err.runtimeType}',
    ?RegExp(r'package:dudko\S+?\.dart(:\d+)*').firstMatch('$at')?[0],
  ].join(' at '),
};

/// A date and time as the app says it (`dateStyle: medium, timeStyle: short`).
String backupDate(DateTime at) => trDateTime(at);

/// A size as the app says it (`formatBytes`: steps of 1,024; MB and GB with one decimal).
String backupBytes(int bytes) {
  String trim(double v, int digits) {
    final s = v.toStringAsFixed(digits);
    return s.contains('.') ? s.replaceFirst(RegExp(r'\.?0+$'), '') : s;
  }

  String grouped(int n) =>
      n.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  if (bytes < 1024) {
    return appLanguage == 'en'
        ? '${grouped(bytes)} ${bytes == 1 ? 'byte' : 'bytes'}'
        : trn('fl.bk.byte', bytes);
  }
  if (bytes < 1024 * 1024) return '${(bytes / 1024).round()} kB';
  if (bytes < 1024 * 1024 * 1024) return '${trim(bytes / (1024 * 1024), 1)} MB';
  return '${trim(bytes / (1024 * 1024 * 1024), 1)} GB';
}

Future<void> _turn() => Future<void>.delayed(Duration.zero);

// ── the section ───────────────────────────────────────────────────────────────────────────────

/// Settings → App and data → Backup.
class BackupSection extends StatefulWidget {
  const BackupSection({super.key, required this.deps});
  final BackupDeps deps;
  @override
  State<BackupSection> createState() => _BackupSectionState();
}

class _BackupSectionState extends State<BackupSection> {
  int? _last;

  @override
  void initState() {
    super.initState();
    unawaited(_readLast());
  }

  Future<void> _readLast() async {
    final last = await widget.deps.readLast();
    if (mounted) setState(() => _last = last);
  }

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final last = _last;
    return AppSection(
      title: tr('bk.title'),
      children: [
        Lead(_lead),
        Text(
          last == null
              ? tr('bk.never')
              : tr('bk.last', {'date': backupDate(DateTime.fromMillisecondsSinceEpoch(last))}),
          key: const ValueKey('last-backup'),
          style: look.text(size: 14),
        ),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            AppButton(
              key: const ValueKey('backup-open'),
              label: tr('bk.backUp'),
              primary: true,
              small: true,
              onPressed: widget.deps.save == null
                  ? null
                  : () =>
                        unawaited(showBackupDialog(context, widget.deps).then((_) => _readLast())),
            ),
            AppButton(
              key: const ValueKey('restore-open'),
              label: tr('bk.restore'),
              small: true,
              onPressed: widget.deps.pick == null
                  ? null
                  : () => unawaited(showRestoreDialog(context, widget.deps)),
            ),
          ],
        ),
      ],
    );
  }
}

// ── the dialog's frame (`Dialog.tsx`, `.dialog`) ──────────────────────────────────────────────

/// A modal of the app's: 560 px at most, a title and Close at its head, the body scrolls. While
/// [busy] is true neither Esc, Close nor a tap outside closes it.
Future<void> _showFrame(
  BuildContext context, {
  required String title,
  required Key key,
  required ValueListenable<bool> busy,
  required Widget Function(BuildContext dialogContext) body,
  VoidCallback? onClose,
}) {
  final look = DemoLook.read(context);
  return showGeneralDialog<void>(
    context: context,
    barrierDismissible: false,
    barrierLabel: tr('common.close'),
    barrierColor: const Color(0xb8020409),
    pageBuilder: (dialogContext, _, _) {
      void close() {
        if (busy.value) return;
        Navigator.of(dialogContext).pop();
        onClose?.call();
      }

      return PopScope(
        // The system's Back is Close: not while busy, and what follows a close follows it.
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) close();
        },
        child: DemoLookScope(
          look: look,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: close,
            child: SafeArea(
              child: Center(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: GestureDetector(
                    onTap: () {},
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 560),
                      child: Shortcuts(
                        shortcuts: const {
                          SingleActivator(LogicalKeyboardKey.escape): DismissIntent(),
                        },
                        child: Actions(
                          actions: {
                            DismissIntent: CallbackAction<DismissIntent>(onInvoke: (_) => close()),
                          },
                          child: Focus(
                            autofocus: true,
                            child: Semantics(
                              scopesRoute: true,
                              namesRoute: true,
                              explicitChildNodes: true,
                              label: title,
                              child: Material(
                                type: MaterialType.transparency,
                                child: Container(
                                  key: key,
                                  decoration: BoxDecoration(
                                    color: look.panel,
                                    border: Border.all(color: look.borderStrong),
                                    borderRadius: BorderRadius.circular(16),
                                  ),
                                  clipBehavior: Clip.antiAlias,
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    crossAxisAlignment: CrossAxisAlignment.stretch,
                                    children: [
                                      Padding(
                                        padding: const EdgeInsets.fromLTRB(20, 12, 12, 8),
                                        child: Row(
                                          children: [
                                            Expanded(
                                              child: Semantics(
                                                header: true,
                                                child: Text(
                                                  title,
                                                  style: bodyText(
                                                    look,
                                                    size: 18,
                                                    weight: FontWeight.w600,
                                                  ),
                                                ),
                                              ),
                                            ),
                                            ValueListenableBuilder<bool>(
                                              valueListenable: busy,
                                              builder: (_, b, _) => AppIconButton(
                                                key: const ValueKey('dialog-close'),
                                                icon: AppIcons.close,
                                                label: tr('common.close'),
                                                onPressed: b ? null : close,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      Flexible(
                                        child: SingleChildScrollView(
                                          padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
                                          child: body(dialogContext),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    },
  );
}

/// `.check`: a 20 px box and its words, 44 px tall, 10 px apart.
class _Check extends StatelessWidget {
  const _Check({super.key, required this.checked, required this.label, required this.onChanged});
  final bool checked;
  final String label;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final on = onChanged;
    final press = on == null ? null : () => on(!checked);
    return ControlSemantics(
      checked: checked,
      label: label,
      onTap: press,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: press,
        child: MouseRegion(
          cursor: on == null ? SystemMouseCursors.basic : SystemMouseCursors.click,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Opacity(
              opacity: on == null ? 0.55 : 1,
              child: Row(
                children: [
                  SizedBox.square(
                    dimension: 20,
                    child: FittedBox(child: CheckMark(checked: checked)),
                  ),
                  const SizedBox(width: 10),
                  Expanded(child: Text(label, style: bodyText(look, size: 16))),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A line in a colour: `.hint` (muted, 14), `.error` (danger, 15), `.ok` (ok, 15).
Widget _line(BuildContext context, String text, {String tone = 'hint', Key? key}) {
  final look = DemoLook.read(context);
  final (size, color) = switch (tone) {
    'error' => (15.0, look.danger),
    'ok' => (15.0, look.ok),
    'weak' => (14.0, look.danger),
    'fair' => (14.0, look.warn),
    'strong' => (14.0, look.ok),
    _ => (14.0, look.muted),
  };
  final weight = const {'weak', 'fair', 'strong'}.contains(tone) ? FontWeight.w500 : null;
  return Semantics(
    liveRegion: tone == 'error' || tone == 'ok',
    child: Text(
      text,
      key: key,
      style: bodyText(look, size: size, color: color, weight: weight),
    ),
  );
}

/// A password field with its eye (`SecretField`).
class _Secret extends StatefulWidget {
  const _Secret({
    super.key,
    required this.label,
    required this.controller,
    this.onChanged,
    this.enabled = true,
  });
  final String label;
  final TextEditingController controller;
  final VoidCallback? onChanged;
  final bool enabled;
  @override
  State<_Secret> createState() => _SecretState();
}

class _SecretState extends State<_Secret> {
  bool _shown = false;
  @override
  Widget build(BuildContext context) => AppField(
    label: widget.label,
    child: ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) => TextBox(
        app: true,
        value: widget.controller.text,
        obscure: !_shown,
        semanticLabel: widget.label,
        keyboardType: TextInputType.visiblePassword,
        enabled: widget.enabled,
        onChanged: (v) {
          widget.controller.text = v;
          widget.onChanged?.call();
        },
        trailing: RevealButton(shown: _shown, onToggle: () => setState(() => _shown = !_shown)),
      ),
    ),
  );
}

/// The dialog's buttons, on the start side, wrapping.
Widget _actions(List<Widget> buttons) => Padding(
  padding: const EdgeInsets.only(top: 12),
  child: Wrap(spacing: 10, runSpacing: 10, children: buttons),
);

// ── Back up ───────────────────────────────────────────────────────────────────────────────────

/// "Back up": one file to save.
Future<void> showBackupDialog(BuildContext context, BackupDeps deps) {
  final busy = ValueNotifier(false);
  return _showFrame(
    context,
    title: tr('bk.backUp'),
    key: const ValueKey('backup-dialog'),
    busy: busy,
    body: (dialogContext) => _BackupBody(deps: deps, busy: busy),
  ).whenComplete(busy.dispose);
}

class _BackupBody extends StatefulWidget {
  const _BackupBody({required this.deps, required this.busy});
  final BackupDeps deps;
  final ValueNotifier<bool> busy;
  @override
  State<_BackupBody> createState() => _BackupBodyState();
}

class _BackupBodyState extends State<_BackupBody> {
  final _first = TextEditingController();
  final _again = TextEditingController();
  bool _includeFiles = true;
  ({int count, int bytes})? _files;
  bool _busy = false;
  String? _problem;
  String? _saved;

  /// What the last backup made here does not hold, said under it.
  List<LeftOut> _leftOut = const [];

  @override
  void initState() {
    super.initState();
    unawaited(_count());
  }

  Future<void> _count() async {
    try {
      final list = await widget.deps.io.files();
      if (!mounted) return;
      setState(() => _files = (count: list.length, bytes: list.fold(0, (n, f) => n + f.size)));
    } on Object {
      if (mounted) setState(() => _files = (count: 0, bytes: 0));
    }
  }

  @override
  void dispose() {
    _first.dispose();
    _again.dispose();
    super.dispose();
  }

  void _setBusy(bool b) {
    _busy = b;
    widget.busy.value = b;
  }

  Future<void> _submit() async {
    setState(() {
      _problem = null;
      _saved = null;
      _leftOut = const [];
    });
    final passphrase = _first.text;
    if (passphrase.isNotEmpty || _again.text.isNotEmpty) {
      if (passphrase.runes.length < passphraseMin) {
        setState(() => _problem = tr('bk.err.short', {'min': passphraseMin}));
        return;
      }
      if (passphrase != _again.text) {
        setState(() => _problem = tr('bk.err.mismatch'));
        return;
      }
    }
    setState(() => _setBusy(true));
    // The label says "Working…" before the work (the key is derived off the UI thread).
    await _turn();
    try {
      await widget.deps.flush?.call();
      final made = await makeBackup(
        widget.deps.io,
        includeFiles: _includeFiles,
        passphrase: passphrase.isEmpty ? null : passphrase,
        derive: widget.deps.derive,
        pause: _turn,
      );
      final saved = await widget.deps.save!(made.name, made.bytes);
      if (!mounted) return;
      if (saved) {
        await widget.deps.writeLast(DateTime.now().millisecondsSinceEpoch);
        // The passphrase leaves its fields too.
        _first.clear();
        _again.clear();
        setState(() {
          _saved = tr('fl.bk.saved', {'name': made.name});
          _leftOut = made.leftOut;
        });
      }
    } on BackupError catch (err) {
      if (!mounted) return;
      setState(
        () => _problem = err.code == 'files-too-large'
            ? tr('bk.err.files', {'mb': ZipLimits.maxTotalBytes ~/ (1024 * 1024)})
            : tr('bk.err.failed'),
      );
    } on Object {
      if (mounted) setState(() => _problem = tr('bk.err.failed'));
    } finally {
      if (mounted) setState(() => _setBusy(false));
    }
  }

  @override
  Widget build(BuildContext context) {
    final typed = _first.text.isNotEmpty || _again.text.isNotEmpty;
    final strength = _first.text.isEmpty ? null : passphraseStrength(_first.text);
    final files = _files;
    return Gapped(
      gap: 14,
      children: [
        Lead(_lead, size: 16),
        _Check(
          key: const ValueKey('backup-include-files'),
          checked: _includeFiles,
          label: tr('bk.includeFiles'),
          onChanged: _busy ? null : (v) => setState(() => _includeFiles = v),
        ),
        if (files != null && files.count > 0)
          _line(
            context,
            tr('bk.filesCount', {'count': files.count, 'size': backupBytes(files.bytes)}),
          ),
        Gapped(
          gap: 8,
          children: [
            Text(
              tr('bk.passphraseTitle'),
              style: bodyText(DemoLook.read(context), size: 16, weight: FontWeight.w500),
            ),
            Gapped(
              gap: 12,
              children: [
                _Secret(
                  key: const ValueKey('backup-passphrase'),
                  label: tr('bk.passphrase'),
                  controller: _first,
                  enabled: !_busy,
                  onChanged: () => setState(() {}),
                ),
                _Secret(
                  key: const ValueKey('backup-passphrase-again'),
                  label: tr('bk.passphraseAgain'),
                  controller: _again,
                  enabled: !_busy,
                  onChanged: () => setState(() {}),
                ),
                _line(context, _passphraseHint),
                if (strength != null)
                  _line(
                    context,
                    switch (strength) {
                      'weak' => tr('bk.strength.weak'),
                      'fair' => tr('bk.strength.fair'),
                      _ => tr('bk.strength.strong'),
                    },
                    tone: strength,
                    key: const ValueKey('backup-strength'),
                  ),
              ],
            ),
          ],
        ),
        KeyedSubtree(
          key: const ValueKey('backup-keys-note'),
          child: AppNote(typed ? _withKeys : _noKeys),
        ),
        _line(context, _oauthNote),
        if (_problem != null)
          _line(context, _problem!, tone: 'error', key: const ValueKey('backup-error')),
        if (_saved != null)
          _line(context, _saved!, tone: 'ok', key: const ValueKey('backup-saved')),
        if (_leftOut.isNotEmpty)
          _line(
            context,
            _leftOutLine(_leftOut),
            tone: 'error',
            key: const ValueKey('backup-left-out'),
          ),
        _actions([
          AppButton(
            key: const ValueKey('backup-download'),
            label: _busy ? tr('common.working') : tr('bk.download'),
            primary: true,
            onPressed: _busy ? null : () => unawaited(_submit()),
          ),
          AppButton(
            key: const ValueKey('backup-cancel'),
            label: _saved != null ? tr('common.close') : tr('common.cancel'),
            onPressed: _busy ? null : () => Navigator.of(context).pop(),
          ),
        ]),
      ],
    );
  }
}

// ── Restore ───────────────────────────────────────────────────────────────────────────────────

const _choosable = ['chats', 'facts', 'lessons', 'files', 'skills', 'mcp', 'models', 'settings'];

int _countOf(OpenedBackup b, String part) {
  final p = switch (part) {
    'chats' => b.chats,
    'facts' => b.facts,
    'lessons' => b.lessons,
    'files' => b.files,
    'skills' => b.skills,
    'mcp' => b.mcp,
    'models' => b.models,
    _ => null,
  };
  if (p == null) return 0;
  // A web backup may hold fine settings of models and no model choice of its own.
  if (part == 'models' && p.ok && b.tunings.isNotEmpty && (p.value! as List).isEmpty) return 1;
  return p.ok ? (p.value! as List).length : b.manifest[part];
}

bool? _okOf(OpenedBackup b, String part) => switch (part) {
  'chats' => b.chats?.ok,
  'facts' => b.facts?.ok,
  'lessons' => b.lessons?.ok,
  'files' => b.files?.ok,
  'skills' => b.skills?.ok,
  'mcp' => b.mcp?.ok,
  'models' => b.models?.ok,
  'settings' => b.settings?.ok,
  _ => null,
};

/// What a backup left out, by name: the first ten.
String _leftOutLine(List<LeftOut> leftOut) {
  final names = [for (final l in leftOut.take(10)) l.name].join(', ');
  return tr('bk.leftOut', {
    'count': leftOut.length,
    'names': leftOut.length > 10 ? '$names, …' : names,
  });
}

/// How many records of a part that is taken are not.
int _leftOf(OpenedBackup b, String part) =>
    switch (part) {
      'chats' => b.chats?.left,
      'skills' => b.skills?.left,
      'files' => b.files?.left,
      _ => null,
    } ??
    0;

/// What the summary says of a part, whether it can be restored (`partLine`) and how many records
/// of it cannot; null: no line.
({String label, bool ok, int left})? partLine(OpenedBackup b, String part) {
  final ok = _okOf(b, part);
  if (ok == null) return null;
  if (part == 'settings') return (label: tr('bk.part.settings'), ok: ok, left: 0);
  final count = _countOf(b, part);
  final left = _leftOf(b, part);
  if (ok && count == 0 && left == 0) return null;
  if (part == 'files') {
    final size = (b.files?.value ?? const <BackupFileInfo>[]).fold(0, (n, f) => n + f.size);
    final label = tr('bk.filesCount', {'count': count, 'size': backupBytes(size)});
    return (label: label, ok: ok, left: left);
  }
  final label = switch (part) {
    'chats' => tr('bk.part.chats', {'count': count}),
    'facts' => tr('bk.part.memory', {'count': count}),
    'lessons' => tr('bk.part.lessons', {'count': count}),
    'skills' => tr('bk.part.skills', {'count': count}),
    'mcp' => tr('bk.part.mcp', {'count': count}),
    _ => tr('bk.part.models', {'count': count}),
  };
  return (label: label, ok: ok, left: left);
}

/// The result of a restore, a line per part (`resultLines`).
List<({String text, bool ok})> resultLines(
  RestoreResult r,
  OpenedBackup b, {
  required bool keys,
  int keysLeftOut = 0,
}) {
  final lines = <({String text, bool ok})>[];
  void said(String part, String Function(Outcome o) text) {
    final o = r[part];
    final line = partLine(b, part);
    if (o == null || line == null) return;
    lines.add(
      o.ok ? (text: text(o), ok: true) : (text: '${line.label} - $_writeFailed', ok: false),
    );
    if (line.left > 0) {
      lines.add((text: '${line.label} - ${tr('bk.unread', {'count': line.left})}', ok: false));
    }
  }

  said(
    'chats',
    (o) => tr('bk.res.chats', {'added': o['added'], 'updated': o['updated'], 'kept': o['kept']}),
  );
  said(
    'files',
    (o) => tr('bk.res.files', {'added': o['added'], 'renamed': o['renamed'], 'same': o['same']}),
  );
  said(
    'skills',
    (o) => tr('bk.res.skills', {'added': o['added'], 'replaced': o['replaced'], 'kept': o['kept']}),
  );
  said('mcp', (o) => tr('bk.res.mcp', {'added': o['added'], 'kept': o['kept']}));
  said('facts', (o) => tr('bk.res.memory', {'added': o['added'], 'kept': o['kept']}));
  final facts = r['facts'];
  if (facts != null && facts.ok && facts['full'] > 0) {
    lines.add((text: tr('bk.res.memoryFull', {'count': facts['full']}), ok: false));
  }
  said('lessons', (o) => tr('bk.res.lessons', {'added': o['added'], 'kept': o['kept']}));
  final lessons = r['lessons'];
  if (lessons != null && lessons.ok && lessons['full'] > 0) {
    lines.add((text: tr('bk.res.lessonsFull', {'count': lessons['full']}), ok: false));
  }
  final mcp = r['mcp'];
  if (mcp != null && mcp.ok) {
    if (mcp['allowed'] > 0) {
      lines.add((text: tr('bk.res.mcpAllow', {'count': mcp['allowed']}), ok: true));
    }
    if (mcp['signIn'] > 0) {
      lines.add((text: tr('bk.res.signIn'), ok: true));
    }
    if (mcp['noHeaders'] > 0) {
      lines.add((text: tr('bk.res.noHeaders'), ok: true));
    }
  }
  said('models', (_) => tr('bk.res.models'));
  said('settings', (_) => tr('bk.res.settings'));
  final k = r['keys'];
  if (k != null) {
    lines.add(
      k.ok
          ? (text: tr('bk.res.keys', {'added': k['added'], 'kept': k['kept']}), ok: true)
          : (text: '${tr('bk.keysInside')} - $_writeFailed', ok: false),
    );
  } else if (!keys) {
    lines.add((text: tr('bk.res.noKeys'), ok: true));
  }
  if (keysLeftOut > 0) {
    lines.add((text: trn('fl.bk.keysLeftOut', keysLeftOut), ok: true));
  }
  return lines;
}

/// "Restore from a backup".
Future<void> showRestoreDialog(BuildContext context, BackupDeps deps) {
  final busy = ValueNotifier(false);
  final restored = ValueNotifier(false);
  return _showFrame(
    context,
    title: tr('bk.restore'),
    key: const ValueKey('restore-dialog'),
    busy: busy,
    // Closed after a restore: the app reads everything again, as "Restart the app" does.
    onClose: () {
      if (restored.value) unawaited(deps.onRestored());
    },
    body: (dialogContext) => _RestoreBody(deps: deps, busy: busy, restored: restored),
  ).whenComplete(() {
    busy.dispose();
    restored.dispose();
  });
}

class _RestoreBody extends StatefulWidget {
  const _RestoreBody({required this.deps, required this.busy, required this.restored});
  final BackupDeps deps;
  final ValueNotifier<bool> busy;
  final ValueNotifier<bool> restored;
  @override
  State<_RestoreBody> createState() => _RestoreBodyState();
}

class _RestoreBodyState extends State<_RestoreBody> {
  /// 'pick' | 'summary' | 'done'.
  String _at = 'pick';
  bool _busy = false;
  String? _problem;

  /// The technical reason of [_problem], when there is one ([restoreReason]).
  String? _reason;
  OpenedBackup? _backup;
  final _chosen = {for (final p in _choosable) p: true};
  List<String> _clashes = const [];
  bool _replaceSkills = false;
  final _passphrase = TextEditingController();
  RestoreResult? _result;
  bool _withKeys = false;
  int _keysLeftOut = 0;

  @override
  void dispose() {
    _passphrase.dispose();
    super.dispose();
  }

  void _setBusy(bool b) {
    _busy = b;
    widget.busy.value = b;
  }

  void _fail(String problem, Object err, [StackTrace? at]) {
    if (!mounted) return;
    setState(() {
      _problem = problem;
      _reason = restoreReason(err, at);
    });
  }

  Future<void> _choose() async {
    setState(() {
      _problem = null;
      _reason = null;
      _setBusy(true);
    });
    try {
      final Uint8List? bytes;
      try {
        bytes = await widget.deps.pick!();
      } on BackupError {
        rethrow;
      } on Object catch (err, at) {
        // The dialog or the reading failed: that says nothing about the backup itself.
        _fail(tr('fl.bk.notOpened'), err, at);
        return;
      }
      if (bytes == null) return;
      checkBackupSize(bytes.length);
      await _turn();
      final backup = openBackup(bytes, builtinSkills: widget.deps.builtinSkills);
      final mine = {
        for (final s in await widget.deps.io.ownSkills().catchError((Object _) => <SkillDraft>[]))
          s.name,
      };
      if (!mounted) return;
      setState(() {
        _backup = backup;
        _clashes = [
          for (final s in backup.skills?.value ?? const <SkillDraft>[])
            if (mine.contains(s.name)) s.name,
        ];
        for (final p in _choosable) {
          _chosen[p] = _chosen[p]! && (_okOf(backup, p) ?? false);
        }
        _at = 'summary';
      });
    } on BackupError catch (err) {
      _fail(_openProblem(err.code), err);
    } on Object catch (err, at) {
      _fail(_openProblem('damaged'), err, at);
    } finally {
      if (mounted) setState(() => _setBusy(false));
    }
  }

  Future<void> _restore({required bool withKeys}) async {
    final backup = _backup!;
    setState(() {
      _problem = null;
      _setBusy(true);
    });
    await _turn();
    ({List<BackupKey> keys, Map<String, Map<String, String>> headers})? keys;
    var modelPatch = const <String, Object?>{};
    var siteHeaders = const <String, Map<String, String>>{};
    var keysLeftOut = 0;
    final envelope = backup.keys;
    if (withKeys && envelope != null && envelope.ok) {
      final passphrase = _passphrase.text;
      if (passphrase.isEmpty) {
        setState(() {
          _problem = tr('bk.err.needPassphrase');
          _setBusy(false);
        });
        return;
      }
      try {
        final web = backup.web;
        final plain = await decryptKeys(
          envelope.value,
          passphrase,
          backup.manifest.id,
          backupFormat: keysFormatFor(web != null),
          derive: widget.deps.derive,
        );
        if (!mounted) return;
        final servers = _chosen['mcp']! && (backup.mcp?.ok ?? false)
            ? backup.mcp!.value!
            : const <BackupServer>[];
        // A site's values are only those of a site of the backup's settings.
        final sites = (backup.settings?.ok ?? false)
            ? parseSiteKeys(backup.settings!.value!['siteKeys']) ?? const <SiteKeyRecord>[]
            : const <SiteKeyRecord>[];
        if (sites.isNotEmpty) siteHeaders = checkSiteValues(plain.siteHeaders, sites);
        if (web != null) {
          final checked = checkWebKeys(
            KeysPlain(
              providers: plain.providers,
              mcpHeaders: servers.isEmpty ? const {} : plain.mcpHeaders,
            ),
            servers,
            web,
          );
          keys = (keys: checked.keys, headers: checked.headers);
          modelPatch = checked.model;
          keysLeftOut = checked.leftOut;
        } else {
          keys = checkKeys(plain.providers, servers.isEmpty ? const {} : plain.mcpHeaders, servers);
        }
      } on KeysError catch (err) {
        if (!mounted) return;
        setState(() {
          _problem = err.code == 'passphrase' ? tr('bk.err.passphrase') : _openProblem('damaged');
          _setBusy(false);
        });
        return;
      } on Object {
        if (!mounted) return;
        setState(() {
          _problem = _openProblem('damaged');
          _setBusy(false);
        });
        return;
      }
    }
    final hold = widget.deps.hold;
    final release = hold == null ? () {} : await hold();
    if (release == null) {
      if (mounted) setState(() => _setBusy(false));
      return;
    }
    _passphrase.clear();
    final RestoreResult result;
    try {
      result = await restoreBackup(
        backup,
        RestoreChoice(
          chats: _chosen['chats']!,
          settings: _chosen['settings']!,
          models: _chosen['models']!,
          skills: _chosen['skills']!,
          mcp: _chosen['mcp']!,
          facts: _chosen['facts']!,
          lessons: _chosen['lessons']!,
          files: _chosen['files']!,
          replaceSkills: _replaceSkills,
          keys: keys,
          modelPatch: modelPatch,
          siteHeaders: siteHeaders,
        ),
        widget.deps.io,
      );
    } on Object catch (err, at) {
      // Every part answers for its own writes: what throws here came before any of them.
      release();
      _fail(tr('fl.bk.notOpened'), err, at);
      if (mounted) setState(() => _setBusy(false));
      return;
    }
    widget.restored.value = true;
    if (!mounted) return;
    setState(() {
      _result = result;
      _withKeys = keys != null;
      _keysLeftOut = keysLeftOut;
      _at = 'done';
      _setBusy(false);
    });
  }

  @override
  Widget build(BuildContext context) => switch (_at) {
    'summary' => _summary(context),
    'done' => _done(context),
    _ => _pick(context),
  };

  Widget _pick(BuildContext context) => Gapped(
    gap: 14,
    children: [
      Lead(_restoreLead, size: 16),
      if (_problem != null)
        _line(context, _problem!, tone: 'error', key: const ValueKey('restore-error')),
      if (_reason != null)
        SelectableText(
          _reason!,
          key: const ValueKey('restore-reason'),
          style: bodyText(DemoLook.read(context), size: 13),
        ),
      _actions([
        AppButton(
          key: const ValueKey('restore-choose'),
          label: _busy ? tr('common.working') : tr('bk.choose'),
          primary: true,
          onPressed: _busy ? null : () => unawaited(_choose()),
        ),
        AppButton(
          label: tr('common.cancel'),
          onPressed: _busy ? null : () => Navigator.of(context).pop(),
        ),
      ]),
    ],
  );

  Widget _summary(BuildContext context) {
    final b = _backup!;
    final created = DateTime.tryParse(b.manifest.created);
    final keysInside = b.manifest['keys'] == 1;
    final keysOk = b.keys?.ok ?? false;
    return Gapped(
      gap: 14,
      children: [
        if (created != null)
          Text(
            tr('bk.made', {'date': backupDate(created)}),
            key: const ValueKey('restore-made'),
            style: bodyText(DemoLook.read(context), size: 16),
          ),
        Gapped(
          gap: 2,
          children: [
            for (final part in _choosable)
              if (partLine(b, part) case final line?)
                Gapped(
                  key: ValueKey('restore-part-$part'),
                  gap: 0,
                  children: [
                    _Check(
                      key: ValueKey('restore-check-$part'),
                      checked: _chosen[part]!,
                      label: line.label,
                      onChanged: !line.ok || _busy
                          ? null
                          : (v) => setState(() => _chosen[part] = v),
                    ),
                    if (!line.ok) _line(context, _partBad, tone: 'error'),
                    if (line.left > 0)
                      _line(
                        context,
                        tr('bk.unread', {'count': line.left}),
                        tone: 'error',
                        key: ValueKey('restore-left-$part'),
                      ),
                  ],
                ),
          ],
        ),
        if (_clashes.isNotEmpty && _chosen['skills']!)
          _Check(
            key: const ValueKey('restore-replace-skills'),
            checked: _replaceSkills,
            label: tr('bk.replaceSkills', {'names': _clashes.join(', ')}),
            onChanged: _busy ? null : (v) => setState(() => _replaceSkills = v),
          ),
        _line(context, _merge),
        if (b.web case final web? when web.leftOut.isNotEmpty)
          Gapped(
            key: const ValueKey('restore-web-left-out'),
            gap: 2,
            children: [
              _line(context, _fromWeb),
              for (final l in webLeftOutLines(web)) _line(context, '• $l'),
            ],
          ),
        if (!keysInside)
          AppNote(tr('bk.keysOutside'))
        else if (keysOk) ...[
          AppNote(tr('bk.keysInside')),
          _Secret(
            key: const ValueKey('restore-passphrase'),
            label: tr('bk.keysPassphrase'),
            controller: _passphrase,
            enabled: !_busy,
          ),
        ] else
          _line(context, '${tr('bk.keysInside')} $_partBad', tone: 'error'),
        if (_problem != null)
          _line(context, _problem!, tone: 'error', key: const ValueKey('restore-error')),
        _actions([
          AppButton(
            key: const ValueKey('restore-now'),
            label: _busy ? tr('common.working') : tr('bk.restoreNow'),
            primary: true,
            onPressed: _busy ? null : () => unawaited(_restore(withKeys: true)),
          ),
          if (keysOk)
            AppButton(
              key: const ValueKey('restore-no-keys'),
              label: tr('bk.restoreNoKeys'),
              onPressed: _busy ? null : () => unawaited(_restore(withKeys: false)),
            ),
          AppButton(
            label: tr('common.cancel'),
            onPressed: _busy ? null : () => Navigator.of(context).pop(),
          ),
        ]),
      ],
    );
  }

  Widget _done(BuildContext context) => Semantics(
    liveRegion: true,
    child: Gapped(
      gap: 14,
      children: [
        _line(context, tr('bk.done'), tone: 'ok'),
        Gapped(
          key: const ValueKey('restore-result'),
          gap: 0,
          children: [
            for (final l in resultLines(
              _result!,
              _backup!,
              keys: _withKeys,
              keysLeftOut: _keysLeftOut,
            ))
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: l.ok
                    ? Text(l.text, style: bodyText(DemoLook.read(context), size: 16))
                    : _line(context, l.text, tone: 'error'),
              ),
          ],
        ),
        _actions([
          AppButton(
            key: const ValueKey('restore-restart'),
            label: tr('bk.restart'),
            primary: true,
            onPressed: () {
              Navigator.of(context).pop();
              unawaited(widget.deps.onRestored());
            },
          ),
        ]),
      ],
    ),
  );
}

/// The start screen's way in for a new copy of the app (`RestoreStart`): restore the old copy's
/// backup.
class RestoreStart extends StatelessWidget {
  const RestoreStart({super.key, required this.deps});
  final BackupDeps deps;
  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Container(
      key: const ValueKey('restore-start'),
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.only(top: 16),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: look.border)),
      ),
      child: Gapped(
        gap: 8,
        children: [
          SectionTitle(tr('bk.title')),
          Text(tr('bk.start'), style: bodyText(look, size: 14, color: look.muted)),
          Wrap(
            children: [
              AppButton(
                key: const ValueKey('restore-start-open'),
                label: tr('bk.restore'),
                small: true,
                onPressed: () => unawaited(showRestoreDialog(context, deps)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

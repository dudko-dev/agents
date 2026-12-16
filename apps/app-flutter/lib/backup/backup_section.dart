// Settings → App and data → Backup, as the app has it (`BackupSection.tsx`): what a backup is,
// when the last one was made, "Back up" (one file to save: the files unless unticked, the keys
// only under a passphrase typed twice) and "Restore from a backup" (the file read and checked
// whole, what is in it shown part by part before anything is written, the keys only with the
// backup's passphrase - a wrong one writes nothing). After a restore the app reads its stores
// again ("Restart the app").

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../app/controls.dart';
import '../app/key_form.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'format.dart';
import 'keys.dart';
import 'read.dart';
import 'restore.dart';
import 'web.dart';
import 'write.dart';
import '../skills/import.dart' show SkillDraft;
import 'zip_write.dart';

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
    this.derive = pbkdf2Sha256,
  });
  final BackupIo io;
  final SaveBackupFile? save;
  final PickBackupFile? pick;
  final Iterable<String> builtinSkills;
  final Future<int?> Function() readLast;
  final Future<void> Function(int at) writeLast;

  /// "Restart the app": every store read again.
  final Future<void> Function() onRestored;

  /// The passphrase's key derivation (a test's fast one).
  final DeriveKey derive;
}

// ── words ─────────────────────────────────────────────────────────────────────────────────────

const _lead =
    'One file with your chats, settings, model choices, skills and MCP servers - and, if you '
    'choose, your files and your keys. Keep it outside this app: in Files, on a cloud drive or on '
    'a computer.';
const _passphraseHint =
    'At least $passphraseMin characters. A few unrelated words are easy to remember and hard to '
    'guess.';
const _noKeys =
    'Without a passphrase the keys are not in this backup - you will enter them again after a '
    'restore.';
const _withKeys =
    'Your keys and MCP header values go into the backup, encrypted with this passphrase. Without '
    'it nobody can read them, not even this app. Keep the passphrase apart from the file.';
const _oauthNote = 'Sign-ins to MCP servers are never in a backup: after a restore, sign in again.';
const _restoreLead =
    'Choose a backup file this app or the web app (agent.dudko.dev/app) made. Nothing is written '
    'before you have seen what is in it.';
const _fromWeb =
    'A backup of the web app: what this app has comes back. Not restored, because this app does '
    'not have it:';

/// What of a web backup does not come back here, each in words (`WebNotes.leftOut`).
List<String> webLeftOutLines(WebNotes notes) {
  String n(int count, String one, String many) => count == 1 ? one : many;
  return [
    for (final e in notes.leftOut.entries)
      switch (e.key) {
        'chatApps' =>
          'The views of MCP Apps in ${e.value} ${n(e.value, 'chat', 'chats')}: the chats come '
              'back without them.',
        'skillBuiltin' =>
          '${e.value} ${n(e.value, 'skill', 'skills')} with the name of a built-in skill of this '
              'app.',
        'deviceChat' =>
          'The web app\'s "Chat on this device": its models stay in that browser. This app has '
              'its own models on the device.',
        'servers' =>
          '${e.value} of your servers: this app keeps one "Your server" (the chat\'s, else the '
              'first).',
        'roles' =>
          '${e.value} model ${n(e.value, 'choice', 'choices')} on one of your servers or on the '
              'device: those roles are Automatic here.',
        'voices' => 'Your own and cloned voices.',
        'semantic' =>
          'Search by meaning: its provider is not one this app embeds with, so it stays off.',
        'settings' =>
          'Settings this app does not have: pinned and recent models, the fine settings of each '
              'model, decisions, pictures on the device.',
        _ => 'Something else this app does not have.',
      },
  ];
}

const _merge =
    'Chats and files are added beside yours, and nothing of yours is overwritten. A chat that is '
    'in both stays in its newer version.';
const _partBad = 'This part did not pass the checks and is left out.';
const _writeFailed =
    'this part could not be written (is the storage full?), and nothing of it was kept.';

String _openProblem(String code) => switch (code) {
  'not-backup' => 'This file is not a backup of this app.',
  'too-large' || 'files-too-large' => 'This file is larger than a backup of this app can be.',
  'newer' => 'This backup was made by a newer version of the app. Update the app, then try again.',
  _ => 'This backup is damaged or was changed, so it cannot be read. Nothing was restored.',
};

const _months = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', //
];

/// A date and time as the app's English says it (`dateStyle: medium, timeStyle: short`).
String backupDate(DateTime at) {
  final t = at.toLocal();
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  final m = t.minute.toString().padLeft(2, '0');
  return '${_months[t.month - 1]} ${t.day}, ${t.year}, $h:$m ${t.hour < 12 ? 'AM' : 'PM'}';
}

/// A size as the app says it (`formatBytes`: steps of 1,024; MB and GB with one decimal).
String backupBytes(int bytes) {
  String trim(double v, int digits) {
    final s = v.toStringAsFixed(digits);
    return s.contains('.') ? s.replaceFirst(RegExp(r'\.?0+$'), '') : s;
  }

  String grouped(int n) =>
      n.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  if (bytes < 1024) return '${grouped(bytes)} ${bytes == 1 ? 'byte' : 'bytes'}';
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
      title: 'Backup',
      children: [
        const Lead(_lead),
        Text(
          last == null
              ? 'Last backup: never'
              : 'Last backup: ${backupDate(DateTime.fromMillisecondsSinceEpoch(last))}',
          key: const ValueKey('last-backup'),
          style: look.text(size: 14),
        ),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            AppButton(
              key: const ValueKey('backup-open'),
              label: 'Back up',
              primary: true,
              small: true,
              onPressed: widget.deps.save == null
                  ? null
                  : () =>
                        unawaited(showBackupDialog(context, widget.deps).then((_) => _readLast())),
            ),
            AppButton(
              key: const ValueKey('restore-open'),
              label: 'Restore from a backup',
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
    barrierLabel: 'Close',
    barrierColor: const Color(0xb8020409),
    pageBuilder: (dialogContext, _, _) {
      void close() {
        if (busy.value) return;
        Navigator.of(dialogContext).pop();
        onClose?.call();
      }

      return DemoLookScope(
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
                                              label: 'Close',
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
    return Semantics(
      checked: checked,
      enabled: on != null,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: on == null ? null : () => on(!checked),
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
    title: 'Back up',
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
    });
    final passphrase = _first.text;
    if (passphrase.isNotEmpty || _again.text.isNotEmpty) {
      if (passphrase.runes.length < passphraseMin) {
        setState(() => _problem = 'The passphrase is shorter than $passphraseMin characters.');
        return;
      }
      if (passphrase != _again.text) {
        setState(() => _problem = 'The two passphrases are not the same.');
        return;
      }
    }
    setState(() => _setBusy(true));
    // The label says "Working…" before the key is derived (on the web it holds the page).
    await _turn();
    try {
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
        setState(() => _saved = 'Saved as ${made.name}. Keep it outside this app.');
      }
    } on BackupError catch (err) {
      if (!mounted) return;
      setState(
        () => _problem = err.code == 'files-too-large'
            ? 'Your files are more than ${ZipLimits.maxTotalBytes ~/ (1024 * 1024)} MB together: '
                  'too much for one backup. Untick “Include files”, or delete some files first.'
            : 'The backup could not be made. Nothing was saved.',
      );
    } on Object {
      if (mounted) setState(() => _problem = 'The backup could not be made. Nothing was saved.');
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
        const Lead(_lead, size: 16),
        _Check(
          key: const ValueKey('backup-include-files'),
          checked: _includeFiles,
          label: 'Include files',
          onChanged: _busy ? null : (v) => setState(() => _includeFiles = v),
        ),
        if (files != null && files.count > 0)
          _line(context, 'Files: ${files.count}, ${backupBytes(files.bytes)}'),
        Gapped(
          gap: 8,
          children: [
            Text(
              'Keys (optional)',
              style: bodyText(DemoLook.read(context), size: 16, weight: FontWeight.w500),
            ),
            Gapped(
              gap: 12,
              children: [
                _Secret(
                  key: const ValueKey('backup-passphrase'),
                  label: 'Passphrase',
                  controller: _first,
                  enabled: !_busy,
                  onChanged: () => setState(() {}),
                ),
                _Secret(
                  key: const ValueKey('backup-passphrase-again'),
                  label: 'Passphrase again',
                  controller: _again,
                  enabled: !_busy,
                  onChanged: () => setState(() {}),
                ),
                _line(context, _passphraseHint),
                if (strength != null)
                  _line(
                    context,
                    'Strength: $strength',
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
        _actions([
          AppButton(
            key: const ValueKey('backup-download'),
            label: _busy ? 'Working…' : 'Download the backup',
            primary: true,
            onPressed: _busy ? null : () => unawaited(_submit()),
          ),
          AppButton(
            key: const ValueKey('backup-cancel'),
            label: _saved != null ? 'Close' : 'Cancel',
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

/// What the summary says of a part, and whether it can be restored (`partLine`); null: no line.
({String label, bool ok})? partLine(OpenedBackup b, String part) {
  final ok = _okOf(b, part);
  if (ok == null) return null;
  if (part == 'settings') return (label: 'Settings (yours are replaced)', ok: ok);
  final count = _countOf(b, part);
  if (ok && count == 0) return null;
  if (part == 'files') {
    final size = (b.files?.value ?? const <BackupFileInfo>[]).fold(0, (n, f) => n + f.size);
    return (label: 'Files: $count, ${backupBytes(size)}', ok: ok);
  }
  final name = switch (part) {
    'chats' => 'Chats',
    'facts' => 'Notes',
    'lessons' => 'Lessons',
    'skills' => 'Skills',
    'mcp' => 'MCP servers',
    _ => 'Model choices',
  };
  return (label: '$name: $count', ok: ok);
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
  }

  said(
    'chats',
    (o) =>
        'Chats: ${o['added']} added, ${o['updated']} updated, ${o['kept']} kept as they were here.',
  );
  said(
    'files',
    (o) =>
        'Files: ${o['added']} added (${o['renamed']} of them beside a file of the same name), '
        '${o['same']} were here already.',
  );
  said(
    'skills',
    (o) => 'Skills: ${o['added']} added, ${o['replaced']} replaced, ${o['kept']} of yours kept.',
  );
  said('mcp', (o) => 'MCP servers: ${o['added']} added, ${o['kept']} were here already.');
  said('facts', (o) => 'Notes: ${o['added']} added, ${o['kept']} were here already.');
  final facts = r['facts'];
  if (facts != null && facts.ok && facts['full'] > 0) {
    lines.add((text: 'The notes are full: ${facts['full']} left out.', ok: false));
  }
  said('lessons', (o) => 'Lessons: ${o['added']} added, ${o['kept']} were here already.');
  final lessons = r['lessons'];
  if (lessons != null && lessons.ok && lessons['full'] > 0) {
    lines.add((text: 'The lessons are full: ${lessons['full']} left out.', ok: false));
  }
  final mcp = r['mcp'];
  if (mcp != null && mcp.ok) {
    if (mcp['allowed'] > 0) {
      lines.add((
        text:
            'The restored MCP servers bring back “Always allow” for some of their tools '
            '(${mcp['allowed']}). Check them in Settings, MCP servers.',
        ok: true,
      ));
    }
    if (mcp['signIn'] > 0) {
      lines.add((
        text: 'MCP servers that sign in: sign in again in Settings, MCP servers.',
        ok: true,
      ));
    }
    if (mcp['noHeaders'] > 0) {
      lines.add((
        text:
            'MCP servers whose header values were not in the backup cannot connect: remove them '
            'and add them again with their values.',
        ok: true,
      ));
    }
  }
  said('models', (_) => 'Model choices: restored.');
  said('settings', (_) => 'Settings: restored.');
  final k = r['keys'];
  if (k != null) {
    lines.add(
      k.ok
          ? (
              text: 'Keys: ${k['added']} restored, ${k['kept']} kept (this device has its own).',
              ok: true,
            )
          : (text: 'Keys are in this backup, under a passphrase. - $_writeFailed', ok: false),
    );
  } else if (!keys) {
    lines.add((text: 'No keys were restored: enter them again in Settings, Providers.', ok: true));
  }
  if (keysLeftOut > 0) {
    lines.add((
      text:
          'Keys of $keysLeftOut ${keysLeftOut == 1 ? 'provider or server' : 'providers or servers'} '
          'this app does not have were left out.',
      ok: true,
    ));
  }
  return lines;
}

/// "Restore from a backup".
Future<void> showRestoreDialog(BuildContext context, BackupDeps deps) {
  final busy = ValueNotifier(false);
  final restored = ValueNotifier(false);
  return _showFrame(
    context,
    title: 'Restore from a backup',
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

  Future<void> _choose() async {
    setState(() {
      _problem = null;
      _setBusy(true);
    });
    try {
      final bytes = await widget.deps.pick!();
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
      if (mounted) setState(() => _problem = _openProblem(err.code));
    } on Object {
      if (mounted) setState(() => _problem = _openProblem('damaged'));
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
    var keysLeftOut = 0;
    final envelope = backup.keys;
    if (withKeys && envelope != null && envelope.ok) {
      final passphrase = _passphrase.text;
      if (passphrase.isEmpty) {
        setState(() {
          _problem = "Type the backup's passphrase, or restore without the keys.";
          _setBusy(false);
        });
        return;
      }
      try {
        final web = backup.web;
        final plain = decryptKeys(
          envelope.value,
          passphrase,
          backup.manifest.id,
          backupFormat: keysFormatFor(web != null),
          derive: widget.deps.derive,
        );
        final servers = _chosen['mcp']! && (backup.mcp?.ok ?? false)
            ? backup.mcp!.value!
            : const <BackupServer>[];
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
        setState(() {
          _problem = err.code == 'passphrase'
              ? 'This passphrase does not open the keys of this backup. Nothing was restored.'
              : _openProblem('damaged');
          _setBusy(false);
        });
        return;
      } on Object {
        setState(() {
          _problem = _openProblem('damaged');
          _setBusy(false);
        });
        return;
      }
    }
    _passphrase.clear();
    final result = await restoreBackup(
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
      ),
      widget.deps.io,
    );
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
      const Lead(_restoreLead, size: 16),
      if (_problem != null)
        _line(context, _problem!, tone: 'error', key: const ValueKey('restore-error')),
      _actions([
        AppButton(
          key: const ValueKey('restore-choose'),
          label: _busy ? 'Working…' : 'Choose the backup file',
          primary: true,
          onPressed: _busy ? null : () => unawaited(_choose()),
        ),
        AppButton(label: 'Cancel', onPressed: _busy ? null : () => Navigator.of(context).pop()),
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
            'Made on ${backupDate(created)}.',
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
                  ],
                ),
          ],
        ),
        if (_clashes.isNotEmpty && _chosen['skills']!)
          _Check(
            key: const ValueKey('restore-replace-skills'),
            checked: _replaceSkills,
            label: 'Replace my skills of the same name: ${_clashes.join(', ')}',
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
          const AppNote('Keys are not in this backup - you will enter them again.')
        else if (keysOk) ...[
          const AppNote('Keys are in this backup, under a passphrase.'),
          _Secret(
            key: const ValueKey('restore-passphrase'),
            label: "The backup's passphrase",
            controller: _passphrase,
            enabled: !_busy,
          ),
        ] else
          _line(context, 'Keys are in this backup, under a passphrase. $_partBad', tone: 'error'),
        if (_problem != null)
          _line(context, _problem!, tone: 'error', key: const ValueKey('restore-error')),
        _actions([
          AppButton(
            key: const ValueKey('restore-now'),
            label: _busy ? 'Working…' : 'Restore',
            primary: true,
            onPressed: _busy ? null : () => unawaited(_restore(withKeys: true)),
          ),
          if (keysOk)
            AppButton(
              key: const ValueKey('restore-no-keys'),
              label: 'Restore without the keys',
              onPressed: _busy ? null : () => unawaited(_restore(withKeys: false)),
            ),
          AppButton(label: 'Cancel', onPressed: _busy ? null : () => Navigator.of(context).pop()),
        ]),
      ],
    );
  }

  Widget _done(BuildContext context) => Semantics(
    liveRegion: true,
    child: Gapped(
      gap: 14,
      children: [
        _line(context, 'Restored. Restart the app to see everything.', tone: 'ok'),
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
            label: 'Restart the app',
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
          const SectionTitle('Backup'),
          Text(
            'Moving from another copy of the app? Restore its backup here.',
            style: bodyText(look, size: 14, color: look.muted),
          ),
          Wrap(
            children: [
              AppButton(
                key: const ValueKey('restore-start-open'),
                label: 'Restore from a backup',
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

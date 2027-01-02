// The Flutter counterparts of the React package's `HostSettings.tsx` and of the change card of its
// `ToolApprovalPrompt.tsx`, for an agent that sets up its own app (`createHostSettings`): what a
// person reads before allowing a change, the line under an answer for a change that was made (with
// the person's own Undo), and the built-in "App settings" card beside a list of MCP servers. Every
// word of the host's is drawn as plain text.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show NamedError;
import 'package:dudko_agent/host_settings.dart';
import 'package:flutter/widgets.dart';

import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'icons.dart';
import 'motion.dart';
import 'parts.dart';
import 'prompts.dart' show ChatPromptCard;
import 'select.dart';

/// A setting's value in words: the host's ([text]), or "On" / "Off".
String hostValueText(Object? value, String? text, AgentLabels l) {
  if (text != null) return text;
  if (value is bool) return l.t(value ? 'valueOn' : 'valueOff');
  if (value is double && value.isFinite && value == value.truncateToDouble()) {
    return '${value.toInt()}';
  }
  return value == null ? '' : '$value';
}

/// Buttons of the change card and of the line are 40 px under a finger or on a phone.
bool _touch(BuildContext context) =>
    ChatPointerScope.coarseOf(context) || MediaQuery.sizeOf(context).width <= 480;

/// An address in full, its host set apart (`.awr-change__url`, `.awr-change__host`): what a person
/// reads before allowing it. Drawn as it is, never re-written.
class HostAddress extends StatelessWidget {
  const HostAddress({super.key, required this.url, this.fontSize = 12});
  final String url;
  final double fontSize;

  static final _address = RegExp(r'^([A-Za-z][A-Za-z0-9+.\-]*://)([^/?#\\]*)([\s\S]*)$');

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final style = t.text(size: fontSize, mono: true);
    final m = _address.firstMatch(url);
    final authority = m?[2] ?? '';
    // Whatever stands before an `@` is not the host.
    final at = authority.lastIndexOf('@') + 1;
    return Text.rich(
      TextSpan(
        style: style,
        children: m == null || authority.length == at
            ? [TextSpan(text: url)]
            : [
                TextSpan(text: '${m[1]}${authority.substring(0, at)}'),
                TextSpan(
                  text: authority.substring(at),
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    backgroundColor: t.accent.withValues(alpha: 0.18),
                  ),
                ),
                TextSpan(text: m[3]),
              ],
      ),
      textDirection: TextDirection.ltr,
    );
  }
}

/// The card for a change of the app itself (`approval.change`; the React package's
/// `ChangeConsentCard`): the host's own name of the setting, what it is and what it would be - or
/// an action's address in full. Nothing on it is the model's words, and there is no "always
/// allow": each change is asked.
class ChangeConsentCard extends StatelessWidget {
  const ChangeConsentCard({
    super.key,
    required this.approval,
    required this.change,
    required this.onApprove,
    required this.onDeny,
  });
  final ApprovalView approval;
  final ApprovalChangeView change;
  final void Function(String id, {required bool remember}) onApprove;
  final void Function(String id, String? reason) onDeny;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final lead = l.t(change.kind == 'setting' ? 'approvalLeadSetting' : 'approvalLeadAction');
    String value(Map<String, Object?> v) =>
        hostValueText(v['value'], v['text'] is String ? v['text'] as String : null, l);
    final plain = t.text(size: 13);
    final rows = <(String, Widget)>[
      if (change.from case final from?) (l.t('changeNow'), Text(value(from), style: plain)),
      if (change.to case final to?)
        (l.t('changeNext'), Text(value(to), style: t.text(size: 13, weight: FontWeight.w700))),
      if (change.url case final url?) (l.t('changeAddress'), HostAddress(url: url)),
      for (final line in change.lines) (line.label, Text(line.value, style: plain)),
    ];
    final height = ChatPointerScope.coarseOf(context) ? minTarget : (_touch(context) ? 40.0 : null);
    return Semantics(
      container: true,
      label: '$lead ${change.label}',
      child: ChatRiseIn(
        child: ChatPromptCard(
          key: ValueKey('change-${approval.id}'),
          children: [
            // `.awr-approval__head`: the shield and the lead.
            Row(
              children: [
                AwrIcon(AwrIcons.shield, size: 14, color: t.accent),
                const SizedBox(width: 6),
                Expanded(child: Text(lead, style: plain)),
              ],
            ),
            // `.awr-change__label`.
            Text(change.label, style: t.text(size: 13, weight: FontWeight.w600)),
            // `.awr-change`: the names beside the values.
            if (rows.isNotEmpty)
              Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(color: t.subtle, borderRadius: BorderRadius.circular(6)),
                child: Table(
                  columnWidths: const {
                    0: MinColumnWidth(IntrinsicColumnWidth(), FractionColumnWidth(0.45)),
                    1: FlexColumnWidth(),
                  },
                  defaultVerticalAlignment: TableCellVerticalAlignment.top,
                  children: [
                    for (var i = 0; i < rows.length; i++)
                      TableRow(
                        children: [
                          Padding(
                            padding: EdgeInsetsDirectional.only(top: i == 0 ? 0 : 4, end: 12),
                            child: Text(rows[i].$1, style: t.text(size: 13, color: t.muted)),
                          ),
                          Padding(
                            padding: EdgeInsets.only(top: i == 0 ? 0 : 4),
                            child: rows[i].$2,
                          ),
                        ],
                      ),
                  ],
                ),
              ),
            // `.awr-change__note`: the host's warning, a bar at its start.
            if (change.note case final note?)
              Container(
                padding: const EdgeInsetsDirectional.only(start: 8),
                decoration: BoxDecoration(
                  border: BorderDirectional(start: BorderSide(color: t.accent, width: 3)),
                ),
                child: Text(note, style: t.text(size: 12)),
              ),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                ChatButton(
                  key: ValueKey('approve-${approval.id}'),
                  label: l.t('approve'),
                  filled: true,
                  minHeight: height,
                  onPressed: () => onApprove(approval.id, remember: false),
                ),
                ChatButton(
                  key: ValueKey('deny-${approval.id}'),
                  label: l.t('deny'),
                  danger: true,
                  minHeight: height,
                  onPressed: () => onDeny(approval.id, l.t('declinedReason')),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// The line under an answer for a change the assistant made (`.awr-hostchange`; the React
/// package's `HostChangeNote`): what changed, and the person's own "Undo" while it can still go
/// back. How it stands is asked of the host, again whenever the line is drawn anew or its screen
/// comes back to the front, so it is right after a reload too.
class HostChangeNote extends StatefulWidget {
  const HostChangeNote({
    super.key,
    required this.change,
    required this.hostSettings,
    this.allowUndo = true,
    this.animate = false,
  });

  /// `hostSettings.changeOf(call.name, call.output)`.
  final HostChange change;

  /// `createHostSettings(...)`: asked how the change stands, and for "Undo".
  final HostSettings hostSettings;

  /// Offer "Undo" where the change can be taken back.
  final bool allowUndo;

  /// It arrives while the person watches: it rises in.
  final bool animate;

  @override
  State<HostChangeNote> createState() => _HostChangeNoteState();
}

class _HostChangeNoteState extends State<HostChangeNote> {
  HostChangeState? _state;
  var _busy = false;

  /// The change whose last "Undo" was refused: another "Undo" of the action was still running.
  String? _stillBusy;
  var _reads = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // A screen that comes back (Settings closed over the chat) asks again.
    ModalRoute.isCurrentOf(context);
    _read();
  }

  @override
  void didUpdateWidget(HostChangeNote old) {
    super.didUpdateWidget(old);
    final a = old.change, b = widget.change;
    if (a.id != b.id ||
        a.from?.value != b.from?.value ||
        a.to?.value != b.to?.value ||
        a.url != b.url) {
      _state = null;
    }
    _read();
  }

  void _read() {
    final n = ++_reads;
    unawaited(() async {
      final HostChangeState next;
      try {
        next = await widget.hostSettings.changeState(widget.change);
      } catch (_) {
        return;
      }
      if (mounted && n == _reads && next != _state) {
        setState(() {
          _state = next;
          // The busy words were about the line as it stood.
          _stillBusy = null;
        });
      }
    }());
  }

  Future<void> _undo() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _stillBusy = null;
    });
    final change = widget.change;
    try {
      await widget.hostSettings.undo(change);
    } on NamedError catch (e) {
      // By its name: a published core may be without the class.
      if (e.name == 'UndoStillBusyError') _stillBusy = change.id;
    } catch (_) {
      // The host's refusal: the line says how it stands, read again below.
    }
    if (!mounted) return;
    setState(() => _busy = false);
    _read();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final change = widget.change;
    final state = _state;
    final setting = change.kind == 'setting';
    final what = setting
        ? '${hostValueText(change.from?.value, change.from?.text, l)} → '
              '${hostValueText(change.to?.value, change.to?.text, l)}'
        : change.url ?? '';
    final undone = state == HostChangeState.undone;
    final undoable = widget.allowUndo && change.undoable;
    final height = _touch(context) ? 40.0 : 32.0;
    final label = t.text(size: 11, color: t.muted);
    final later = setting && change.applies == HostApplies.nextMessage;
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(l.t(setting ? 'changeMade' : 'changeDone'), style: label),
        const SizedBox(height: 1),
        Text.rich(
          TextSpan(
            style: t.text(size: 13),
            children: [
              TextSpan(text: change.label),
              if (what.isNotEmpty) ...[
                const TextSpan(text: ': '),
                TextSpan(
                  text: what,
                  // `.awr-hostchange.is-undone .awr-hostchange__what`.
                  style: undone
                      ? TextStyle(color: t.muted, decoration: TextDecoration.lineThrough)
                      : null,
                ),
              ],
            ],
          ),
        ),
        // Held in its place until the host has said how the change stands: nothing jumps.
        if (later && (state == null || state == HostChangeState.applied)) ...[
          const SizedBox(height: 1),
          Visibility(
            visible: state != null,
            maintainSize: true,
            maintainAnimation: true,
            maintainState: true,
            child: Text(l.t('changeNextMessage'), style: label),
          ),
        ],
        if (_stillBusy == change.id && state == HostChangeState.applied) ...[
          const SizedBox(height: 1),
          Semantics(liveRegion: true, child: Text(l.t('changeBusy'), style: label)),
        ],
      ],
    );
    Widget words(String text) => ConstrainedBox(
      constraints: BoxConstraints(minWidth: 64, minHeight: height),
      child: Center(
        widthFactor: 1,
        heightFactor: 1,
        child: Text(text, style: t.text(size: 12, color: t.muted)),
      ),
    );
    final Widget? end = !undoable
        ? null
        : switch (state) {
            // The button's room until the host has answered.
            null => SizedBox(width: 64, height: height),
            HostChangeState.undone => words(l.t('memoryUndone')),
            HostChangeState.changed => words(l.t('changeSince')),
            HostChangeState.applied => ChatPressable(
              key: const ValueKey('host-change-undo'),
              onPressed: _busy ? null : () => unawaited(_undo()),
              semanticLabel: '${l.t('memoryUndo')}: ${change.label}',
              excludeSemantics: true,
              // `.awr-hostchange__undo`: a pill.
              builder: (context, press) => Opacity(
                opacity: _busy ? 0.6 : 1,
                child: Container(
                  constraints: BoxConstraints(minWidth: 64, minHeight: height),
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  foregroundDecoration: chatFocusRing(t, press.focused, 999),
                  decoration: BoxDecoration(
                    color: t.bg,
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: press.hovered ? t.accent : t.border),
                  ),
                  child: Center(
                    widthFactor: 1,
                    heightFactor: 1,
                    child: Text(l.t('memoryUndo'), style: t.text(size: 12)),
                  ),
                ),
              ),
            ),
            HostChangeState.unavailable => null,
          };
    return ChatRiseIn(
      fast: true,
      enabled: widget.animate,
      child: Semantics(
        container: true,
        explicitChildNodes: true,
        child: Container(
          key: ValueKey('host-change-${change.id}'),
          padding: const EdgeInsetsDirectional.fromSTEB(10, 6, 6, 6),
          decoration: BoxDecoration(
            color: t.subtle,
            borderRadius: BorderRadius.circular(t.radius),
            border: Border.all(color: t.border),
          ),
          child: Row(
            children: [
              AwrIcon(AwrIcons.sliders, size: 14, color: t.accent),
              const SizedBox(width: 8),
              Expanded(
                // A duration of zero would have `AnimatedSize` mark itself during layout.
                child: stillMotion(context) || t.motionBase == Duration.zero
                    ? body
                    : AnimatedSize(
                        duration: t.motionBase,
                        curve: t.motionCurve,
                        alignment: AlignmentDirectional.topStart,
                        child: body,
                      ),
              ),
              if (end != null) ...[const SizedBox(width: 8), end],
            ],
          ),
        ),
      ),
    );
  }
}

/// The built-in "App settings" card beside a list of MCP servers (`.awr-hostsettings`; the React
/// package's `HostSettingsCard`): the switch of the whole feature, and each tool with "Ask every
/// time" or "Off" - never "Allow", and the card says why. It is not a server: no address, no
/// connect, no delete.
class HostSettingsCard extends StatelessWidget {
  const HostSettingsCard({
    super.key,
    required this.entries,
    required this.enabled,
    required this.onEnabledChange,
    required this.off,
    required this.onOffChange,
  });

  /// `createHostSettings(...).entries`: the tools and actions, whether or not they are off.
  final List<HostSettingsEntry> entries;

  /// The switch of the whole feature.
  final bool enabled;
  final ValueChanged<bool> onEnabledChange;

  /// The names that are off (`createHostSettings(declaration, off: off)`).
  final Iterable<String> off;
  final void Function(String name, bool off) onOffChange;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final lead = t.text(size: 12, color: t.muted);
    return Semantics(
      container: true,
      explicitChildNodes: true,
      // `.awr-hostsettings`: framed like a server's card.
      child: ChatCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        child: Column(
          key: const ValueKey('host-settings'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            // `.awr-hostsettings__head`: the name, "built in", and the switch at the end.
            Row(
              children: [
                AwrIcon(AwrIcons.sliders, size: 16, color: t.accent),
                const SizedBox(width: 8),
                Expanded(
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Semantics(
                        header: true,
                        child: Text(
                          l.t('hostSettingsTitle'),
                          style: t.text(size: 14, weight: FontWeight.w600),
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: t.border),
                        ),
                        child: Text(
                          l.t('hostSettingsBuiltIn'),
                          style: t.text(size: 11, color: t.muted),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                _HostSwitch(
                  key: const ValueKey('host-settings-switch'),
                  value: enabled,
                  label: l.t('hostSettingsSwitch'),
                  onChanged: onEnabledChange,
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(l.t('hostSettingsLead'), style: lead),
            const SizedBox(height: 8),
            Text(l.t('hostSettingsNote'), style: lead),
            // The list folds by height, so what is under the card slides, never jumps.
            ChatFold(
              open: enabled,
              child: Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final entry in entries)
                      _HostTool(
                        key: ValueKey('host-tool-${entry.name}'),
                        entry: entry,
                        off: off.contains(entry.name),
                        onOffChange: (v) => onOffChange(entry.name, v),
                      ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// `.awr-hostsettings__switch`: a 36 x 20 track with a 16 px knob in a 44 px target.
class _HostSwitch extends StatelessWidget {
  const _HostSwitch({super.key, required this.value, required this.label, required this.onChanged});
  final bool value;
  final String label;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final duration = stillMotion(context) ? Duration.zero : t.motionFast;
    return ChatPressable(
      onPressed: () => onChanged(!value),
      toggled: value,
      semanticLabel: label,
      tooltip: label,
      builder: (context, state) => SizedBox(
        width: minTarget,
        height: minTarget,
        child: Center(
          child: AnimatedContainer(
            duration: duration,
            curve: t.motionCurve,
            width: 36,
            height: 20,
            padding: const EdgeInsets.all(2),
            alignment: value ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
            foregroundDecoration: chatFocusRing(t, state.focused, 10),
            decoration: BoxDecoration(
              color: value ? t.accent : Color.lerp(t.bg, t.muted, 0.55),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Container(
              width: 16,
              height: 16,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: t.bg,
                boxShadow: const [
                  BoxShadow(color: Color(0x59000000), offset: Offset(0, 1), blurRadius: 2),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// `.awr-hostsettings__tool`: a tool's name and words, and its "Ask every time" / "Off".
class _HostTool extends StatelessWidget {
  const _HostTool({super.key, required this.entry, required this.off, required this.onOffChange});
  final HostSettingsEntry entry;
  final bool off;
  final ValueChanged<bool> onOffChange;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final (name, text) = entry.label != null
        ? (entry.label!, entry.description)
        : entry.changes
        ? (l.t('hostSettingsSet'), l.t('hostSettingsSetText'))
        : (l.t('hostSettingsLook'), l.t('hostSettingsLookText'));
    final options = [
      ('on', l.t(entry.changes ? 'hostSettingsAsk' : 'hostSettingsReads')),
      ('off', l.t('valueOff')),
    ];
    final words = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(name, style: t.text(size: 13)),
        if (text != null && text.isNotEmpty) Text(text, style: t.text(size: 12, color: t.muted)),
      ],
    );
    // As wide as its longest option, as a browser's select: the words take the rest.
    var longest = 0.0;
    for (final (_, option) in options) {
      final painter = TextPainter(
        text: TextSpan(text: option, style: t.text(size: 12)),
        textDirection: Directionality.of(context),
        textScaler: MediaQuery.textScalerOf(context),
      )..layout();
      if (painter.width > longest) longest = painter.width;
      painter.dispose();
    }
    // 8 px padding each side, the gap, the chevron, the border and a pixel to spare.
    final natural = longest.ceilToDouble() + 16 + t.gap(8) + 16 + 3;
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 8),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: t.border)),
      ),
      child: LayoutBuilder(
        builder: (context, box) {
          final select = SizedBox(
            width: natural < box.maxWidth ? natural : box.maxWidth,
            child: ChatSelect<String>(
              key: ValueKey('host-tool-permission-${entry.name}'),
              label: l.t('hostSettingsPermission', {'name': name}),
              value: off ? 'off' : 'on',
              options: options,
              minHeight: _touch(context) ? 40 : 32,
              fontSize: 12,
              padding: const EdgeInsets.symmetric(horizontal: 8),
              radius: t.radius,
              onChanged: (v) => onOffChange(v == 'off'),
            ),
          );
          // The words keep at least 200 px beside the select; else it wraps under them.
          return box.maxWidth >= 200 + 12 + natural
              ? Row(
                  children: [
                    Expanded(child: words),
                    const SizedBox(width: 12),
                    select,
                  ],
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [words, const SizedBox(height: 8), select],
                );
        },
      ),
    );
  }
}

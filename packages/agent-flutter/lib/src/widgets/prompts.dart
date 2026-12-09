// What waits for the person: a tool call to allow (`ToolApprovalPrompt`), the consent mode
// (`ApprovalModeSwitch`), and the model's question (`QuestionPrompt`). What the model wrote - a
// question, its options, a tool's input - is drawn as plain text, never markup.

import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../controller/controller.dart';
import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'mcp_app.dart';
import 'parts.dart';

/// The consent cards: "The assistant wants to run …" with Allow once / Always allow / Deny.
class ToolApprovalPrompt extends StatelessWidget {
  const ToolApprovalPrompt({
    super.key,
    required this.approvals,
    required this.onApprove,
    required this.onDeny,
    this.allowRemember = true,
    this.showSkillPreview = true,
  });
  final List<ApprovalView> approvals;
  final void Function(String id, {required bool remember}) onApprove;
  final void Function(String id, String? reason) onDeny;

  /// Offer "Always allow" (a request an explicit `ask` rule made never offers it: the core asks
  /// it every time). False for an agent on a server: every call is decided on its own there.
  final bool allowRemember;

  /// On a request about an MCP server's skill: the preview of the instructions the model would
  /// read (plain text, collapsed). Default true.
  final bool showSkillPreview;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final a in approvals)
          if (a.skill != null)
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(8)),
              child: SkillConsentCard(
                approval: a,
                skill: a.skill!,
                allowRemember: allowRemember,
                showPreview: showSkillPreview,
                onApprove: onApprove,
                onDeny: onDeny,
              ),
            )
          else
            Padding(
              padding: EdgeInsets.only(bottom: t.gap(8)),
              child: Semantics(
                container: true,
                label: a.app != null
                    ? '${l.t('approvalLeadApp', {'server': a.app!['server']})} ${a.app!['tool']}'
                    : '${l.t('approvalLead')} ${a.name}',
                child: ChatCard(
                  accent: t.accent,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        a.app != null
                            ? l.t('approvalLeadApp', {'server': a.app!['server']})
                            : l.t('approvalLead'),
                        style: t.text(size: t.fontSize * 0.88, color: t.muted),
                      ),
                      Wrap(
                        spacing: t.gap(6),
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            a.app != null ? '${a.app!['tool']}' : a.name,
                            style: t.text(weight: FontWeight.w700, mono: true),
                          ),
                          if (a.readOnly && a.app == null)
                            Text(
                              l.t('readOnlyTool'),
                              style: t.text(size: t.fontSize * 0.82, color: t.ok),
                            ),
                          if (a.subagent?['name'] != null)
                            Text(
                              '${a.subagent!['name']}',
                              style: t.text(size: t.fontSize * 0.82, color: t.muted),
                            ),
                        ],
                      ),
                      SizedBox(height: t.gap(6)),
                      Container(
                        constraints: const BoxConstraints(maxHeight: 200),
                        decoration: BoxDecoration(
                          color: t.codeBg,
                          borderRadius: BorderRadius.circular(t.radiusControl),
                        ),
                        child: SingleChildScrollView(
                          padding: EdgeInsets.all(t.gap(8)),
                          child: Text(
                            a.summary ?? prettyValue(a.input),
                            style: t.text(size: t.fontSize * 0.86, mono: a.summary == null),
                          ),
                        ),
                      ),
                      if (a.app != null) ...[
                        SizedBox(height: t.gap(6)),
                        Text(
                          l.t(a.readOnly ? 'approvalFromAppRead' : 'approvalFromAppWrite', {
                            'server': a.app!['server'],
                          }),
                          style: t.text(size: t.fontSize * 0.82, color: t.muted),
                        ),
                      ],
                      SizedBox(height: t.gap(8)),
                      Wrap(
                        spacing: t.gap(8),
                        runSpacing: t.gap(6),
                        children: [
                          // An app chooses when its request appears: its "yes" takes a press only
                          // once it has been shown and still for a moment (`ArmedButton`).
                          if (a.app != null)
                            ArmedButton(
                              key: ValueKey('approve-${a.id}'),
                              label: l.t('approve'),
                              filled: true,
                              onActivate: () => onApprove(a.id, remember: false),
                            )
                          else
                            ChatButton(
                              label: l.t('approve'),
                              filled: true,
                              onPressed: () => onApprove(a.id, remember: false),
                            ),
                          if (allowRemember && a.rule == null)
                            a.app != null
                                ? ArmedButton(
                                    key: ValueKey('always-${a.id}'),
                                    label: l.t('alwaysAllow'),
                                    onActivate: () => onApprove(a.id, remember: true),
                                  )
                                : ChatButton(
                                    label: l.t('alwaysAllow'),
                                    onPressed: () => onApprove(a.id, remember: true),
                                  ),
                          ChatButton(
                            label: l.t('deny'),
                            danger: true,
                            onPressed: () => onDeny(a.id, l.t('declinedReason')),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
      ],
    );
  }
}

String _kb(int n) => n < 1024
    ? '$n B'
    : n < 1024 * 1024
    ? '${(n / 1024).toStringAsFixed(1)} KB'
    : '${(n / 1024 / 1024).toStringAsFixed(1)} MB';

/// The card for a request about an MCP server's skill (`approval.skill`; the React package's
/// `SkillConsentCard`): which server offers which skill, its description, size and files, and -
/// collapsed - the very text the model would read. Every string of the server's is plain text in
/// a box captioned as the server's.
class SkillConsentCard extends StatefulWidget {
  const SkillConsentCard({
    super.key,
    required this.approval,
    required this.skill,
    required this.onApprove,
    required this.onDeny,
    this.allowRemember = true,
    this.showPreview = true,
  });
  final ApprovalView approval;
  final SkillConsentView skill;
  final void Function(String id, {required bool remember}) onApprove;
  final void Function(String id, String? reason) onDeny;
  final bool allowRemember;
  final bool showPreview;

  @override
  State<SkillConsentCard> createState() => _SkillConsentCardState();
}

class _SkillConsentCardState extends State<SkillConsentCard> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final a = widget.approval;
    final s = widget.skill;
    final small = t.text(size: t.fontSize * 0.82, color: t.muted);
    Widget quote(String text, {bool mono = false}) => Container(
      constraints: const BoxConstraints(maxHeight: 240),
      decoration: BoxDecoration(
        color: t.codeBg,
        borderRadius: BorderRadius.circular(t.radiusControl),
      ),
      child: SingleChildScrollView(
        padding: EdgeInsets.all(t.gap(8)),
        child: Text(
          text,
          style: t.text(size: t.fontSize * 0.86, mono: mono),
        ),
      ),
    );
    final more = s.fileCount - s.files.length;
    return Semantics(
      container: true,
      label: l.t('skillLead', {'server': s.server, 'skill': s.skill}),
      child: ChatCard(
        key: ValueKey('skill-consent-${s.name}'),
        accent: t.accent,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              l.t('skillLead', {'server': s.server, 'skill': s.skill}),
              style: t.text(weight: FontWeight.w700),
            ),
            if (s.description.isNotEmpty) ...[SizedBox(height: t.gap(6)), quote(s.description)],
            SizedBox(height: t.gap(6)),
            Wrap(
              spacing: t.gap(8),
              children: [
                Text(s.name, style: t.text(size: t.fontSize * 0.86, mono: true)),
                Text(
                  s.fileCount > 0
                      ? l.t('skillSizeFiles', {'size': _kb(s.size), 'count': s.fileCount})
                      : l.t('skillSize', {'size': _kb(s.size)}),
                  style: small,
                ),
              ],
            ),
            if (s.byUri) Text(l.t('skillByUri'), style: small),
            if (s.nestedIn != null)
              Text(l.t('skillNested', {'enclosing': s.nestedIn}), style: small),
            if (s.dynamic) Text(l.t('skillDynamic'), style: small),
            if (s.dynamic && s.noFileListing) Text(l.t('skillNoFileListing'), style: small),
            if (widget.showPreview && s.body != null) ...[
              SizedBox(height: t.gap(4)),
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: Semantics(
                  expanded: _open,
                  child: ChatButton(
                    label: l.t(_open ? 'skillHidePreview' : 'skillPreview'),
                    onPressed: () => setState(() => _open = !_open),
                  ),
                ),
              ),
              if (_open) ...[
                quote(s.body!, mono: true),
                if (s.files.isNotEmpty)
                  Text(
                    more > 0
                        ? l.t('skillFilesMore', {'paths': s.files.join(', '), 'count': more})
                        : l.t('skillFiles', {'paths': s.files.join(', ')}),
                    style: small,
                  ),
              ],
            ],
            SizedBox(height: t.gap(6)),
            Text(
              l.t(s.consent == 'ask' ? 'skillNoteAsk' : 'skillNote', {'server': s.server}),
              style: small,
            ),
            SizedBox(height: t.gap(8)),
            Wrap(
              spacing: t.gap(8),
              runSpacing: t.gap(6),
              children: [
                ChatButton(
                  label: l.t('approve'),
                  filled: true,
                  onPressed: () => widget.onApprove(a.id, remember: false),
                ),
                if (widget.allowRemember)
                  ChatButton(
                    label: l.t('skillAlways'),
                    onPressed: () => widget.onApprove(a.id, remember: true),
                  ),
                ChatButton(
                  label: l.t('deny'),
                  danger: true,
                  onPressed: () => widget.onDeny(a.id, l.t('skillDeclined')),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// The consent mode: Auto / Ask / Ask always / Read only (`ApprovalModeSwitch`).
class ApprovalModeSwitch extends StatelessWidget {
  const ApprovalModeSwitch({super.key, required this.mode, required this.onChanged});
  final String mode;
  final ValueChanged<String> onChanged;

  static const modes = ['autopilot', 'ask-writes', 'ask-all', 'read-only'];
  static String keyOf(String mode) => switch (mode) {
    'ask-writes' => 'askWrites',
    'ask-all' => 'askAll',
    'read-only' => 'readOnly',
    _ => 'autopilot',
  };

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return PopupMenuButton<String>(
      tooltip: l.t('toolConsent'),
      initialValue: mode,
      onSelected: onChanged,
      color: t.composerBg,
      itemBuilder: (_) => [
        for (final m in modes)
          PopupMenuItem(
            value: m,
            height: minTarget,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  l.t('mode.${keyOf(m)}'),
                  style: t.text(weight: m == mode ? FontWeight.w700 : FontWeight.w500),
                ),
                Text(
                  l.t('mode.${keyOf(m)}Hint'),
                  style: t.text(size: t.fontSize * 0.82, color: t.muted),
                ),
              ],
            ),
          ),
      ],
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: minTarget, minWidth: minTarget),
        child: Padding(
          padding: EdgeInsets.symmetric(horizontal: t.gap(8)),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                mode == 'autopilot' ? Icons.bolt : Icons.verified_user_outlined,
                size: 18,
                color: t.icon,
              ),
              SizedBox(width: t.gap(4)),
              Text(
                l.t('mode.${keyOf(mode)}'),
                style: t.text(size: t.fontSize * 0.86, color: t.muted),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The model's question, one at a time ("1 of 2" when several wait) (`QuestionPrompt`): its
/// options (one answers; several are toggles and Send sends them), "Other…" for the person's own
/// words when allowed, Skip, and the time left. 1-6 pick an option while the card has the focus.
class QuestionPrompt extends StatefulWidget {
  const QuestionPrompt({
    super.key,
    required this.questions,
    required this.onAnswer,
    this.showExpiry = true,
  });
  final List<PendingQuestion> questions;
  final void Function(String id, QuestionAnswer answer) onAnswer;
  final bool showExpiry;

  @override
  State<QuestionPrompt> createState() => _QuestionPromptState();
}

class _QuestionPromptState extends State<QuestionPrompt> {
  final Set<String> _picked = {};
  bool _other = false;
  final _otherText = TextEditingController();
  String? _forId;
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && widget.questions.any((q) => q.expiresAt != null)) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    _otherText.dispose();
    super.dispose();
  }

  void _answer(PendingQuestion q, QuestionAnswer a) {
    widget.onAnswer(q.id, a);
    setState(() {
      _picked.clear();
      _other = false;
      _otherText.clear();
    });
  }

  @override
  Widget build(BuildContext context) {
    if (widget.questions.isEmpty) return const SizedBox.shrink();
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final q = widget.questions.first;
    if (_forId != q.id) {
      _forId = q.id;
      _picked.clear();
      _other = false;
      _otherText.clear();
    }
    final labels = [for (final o in q.options) o.label];
    final expires = q.expiresAt;
    final left = expires == null
        ? null
        : Duration(milliseconds: expires - DateTime.now().millisecondsSinceEpoch);
    void pick(int i) {
      if (i >= labels.length) return;
      if (q.multiple) {
        setState(
          () => _picked.contains(labels[i]) ? _picked.remove(labels[i]) : _picked.add(labels[i]),
        );
      } else {
        _answer(q, QuestionChoice([labels[i]]));
      }
    }

    return Focus(
      onKeyEvent: (_, event) {
        if (event is! KeyDownEvent || _other) return KeyEventResult.ignored;
        final digit = int.tryParse(event.character ?? '');
        if (digit != null && digit >= 1 && digit <= 6) {
          pick(digit - 1);
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Semantics(
        container: true,
        label: q.question,
        child: ChatCard(
          accent: t.accent,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      l.t('questionLead'),
                      style: t.text(size: t.fontSize * 0.88, color: t.muted),
                    ),
                  ),
                  if (widget.questions.length > 1)
                    Text(
                      l.t('questionOf', {'index': 1, 'total': widget.questions.length}),
                      style: t.text(size: t.fontSize * 0.82, color: t.muted),
                    ),
                ],
              ),
              SizedBox(height: t.gap(4)),
              Text(q.question, style: t.text(weight: FontWeight.w600)),
              if (q.multiple)
                Text(
                  l.t('questionSeveral'),
                  style: t.text(size: t.fontSize * 0.82, color: t.muted),
                ),
              SizedBox(height: t.gap(8)),
              Wrap(
                spacing: t.gap(8),
                runSpacing: t.gap(6),
                children: [
                  for (var i = 0; i < q.options.length; i++)
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 320),
                      child: ChatButton(
                        label: q.options[i].description == null
                            ? q.options[i].label
                            : '${q.options[i].label} — ${q.options[i].description}',
                        selected: q.multiple ? _picked.contains(q.options[i].label) : null,
                        onPressed: () => pick(i),
                      ),
                    ),
                ],
              ),
              if (_other) ...[
                SizedBox(height: t.gap(8)),
                TextField(
                  controller: _otherText,
                  autofocus: true,
                  style: t.text(),
                  decoration: InputDecoration(
                    labelText: l.t('questionOtherLabel'),
                    isDense: true,
                    border: const OutlineInputBorder(),
                  ),
                  onSubmitted: (v) {
                    if (v.trim().isNotEmpty) _answer(q, QuestionOther(v.trim()));
                  },
                ),
              ],
              SizedBox(height: t.gap(8)),
              Wrap(
                spacing: t.gap(8),
                runSpacing: t.gap(6),
                children: [
                  if (q.multiple || _other)
                    ChatButton(
                      label: l.t('send'),
                      filled: true,
                      onPressed: () {
                        if (_other) {
                          final text = _otherText.text.trim();
                          if (text.isNotEmpty) _answer(q, QuestionOther(text));
                        } else if (_picked.isNotEmpty) {
                          _answer(
                            q,
                            QuestionChoice([
                              for (final x in labels)
                                if (_picked.contains(x)) x,
                            ]),
                          );
                        }
                      },
                    ),
                  if (q.allowOther && !_other)
                    ChatButton(
                      label: l.t('questionOther'),
                      onPressed: () => setState(() => _other = true),
                    ),
                  ChatButton(
                    label: l.t('questionSkip'),
                    onPressed: () => _answer(q, const QuestionDeclined()),
                  ),
                ],
              ),
              if (widget.showExpiry && left != null)
                Padding(
                  padding: EdgeInsets.only(top: t.gap(6)),
                  child: Text(
                    l.t('questionExpiresIn', {'time': formatCountdown(left)}),
                    style: t.text(size: t.fontSize * 0.8, color: t.muted),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

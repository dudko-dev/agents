// What waits for the person: a tool call to allow (`ToolApprovalPrompt`), the consent mode
// (`ApprovalModeSwitch`), and the model's question (`QuestionPrompt`). What the model wrote - a
// question, its options, a tool's input - is drawn as plain text, never markup.

import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../controller/controller.dart';
import '../l10n/labels.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'host_settings.dart';
import 'mcp_app.dart';
import 'motion.dart';
import 'icons.dart';
import 'parts.dart';
import 'site_write.dart';
import 'steps.dart' show ChatTag;

/// The consent cards: "The assistant wants to run …" with Allow once / Always allow / Deny. A
/// change of the app itself (`approval.change`) has a card of its own ([ChangeConsentCard]), and
/// so has a site the assistant asks to read (`approval.site`, [SiteConsentCard]) and a change to
/// a site with access set up (`approval.siteWrite`, [SiteWriteCard]).
class ToolApprovalPrompt extends StatelessWidget {
  const ToolApprovalPrompt({
    super.key,
    required this.approvals,
    required this.onApprove,
    required this.onDeny,
    this.allowRemember = true,
    this.showSkillPreview = true,
    this.showSiteNote = true,
  });
  final List<ApprovalView> approvals;
  final void Function(String id, {required bool remember}) onApprove;
  final void Function(String id, String? reason) onDeny;

  /// Offer "Always allow" (a request an explicit `ask` rule made never offers it, nor a change of
  /// the app: the core asks those every time) - and, on a site's card, "Always" (that host, never
  /// the tool; on a change to a site, the changes on that host). False for an agent on a server:
  /// every call is decided on its own there.
  final bool allowRemember;

  /// On a site's card: the line that says "Always" adds the site to the list in settings
  /// (`siteAlwaysNote`). Default true. False unless your `egress.onAllowHost` keeps the host: the
  /// library stores nothing.
  final bool showSiteNote;

  /// On a request about an MCP server's skill: the preview of the instructions the model would
  /// read (plain text, collapsed). Default true.
  final bool showSkillPreview;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    Widget card(ApprovalView a) {
      if (a.siteWrite case final write?) {
        return SiteWriteCard(
          approval: a,
          write: write,
          allowRemember: allowRemember && a.rule == null && !write.once,
          onApprove: onApprove,
          onDeny: onDeny,
        );
      }
      if (a.site case final site?) {
        return SiteConsentCard(
          approval: a,
          site: site,
          allowRemember: allowRemember && a.rule == null,
          showNote: showSiteNote,
          onApprove: onApprove,
          onDeny: onDeny,
        );
      }
      if (a.skill != null) {
        return SkillConsentCard(
          approval: a,
          skill: a.skill!,
          allowRemember: allowRemember,
          showPreview: showSkillPreview,
          onApprove: onApprove,
          onDeny: onDeny,
        );
      }
      // A change of the app itself has a card of its own, and no "always allow".
      if (a.change case final change?) {
        return ChangeConsentCard(approval: a, change: change, onApprove: onApprove, onDeny: onDeny);
      }
      final app = a.app;
      final lead = app != null
          ? l.t('approvalLeadApp', {'server': app['server']})
          : l.t('approvalLead');
      final name = app != null ? '${app['tool']}' : a.name;
      final input = a.summary ?? previewValue(a.input, 300);
      // A finger's buttons.
      final height = ChatPointerScope.coarseOf(context) ? minTarget : null;
      return Semantics(
        container: true,
        label: '$lead $name',
        child: ChatPromptCard(
          dashed: a.subagent != null,
          children: [
            // `.awr-approval__head`: the shield, the lead and the tool's name in its box.
            Row(
              crossAxisAlignment: app != null
                  ? CrossAxisAlignment.start
                  : CrossAxisAlignment.center,
              children: [
                Padding(
                  padding: EdgeInsets.only(top: app != null ? 3 : 0),
                  child: AwrIcon(AwrIcons.shield, size: 14, color: t.accent),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      style: t.text(size: 13),
                      children: [
                        TextSpan(text: '$lead '),
                        WidgetSpan(
                          alignment: PlaceholderAlignment.middle,
                          child: ChatToolName(name, inline: true),
                        ),
                        if (a.readOnly && app == null) TextSpan(text: ' (${l.t('readOnlyTool')})'),
                        if (a.subagent?['name'] != null)
                          TextSpan(
                            text: '  ${a.subagent!['name']}',
                            style: TextStyle(color: t.muted, fontSize: 12),
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
            if (input.isNotEmpty)
              Container(
                constraints: BoxConstraints(maxHeight: a.summary != null ? 240 : double.infinity),
                decoration: BoxDecoration(color: t.subtle, borderRadius: BorderRadius.circular(6)),
                child: SingleChildScrollView(
                  primary: false,
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                  child: Text(input, style: t.text(size: 12, mono: true)),
                ),
              ),
            if (app != null)
              Text(
                l.t(a.readOnly ? 'approvalFromAppRead' : 'approvalFromAppWrite', {
                  'server': app['server'],
                }),
                style: t.text(size: 12, color: t.muted),
              ),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                // An app chooses when its request appears: its "yes" takes a press only
                // once it has been shown and still for a moment (`ArmedButton`).
                if (app != null)
                  ArmedButton(
                    key: ValueKey('approve-${a.id}'),
                    label: l.t('approve'),
                    filled: true,
                    onActivate: () => onApprove(a.id, remember: false),
                  )
                else
                  ChatButton(
                    key: ValueKey('approve-${a.id}'),
                    label: l.t('approve'),
                    filled: true,
                    minHeight: height,
                    onPressed: () => onApprove(a.id, remember: false),
                  ),
                if (allowRemember && a.rule == null)
                  app != null
                      ? ArmedButton(
                          key: ValueKey('always-${a.id}'),
                          label: l.t('alwaysAllow'),
                          onActivate: () => onApprove(a.id, remember: true),
                        )
                      : ChatButton(
                          key: ValueKey('always-${a.id}'),
                          label: l.t('alwaysAllow'),
                          minHeight: height,
                          onPressed: () => onApprove(a.id, remember: true),
                        ),
                ChatButton(
                  key: ValueKey('deny-${a.id}'),
                  label: l.t('deny'),
                  danger: true,
                  minHeight: height,
                  onPressed: () => onDeny(a.id, l.t('declinedReason')),
                ),
              ],
            ),
          ],
        ),
      );
    }

    // `.awr-approvals`: the cards 8 px apart.
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < approvals.length; i++) ...[
          if (i > 0) SizedBox(height: t.gap(8)),
          KeyedSubtree(key: ValueKey('approval-${approvals[i].id}'), child: card(approvals[i])),
        ],
      ],
    );
  }
}

/// A card that waits for the person (`.awr-approval`, `.awr-question`): the accent mixed into the
/// card's border (45%) and into the background (7%), the card's corner and shadow, its parts
/// [gap] apart.
class ChatPromptCard extends StatelessWidget {
  const ChatPromptCard({
    super.key,
    required this.children,
    this.padding,
    this.gap = 8,
    this.dashed = false,
    this.warning = false,
  });

  /// A warning (`.awr-approval--delete`): the danger colour in place of the accent.
  final bool warning;
  final List<Widget> children;
  final EdgeInsetsGeometry? padding;
  final double gap;

  /// A helper's request (`.awr-approval--helper`): the border dashed.
  final bool dashed;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final border = warning
        ? Color.lerp(t.cardBorder, t.danger, 0.65)!
        : Color.lerp(t.cardBorder, t.accent, 0.45)!;
    final radius = t.radiusCard;
    return CustomPaint(
      foregroundPainter: dashed ? ChatDashedBorder(color: border, radius: radius) : null,
      child: Container(
        padding: padding ?? EdgeInsets.symmetric(horizontal: t.gap(12), vertical: t.gap(10)),
        decoration: BoxDecoration(
          color: warning ? Color.lerp(t.bg, t.danger, 0.08) : Color.lerp(t.bg, t.accent, 0.07),
          borderRadius: BorderRadius.circular(radius),
          border: Border.all(color: dashed ? const Color(0x00000000) : border),
          boxShadow: t.shadow,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            for (var i = 0; i < children.length; i++) ...[
              if (i > 0) SizedBox(height: t.gap(gap)),
              children[i],
            ],
          ],
        ),
      ),
    );
  }
}

/// The card for a site the assistant asks to read (`approval.site`, the core's `egress.ask`; the
/// React package's `SiteConsentCard`): the host and the address are the core's, from the validated
/// URL - nothing on it is the call's `input` - as plain text, never a link. "Once" is a yes,
/// "Always" a yes with `remember` (this host, never the tool), "No" a no.
class SiteConsentCard extends StatelessWidget {
  const SiteConsentCard({
    super.key,
    required this.approval,
    required this.site,
    required this.onApprove,
    required this.onDeny,
    this.allowRemember = true,
    this.showNote = true,
  });
  final ApprovalView approval;
  final ({String host, String url}) site;
  final void Function(String id, {required bool remember}) onApprove;
  final void Function(String id, String? reason) onDeny;

  /// Offer "Always".
  final bool allowRemember;

  /// Say what "Always" does (`siteAlwaysNote`), where it is offered.
  final bool showNote;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final helper = approval.subagent != null ? l.t('subagentHelper') : null;
    final lead = l.t('siteLead');
    final note = l.t('siteAlwaysNote');
    // A finger's buttons, and a phone's: 44 px each way.
    final big = ChatPointerScope.coarseOf(context) || MediaQuery.sizeOf(context).width <= 480;
    Widget button(Widget child) => big
        ? ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 64, minHeight: minTarget),
            child: child,
          )
        : child;
    return Semantics(
      container: true,
      // Read out once, when it arrives: what is asked and the site's name.
      liveRegion: true,
      explicitChildNodes: true,
      label: [lead, ?helper, site.host].join(' '),
      child: ChatRiseIn(
        child: ChatPromptCard(
          key: ValueKey('site-${approval.id}'),
          dashed: approval.subagent != null,
          children: [
            // `.awr-approval__head`: the shield and the lead, and whose question it is.
            ExcludeSemantics(
              child: Row(
                children: [
                  AwrIcon(AwrIcons.shield, size: 14, color: t.accent),
                  const SizedBox(width: 6),
                  Flexible(child: Text(lead, style: t.text(size: 13))),
                  if (helper != null) ...[const SizedBox(width: 6), ChatTag(helper)],
                ],
              ),
            ),
            // `.awr-site__host`.
            ExcludeSemantics(
              child: Text(
                site.host,
                textDirection: TextDirection.ltr,
                textAlign: _start(context),
                style: t.text(size: 17, weight: FontWeight.w600).copyWith(height: 1.35),
              ),
            ),
            _SiteText(text: site.url, label: l.t('changeAddress')),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                button(
                  ChatButton(
                    key: ValueKey('approve-${approval.id}'),
                    label: l.t('siteOnce'),
                    filled: true,
                    onPressed: () => onApprove(approval.id, remember: false),
                  ),
                ),
                if (allowRemember)
                  button(
                    ChatButton(
                      key: ValueKey('always-${approval.id}'),
                      label: l.t('siteAlways'),
                      onPressed: () => onApprove(approval.id, remember: true),
                    ),
                  ),
                button(
                  ChatButton(
                    key: ValueKey('deny-${approval.id}'),
                    label: l.t('siteNo'),
                    danger: true,
                    onPressed: () => onDeny(approval.id, l.t('declinedReason')),
                  ),
                ),
              ],
            ),
            if (allowRemember && showNote && note.isNotEmpty)
              Text(note, style: t.text(size: 12, color: t.muted)),
          ],
        ),
      ),
    );
  }
}

/// Where a left-to-right text (a host, an address) starts in a card of either direction.
TextAlign _start(BuildContext context) =>
    Directionality.of(context) == TextDirection.rtl ? TextAlign.right : TextAlign.left;

/// A text of a site's card, whole: plain text, never a link. It wraps; one longer than [lines]
/// scrolls in its box, which takes the keyboard's focus (the arrows and Page Up / Down scroll it).
/// The address (`.awr-site__url`) is boxed only then; what is sent (`.awr-site__body`, [mono])
/// always.
class _SiteText extends StatefulWidget {
  const _SiteText({
    super.key,
    required this.text,
    required this.label,
    this.lines = 5.5,
    this.mono = false,
  });
  final String text;
  final String label;
  final double lines;
  final bool mono;

  @override
  State<_SiteText> createState() => _SiteTextState();
}

class _SiteTextState extends State<_SiteText> {
  static const _size = 12.0;
  static const _line = 1.5;
  // More characters than any box shows: not laid out twice to find that out.
  static const _long = 6000;
  final _scroll = ScrollController();
  var _focused = false;

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  KeyEventResult _key(KeyEvent event, double page) {
    if (event is KeyUpEvent || !_scroll.hasClients) return KeyEventResult.ignored;
    final by = switch (event.logicalKey) {
      LogicalKeyboardKey.arrowDown => 40.0,
      LogicalKeyboardKey.arrowUp => -40.0,
      LogicalKeyboardKey.pageDown => page,
      LogicalKeyboardKey.pageUp => -page,
      _ => null,
    };
    if (by == null) return KeyEventResult.ignored;
    _scroll.jumpTo((_scroll.offset + by).clamp(0.0, _scroll.position.maxScrollExtent));
    return KeyEventResult.handled;
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final style = t
        .text(size: _size, color: widget.mono ? null : t.muted, mono: widget.mono)
        .copyWith(height: _line);
    final scaler = MediaQuery.textScalerOf(context);
    final most = scaler.scale(_size) * _line * widget.lines;
    final text = Text(
      widget.text,
      textDirection: TextDirection.ltr,
      textAlign: _start(context),
      style: style,
    );
    final box = BoxDecoration(color: t.subtle, borderRadius: BorderRadius.circular(6));
    const inside = EdgeInsets.symmetric(horizontal: 8, vertical: 6);
    return LayoutBuilder(
      builder: (context, size) {
        var more = widget.text.length > _long;
        if (!more) {
          final measured = TextPainter(
            text: TextSpan(
              text: widget.text,
              style: DefaultTextStyle.of(context).style.merge(style),
            ),
            textDirection: TextDirection.ltr,
            textScaler: scaler,
          )..layout(maxWidth: math.max(0, size.maxWidth - (widget.mono ? 16 : 0)));
          more = measured.height > most;
          measured.dispose();
        }
        if (!more) {
          return widget.mono ? Container(padding: inside, decoration: box, child: text) : text;
        }
        return Semantics(
          container: true,
          label: widget.label,
          child: Focus(
            onFocusChange: (v) => setState(() => _focused = v),
            onKeyEvent: (_, event) => _key(event, most),
            child: Container(
              // The air above the first line, and then the lines: the cut one says there is more.
              constraints: BoxConstraints(maxHeight: most + 6),
              foregroundDecoration: chatFocusRing(t, _focused, 6),
              decoration: box,
              // The bar stays in sight: a cut line alone does not say that there is more.
              child: ScrollConfiguration(
                behavior: ScrollConfiguration.of(context).copyWith(scrollbars: false),
                child: Scrollbar(
                  controller: _scroll,
                  thumbVisibility: true,
                  child: SingleChildScrollView(
                    controller: _scroll,
                    primary: false,
                    padding: inside,
                    child: text,
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// The card for a change to a site with access set up (`approval.siteWrite`, the core's
/// `egress.siteHeaders`; the React package's `SiteWriteCard`): what is done, the host, the whole
/// address, what is sent and the NAMES of the headers added are the core's - nothing on it is the
/// call's `input`. "Allow once" is a yes, "Always on `<host>`" a yes with `remember` (the changes on
/// this host), "No" a no.
class SiteWriteCard extends StatelessWidget {
  const SiteWriteCard({
    super.key,
    required this.approval,
    required this.write,
    required this.onApprove,
    required this.onDeny,
    this.allowRemember = true,
  });
  final ApprovalView approval;
  final SiteWriteView write;
  final void Function(String id, {required bool remember}) onApprove;
  final void Function(String id, String? reason) onDeny;

  /// Offer "Always on `<host>`".
  final bool allowRemember;

  static const _leads = {
    'POST': 'siteWritePost',
    'PUT': 'siteWritePut',
    'PATCH': 'siteWritePatch',
    'DELETE': 'siteWriteDelete',
  };

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final helper = approval.subagent != null ? l.t('subagentHelper') : null;
    final lead = l.t(_leads[write.method] ?? 'siteWritePatch');
    // Deleting is a warning.
    final removes = write.method == 'DELETE';
    final sent = write.body;
    // A finger's buttons, and a phone's: 44 px each way.
    final big = ChatPointerScope.coarseOf(context) || MediaQuery.sizeOf(context).width <= 480;
    Widget button(Widget child) => big
        ? ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 64, minHeight: minTarget),
            child: child,
          )
        : child;
    return Semantics(
      container: true,
      // Read out once, when it arrives: what is asked and the site's name.
      liveRegion: true,
      explicitChildNodes: true,
      label: [lead, write.method, ?helper, write.host].join(' '),
      child: ChatRiseIn(
        child: ChatPromptCard(
          key: ValueKey('site-write-${approval.id}'),
          dashed: approval.subagent != null,
          warning: removes,
          children: [
            // `.awr-approval__head`: the sign, the lead and the method, and whose question it is.
            ExcludeSemantics(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: AwrIcon(
                      removes ? AwrIcons.alert : AwrIcons.shield,
                      size: 14,
                      color: removes ? t.danger : t.accent,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text.rich(
                      TextSpan(
                        text: '$lead ',
                        children: [
                          WidgetSpan(
                            alignment: PlaceholderAlignment.middle,
                            child: ChatToolName(write.method),
                          ),
                        ],
                      ),
                      style: t
                          .text(
                            size: 13,
                            color: removes ? Color.lerp(t.fg, t.danger, 0.8) : null,
                            weight: removes ? FontWeight.w600 : null,
                          )
                          .copyWith(height: 1.45),
                    ),
                  ),
                  if (helper != null) ...[const SizedBox(width: 6), ChatTag(helper)],
                ],
              ),
            ),
            // `.awr-site__host`.
            ExcludeSemantics(
              child: Text(
                write.host,
                textDirection: TextDirection.ltr,
                textAlign: _start(context),
                style: t.text(size: 17, weight: FontWeight.w600).copyWith(height: 1.35),
              ),
            ),
            _SiteText(text: write.url, label: l.t('changeAddress')),
            if (sent != null && sent.isNotEmpty)
              _SiteText(
                key: ValueKey('site-body-${approval.id}'),
                text: readableBody(sent, write.contentType),
                label: l.t('siteWriteBody'),
                lines: 8.5,
                mono: true,
              ),
            if (write.headers.isNotEmpty)
              Text(
                l.t('siteWriteKeys', {'names': write.headers.join(', ')}),
                style: t.text(size: 12, color: t.muted),
              ),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                button(
                  ChatButton(
                    key: ValueKey('approve-${approval.id}'),
                    label: l.t('approve'),
                    filled: true,
                    onPressed: () => onApprove(approval.id, remember: false),
                  ),
                ),
                if (allowRemember)
                  button(
                    ChatButton(
                      key: ValueKey('always-${approval.id}'),
                      label: l.t('siteWriteAlways', {'host': write.host}),
                      // A long host wraps inside the button.
                      maxLines: 20,
                      onPressed: () => onApprove(approval.id, remember: true),
                    ),
                  ),
                button(
                  ChatButton(
                    key: ValueKey('deny-${approval.id}'),
                    label: l.t('siteNo'),
                    danger: true,
                    onPressed: () => onDeny(approval.id, l.t('declinedReason')),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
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
    final small = t.text(size: 12, color: t.muted);
    Widget quote(String text, {bool mono = false}) => Container(
      constraints: const BoxConstraints(maxHeight: 240),
      decoration: BoxDecoration(color: t.subtle, borderRadius: BorderRadius.circular(6)),
      child: SingleChildScrollView(
        primary: false,
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
        child: Text(text, style: t.text(size: 12.5, mono: mono)),
      ),
    );
    final more = s.fileCount - s.files.length;
    return Semantics(
      container: true,
      label: l.t('skillLead', {'server': s.server, 'skill': s.skill}),
      child: ChatPromptCard(
        key: ValueKey('skill-consent-${s.name}'),
        dashed: a.subagent != null,
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: AwrIcon(AwrIcons.shield, size: 14, color: t.accent),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      l.t('skillLead', {'server': s.server, 'skill': s.skill}),
                      style: t.text(size: 13),
                    ),
                  ),
                ],
              ),
              if (s.description.isNotEmpty) ...[SizedBox(height: t.gap(6)), quote(s.description)],
              SizedBox(height: t.gap(6)),
              Wrap(
                spacing: t.gap(8),
                children: [
                  ChatToolName(s.name),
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
                spacing: 6,
                runSpacing: 6,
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
        ],
      ),
    );
  }
}

/// The consent mode (`.awr-mode`, the composer's chip): its icon and name in the mode's colour -
/// Auto the accent, Read only the "ok" green, the asking modes the warning - and a menu of the
/// four with what each does.
class ApprovalModeSwitch extends StatelessWidget {
  const ApprovalModeSwitch({
    super.key,
    required this.mode,
    required this.onChanged,
    this.compact = false,
    this.align = ChatMenuAlign.right,
  });
  final String mode;
  final ValueChanged<String> onChanged;

  /// A narrow bar: the icon alone.
  final bool compact;

  /// Which edge of the chip its menu is aligned to (the composer's chip sits at the bar's end).
  final ChatMenuAlign align;

  static const modes = ['autopilot', 'ask-writes', 'ask-all', 'read-only'];
  static String keyOf(String mode) => switch (mode) {
    'ask-writes' => 'askWrites',
    'ask-all' => 'askAll',
    'read-only' => 'readOnly',
    _ => 'autopilot',
  };

  /// `ModeIcon`: the bolt, the eye, the shield.
  static AwrIconData iconOf(String mode) => switch (mode) {
    'autopilot' => AwrIcons.bolt,
    'read-only' => AwrIcons.eye,
    _ => AwrIcons.shield,
  };

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final color = switch (mode) {
      'autopilot' => t.accent,
      'read-only' => t.ok,
      _ => t.warn,
    };
    final name = l.t('mode.${keyOf(mode)}');
    return ChatMenuAnchor(
      align: align,
      menuKey: const ValueKey('mode-menu'),
      semanticLabel: l.t('toolConsent'),
      builder: (context, open, toggle) => ToolbarChip(
        key: const ValueKey('mode-chip'),
        tooltip: l.t('mode.${keyOf(mode)}Hint'),
        semanticLabel: '${l.t('toolConsent')}: $name',
        compact: compact,
        color: color,
        open: open,
        onPressed: toggle,
        children: [AwrIcon(iconOf(mode), size: 14), if (!compact) ChipWords(name)],
      ),
      menu: (menuContext, close) => [
        ChatMenuHead(l.t('toolConsent')),
        for (final m in modes)
          ChatMenuItem(
            key: ValueKey('mode-$m'),
            leading: AwrIcon(iconOf(m), size: 14),
            label: l.t('mode.${keyOf(m)}'),
            description: l.t('mode.${keyOf(m)}Hint'),
            active: m == mode,
            checked: m == mode,
            onPressed: () {
              close();
              onChanged(m);
            },
          ),
      ],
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

    void sendOther() {
      final text = _otherText.text.trim();
      if (text.isNotEmpty) _answer(q, QuestionOther(text));
    }

    Widget option(int i) {
      final o = q.options[i];
      final on = _picked.contains(o.label);
      return ChatPressable(
        key: ValueKey('question-option-$i'),
        onPressed: () => pick(i),
        toggled: q.multiple ? on : null,
        builder: (context, state) => Container(
          constraints: const BoxConstraints(minHeight: 44),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          foregroundDecoration: chatFocusRing(t, state.focused, 8),
          decoration: BoxDecoration(
            color: on ? Color.lerp(t.bg, t.accent, 0.14) : t.bg,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: on || state.hovered ? t.accent : t.border),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // No keyboard to press them with on a touch screen: the number badges go.
              if (i < 9 && !ChatPointerScope.coarseOf(context)) ...[
                // 22 px and its 1 px line around (content-box).
                Container(
                  width: 24,
                  height: 24,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: t.border),
                  ),
                  child: ExcludeSemantics(
                    child: Text(
                      '${i + 1}',
                      style: t.text(size: 12, color: t.muted, mono: true).copyWith(height: 1),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
              ],
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 1),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(o.label, style: t.text(size: 14, weight: FontWeight.w600)),
                      if (o.description != null) ...[
                        const SizedBox(height: 2),
                        Text(o.description!, style: t.text(size: 12, color: t.muted)),
                      ],
                    ],
                  ),
                ),
              ),
              if (q.multiple) ...[
                const SizedBox(width: 10),
                Container(
                  width: 20,
                  height: 20,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: on ? t.accent : null,
                    borderRadius: BorderRadius.circular(5),
                    border: Border.all(color: on ? t.accent : t.border),
                  ),
                  child: on ? AwrIcon(AwrIcons.check, size: 14, color: t.accentFg) : null,
                ),
              ],
            ],
          ),
        ),
      );
    }

    const actionPadding = EdgeInsets.symmetric(horizontal: 14);
    return Focus(
      onKeyEvent: (_, event) {
        if (event is! KeyDownEvent || _other) return KeyEventResult.ignored;
        final digit = int.tryParse(event.character ?? '');
        if (digit != null && digit >= 1 && digit <= 9) {
          pick(digit - 1);
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Semantics(
        container: true,
        label: q.question,
        child: ChatPromptCard(
          padding: EdgeInsets.all(t.gap(12)),
          gap: 10,
          children: [
            // `.awr-question__head`: who asks, and which of how many.
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 1),
                  child: AwrIcon(AwrIcons.question, size: 16, color: t.accent),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    l.t('questionLead'),
                    style: t.text(size: 13, weight: FontWeight.w600).copyWith(height: 1.4),
                  ),
                ),
                if (widget.questions.length > 1)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: t.border),
                    ),
                    child: Text(
                      l.t('questionOf', {'index': 1, 'total': widget.questions.length}),
                      style: t.text(size: 12, color: t.muted, weight: FontWeight.w500),
                    ),
                  ),
              ],
            ),
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  q.question,
                  style: t.text(size: 15, weight: FontWeight.w600).copyWith(height: 1.45),
                ),
                if (q.multiple)
                  Padding(
                    padding: EdgeInsets.only(top: t.gap(6)),
                    child: Text(l.t('questionSeveral'), style: t.text(size: 12, color: t.muted)),
                  ),
              ],
            ),
            // `.awr-question__options`: as many columns of 200 px and more as fit, 8 px apart.
            LayoutBuilder(
              builder: (context, box) {
                final columns = math.max(1, ((box.maxWidth + 8) / 208).floor());
                final used = math.min(columns, math.max(1, q.options.length));
                final width = (box.maxWidth - 8 * (used - 1)) / used;
                // A grid's row is as tall as its tallest cell.
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (var from = 0; from < q.options.length; from += used) ...[
                      if (from > 0) const SizedBox(height: 8),
                      IntrinsicHeight(
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            for (
                              var i = from;
                              i < math.min(from + used, q.options.length);
                              i++
                            ) ...[
                              if (i > from) const SizedBox(width: 8),
                              SizedBox(width: width, child: option(i)),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ],
                );
              },
            ),
            if (_other)
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(l.t('questionOtherLabel'), style: t.text(size: 13, weight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      Expanded(
                        child: ChatTextField(
                          key: const ValueKey('question-other'),
                          controller: _otherText,
                          autofocus: true,
                          semanticLabel: l.t('questionOtherLabel'),
                          onChanged: (_) => setState(() {}),
                          onSubmitted: (_) => sendOther(),
                        ),
                      ),
                      const SizedBox(width: 8),
                      ChatButton(
                        key: const ValueKey('question-other-send'),
                        label: l.t('send'),
                        filled: true,
                        minHeight: 40,
                        padding: actionPadding,
                        onPressed: _otherText.text.trim().isEmpty ? null : sendOther,
                      ),
                    ],
                  ),
                ],
              ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (q.multiple && !_other)
                  ChatButton(
                    key: const ValueKey('question-send'),
                    label: l.t('send'),
                    filled: true,
                    minHeight: 40,
                    padding: actionPadding,
                    onPressed: _picked.isEmpty
                        ? null
                        : () => _answer(
                            q,
                            QuestionChoice([
                              for (final x in labels)
                                if (_picked.contains(x)) x,
                            ]),
                          ),
                  ),
                if (q.allowOther)
                  Semantics(
                    expanded: _other,
                    child: ChatButton(
                      key: const ValueKey('question-other-toggle'),
                      label: l.t('questionOther'),
                      minHeight: 40,
                      padding: actionPadding,
                      onPressed: () => setState(() => _other = !_other),
                    ),
                  ),
                ChatButton(
                  key: const ValueKey('question-skip'),
                  label: l.t('questionSkip'),
                  ghost: true,
                  minHeight: 40,
                  padding: actionPadding,
                  onPressed: () => _answer(q, const QuestionDeclined()),
                ),
              ],
            ),
            if (widget.showExpiry && left != null)
              Text(
                l.t('questionExpiresIn', {'time': formatCountdown(left)}),
                style: t
                    .text(size: 12, color: t.muted)
                    .copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
              ),
          ],
        ),
      ),
    );
  }
}

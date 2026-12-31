// MCP on the person's side: the card of a server's question (`ElicitationPrompt`, a port of the
// React package's) and the servers screen (`McpServersPanel`: add, remove, switch off, connect
// again, sign in, a rule per tool).
//
// The question card's guards (the web card's): everything the SERVER wrote - its message, a
// field's title and description, an option's title, a link - is drawn as plain text under a
// caption that says whose words they are, never as markup; a link is shown in full and opened
// only by the person's tap on "Open" (https, or http on this device; no credentials); what the
// person types lives in the card's own state and goes to `onAnswer` once - not into the agent's
// state, its events or the transcript - and a new question starts from an empty form.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/labels.dart';
import '../mcp/elicitation_form.dart';
import '../mcp/mcp_servers.dart';
import '../state/types.dart';
import '../theme/theme.dart';
import 'format.dart';
import 'icons.dart';
import 'motion.dart';
import 'parts.dart';
import 'select.dart';
import 'steps.dart';

/// Opens a link of URL mode (the host's: `url_launcher`, a browser tab). Called only from the
/// person's tap on "Open", and only for an address [elicitationLink] says may be opened.
typedef OpenElicitationLink = Future<void> Function(Uri url);

/// A server's question: a form to fill in or a link to open, one at a time, with a count; and
/// the questions nobody answered (a timeout, a stopped run, a cap), said so.
class ElicitationPrompt extends StatefulWidget {
  const ElicitationPrompt({
    super.key,
    required this.elicitations,
    required this.onAnswer,
    this.outcomes = const [],
    this.showOutcomes = true,
    this.showExpiry = true,
    this.onOpenLink,
  });

  /// The questions waiting (`McpServers.pendingElicitations`).
  final List<PendingElicitation> elicitations;

  /// The person's decision; the values go here and nowhere else.
  final void Function(String id, McpElicitationResult result) onAnswer;

  /// The run's questions as the reducer keeps them (`AgentSnapshot.elicitations`).
  final List<ElicitationView> outcomes;
  final bool showOutcomes;
  final bool showExpiry;
  final OpenElicitationLink? onOpenLink;

  @override
  State<ElicitationPrompt> createState() => _ElicitationPromptState();
}

class _ElicitationPromptState extends State<ElicitationPrompt> {
  final _dismissed = <String>{};
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _schedule();
  }

  @override
  void didUpdateWidget(ElicitationPrompt old) {
    super.didUpdateWidget(old);
    _schedule();
  }

  void _schedule() {
    final wants = widget.showExpiry && widget.elicitations.any((e) => e.expiresAt != null);
    if (wants && _tick == null) {
      _tick = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() {});
      });
    } else if (!wants) {
      _tick?.cancel();
      _tick = null;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final automatic = widget.showOutcomes
        ? [
            for (final o in widget.outcomes)
              if (o.automatic && o.status != 'pending' && !_dismissed.contains(o.id)) o,
          ]
        : const <ElicitationView>[];
    final current = widget.elicitations.isEmpty ? null : widget.elicitations.first;
    if (current == null && automatic.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final o in automatic)
          Padding(
            padding: EdgeInsets.only(bottom: t.gap(8)),
            child: Semantics(
              liveRegion: true,
              child: ChatCard(
                accent: t.warn,
                padding: EdgeInsets.only(left: t.gap(12)),
                child: Row(
                  children: [
                    Icon(Icons.error_outline, size: 16, color: t.warn),
                    SizedBox(width: t.gap(6)),
                    Expanded(
                      child: Text(
                        l.t('elicitAutomatic', {
                          'server': o.server,
                          'reason': l.t('elicitReason.${elicitationReasonKey(o.reason)}'),
                        }),
                        style: t.text(size: t.fontSize * 0.9),
                      ),
                    ),
                    ChatIconButton(
                      icon: Icons.close,
                      tooltip: l.t('dismiss'),
                      onPressed: () => setState(() => _dismissed.add(o.id)),
                    ),
                  ],
                ),
              ),
            ),
          ),
        if (current != null)
          _QuestionCard(
            // Keyed by the question: the next one starts from an empty form.
            key: ValueKey('elicit-${current.id}'),
            pending: current,
            total: widget.elicitations.length,
            showExpiry: widget.showExpiry,
            onAnswer: (r) => widget.onAnswer(current.id, r),
            onOpenLink: widget.onOpenLink,
          ),
      ],
    );
  }
}

class _QuestionCard extends StatefulWidget {
  const _QuestionCard({
    super.key,
    required this.pending,
    required this.total,
    required this.showExpiry,
    required this.onAnswer,
    this.onOpenLink,
  });
  final PendingElicitation pending;
  final int total;
  final bool showExpiry;
  final void Function(McpElicitationResult result) onAnswer;
  final OpenElicitationLink? onOpenLink;

  @override
  State<_QuestionCard> createState() => _QuestionCardState();
}

class _QuestionCardState extends State<_QuestionCard> {
  late Map<String, Object> _draft;
  final _text = <String, TextEditingController>{};
  Map<String, ElicitationIssue>? _issues;
  bool _opened = false;
  bool _answered = false;

  McpElicitationRequest get _r => widget.pending.request;

  @override
  void initState() {
    super.initState();
    _draft = elicitationInitialDraft(_r.requestedSchema);
    for (final f in elicitationFields(_r.requestedSchema)) {
      final v = _draft[f.name];
      if (v is String) _text[f.name] = TextEditingController(text: v);
    }
  }

  @override
  void dispose() {
    // What was typed goes with the card.
    for (final c in _text.values) {
      c.clear();
      c.dispose();
    }
    _draft = const {};
    super.dispose();
  }

  void _answer(McpElicitationResult result) {
    if (_answered) return;
    _answered = true;
    widget.onAnswer(result);
  }

  void _change(String name, Object value) {
    setState(() {
      _draft = {..._draft, name: value};
      if (_issues != null) {
        final o = elicitationFormAnswer(_r.requestedSchema, _draft);
        _issues = o.ok ? const {} : o.issues;
      }
    });
  }

  void _submit() {
    final o = elicitationFormAnswer(_r.requestedSchema, _draft);
    if (o.ok) {
      _answer(McpElicitationResult.accept(o.content));
    } else {
      setState(() => _issues = o.issues);
    }
  }

  Widget _serverText(AgentChatTheme t, AgentLabels l, List<Widget> children) => Container(
    padding: EdgeInsets.all(t.gap(10)),
    decoration: BoxDecoration(
      border: Border(left: BorderSide(color: t.border, width: 3)),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          l.t('elicitFrom', {'server': _r.server}),
          style: t.text(size: t.fontSize * 0.82, color: t.muted),
        ),
        if (_r.message.isNotEmpty) ...[
          SizedBox(height: t.gap(4)),
          // The server's words: plain text.
          Text(_r.message, style: t.text()),
        ],
        ...children,
      ],
    ),
  );

  Widget _field(AgentChatTheme t, AgentLabels l, ElicitationField f) {
    final issue = _issues?[f.name];
    final error = issue == null
        ? null
        : l.t('elicitErr.${issue.kind}', {
            'field': f.label,
            'limit': issue.limit == null ? '' : issue.limit!,
          });
    final label = f.required ? '${f.label} * (${l.t('elicitRequired')})' : f.label;
    final hint = f.description == null
        ? null
        : Text(
            f.description!,
            style: t.text(size: t.fontSize * 0.82, color: t.muted),
          );
    final errorText = error == null
        ? null
        : Semantics(
            liveRegion: true,
            child: Text(
              error,
              style: t.text(size: t.fontSize * 0.82, color: t.danger),
            ),
          );
    Widget body;
    switch (f.control) {
      case ElicitationControl.checkbox:
        body = CheckboxListTile(
          value: _draft[f.name] == true,
          onChanged: (v) => _change(f.name, v == true),
          title: Text(label, style: t.text()),
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          dense: true,
          minTileHeight: minTarget,
        );
      case ElicitationControl.multiselect:
        final picked = (_draft[f.name] as List?)?.cast<String>() ?? const <String>[];
        body = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child: Text(label, style: t.text(weight: FontWeight.w600)),
            ),
            for (final o in f.options ?? const <ElicitationOption>[])
              CheckboxListTile(
                value: picked.contains(o.value),
                onChanged: (v) => _change(f.name, [
                  for (final x in picked)
                    if (x != o.value) x,
                  if (v == true) o.value,
                ]),
                title: Text(o.label, style: t.text()),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                dense: true,
                minTileHeight: minTarget,
              ),
          ],
        );
      case ElicitationControl.select:
        final value = '${_draft[f.name] ?? ''}';
        body = DropdownButtonFormField<String>(
          initialValue: value.isEmpty ? null : value,
          isExpanded: true,
          decoration: InputDecoration(
            labelText: label,
            border: const OutlineInputBorder(),
            isDense: true,
          ),
          hint: Text(l.t('elicitChoose'), style: t.text(color: t.muted)),
          items: [
            for (final o in f.options ?? const <ElicitationOption>[])
              DropdownMenuItem(
                value: o.value,
                child: Text(o.label, overflow: TextOverflow.ellipsis, style: t.text()),
              ),
          ],
          onChanged: (v) => _change(f.name, v ?? ''),
        );
      default:
        final controller = _text.putIfAbsent(f.name, TextEditingController.new);
        body = TextField(
          controller: controller,
          style: t.text(),
          autocorrect: false,
          enableSuggestions: false,
          keyboardType: switch (f.control) {
            ElicitationControl.email => TextInputType.emailAddress,
            ElicitationControl.url => TextInputType.url,
            ElicitationControl.number => TextInputType.numberWithOptions(
              signed: true,
              decimal: f.schema['type'] != 'integer',
            ),
            ElicitationControl.date || ElicitationControl.datetime => TextInputType.datetime,
            _ => TextInputType.text,
          },
          decoration: InputDecoration(
            labelText: label,
            hintText: switch (f.control) {
              ElicitationControl.date => 'YYYY-MM-DD',
              ElicitationControl.datetime => 'YYYY-MM-DDTHH:MM',
              _ => null,
            },
            isDense: true,
            border: const OutlineInputBorder(),
          ),
          onChanged: (v) => _change(f.name, v),
          onSubmitted: (_) => _submit(),
        );
    }
    return Padding(
      key: ValueKey('elicit-field-${f.name}'),
      padding: EdgeInsets.only(top: t.gap(10)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [body, ?hint, ?errorText],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final r = _r;
    final expires = widget.pending.expiresAt;
    final left = expires == null
        ? null
        : Duration(milliseconds: expires - DateTime.now().millisecondsSinceEpoch);
    final head = Semantics(
      liveRegion: true,
      child: Wrap(
        spacing: t.gap(6),
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Icon(Icons.help_outline, size: 16, color: t.accent),
          Text(l.t('elicitLead', {'server': r.server}), style: t.text(weight: FontWeight.w600)),
          Text(l.t('elicitDuring'), style: t.text(color: t.muted)),
          Text(r.tool, style: t.text(mono: true, size: t.fontSize * 0.9)),
          if (widget.total > 1)
            Text(
              l.t('elicitCount', {'index': 1, 'total': widget.total}),
              style: t.text(size: t.fontSize * 0.82, color: t.muted),
            ),
        ],
      ),
    );
    final expiry = widget.showExpiry
        ? Padding(
            padding: EdgeInsets.only(top: t.gap(4)),
            child: Text(
              left == null
                  ? l.t('elicitExpires')
                  : l.t('elicitExpiresIn', {'time': formatCountdown(left)}),
              style: t.text(size: t.fontSize * 0.8, color: t.muted),
            ),
          )
        : null;
    final decline = ChatButton(
      label: l.t('elicitDecline'),
      minHeight: 40,
      padding: _elicitAction,
      onPressed: () => _answer(const McpElicitationResult.decline()),
    );
    final cancel = ChatButton(
      label: l.t('cancel'),
      minHeight: 40,
      padding: _elicitAction,
      onPressed: () => _answer(const McpElicitationResult.cancel()),
    );
    List<Widget> body;
    if (r.mode == 'url') {
      final link = elicitationLink(r.url);
      body = [
        _serverText(t, l, [
          SizedBox(height: t.gap(8)),
          Text(l.t('elicitUrlLead', {'server': r.server}), style: t.text(color: t.muted)),
          Text(link.host.isEmpty ? '—' : link.host, style: t.text(weight: FontWeight.w700)),
          Text(
            l.t('elicitUrlFull'),
            style: t.text(size: t.fontSize * 0.82, color: t.muted),
          ),
          SelectableText(link.href, style: t.text(mono: true, size: t.fontSize * 0.86)),
        ]),
        if (!link.openable) Text(l.t('elicitUrlRefused'), style: t.text(color: t.danger)),
        if (_opened) Semantics(liveRegion: true, child: Text(l.t('elicitOpened'), style: t.text())),
        SizedBox(height: t.gap(8)),
        Wrap(
          spacing: t.gap(8),
          runSpacing: t.gap(6),
          children: [
            if (link.openable && widget.onOpenLink != null)
              ChatButton(
                label: l.t('elicitOpen'),
                minHeight: 40,
                padding: _elicitAction,
                icon: Icons.open_in_new,
                filled: !_opened,
                onPressed: () async {
                  await widget.onOpenLink!(Uri.parse(link.href));
                  if (mounted) setState(() => _opened = true);
                },
              ),
            if (link.openable && _opened)
              ChatButton(
                label: l.t('elicitUrlDone'),
                minHeight: 40,
                padding: _elicitAction,
                filled: true,
                onPressed: () => _answer(const McpElicitationResult.accept()),
              ),
            decline,
            cancel,
          ],
        ),
      ];
    } else {
      final fields = elicitationFields(r.requestedSchema);
      final wrong = _issues?.length ?? 0;
      body = [
        _serverText(t, l, [for (final f in fields) _field(t, l, f)]),
        if (wrong > 0)
          Padding(
            padding: EdgeInsets.only(top: t.gap(6)),
            child: Text(l.n('elicitFix', wrong), style: t.text(color: t.danger)),
          ),
        SizedBox(height: t.gap(8)),
        Wrap(
          spacing: t.gap(8),
          runSpacing: t.gap(6),
          children: [
            ChatButton(
              label: l.t('elicitSubmit'),
              filled: true,
              minHeight: 40,
              padding: _elicitAction,
              onPressed: _submit,
            ),
            decline,
            cancel,
          ],
        ),
      ];
    }
    return Semantics(
      container: true,
      label: l.t('elicitTitle'),
      child: ChatCard(
        accent: t.accent,
        child: Shortcuts(
          shortcuts: const {SingleActivator(LogicalKeyboardKey.escape): DismissIntent()},
          child: Actions(
            actions: {
              DismissIntent: CallbackAction<DismissIntent>(
                onInvoke: (_) => _answer(const McpElicitationResult.cancel()),
              ),
            },
            // The check boxes paint their ink here, over the card's colour.
            child: Material(
              type: MaterialType.transparency,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  head,
                  ?expiry,
                  SizedBox(height: t.gap(8)),
                  ...body,
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ── the servers screen ───────────────────────────────────────────────────
//
// Drawn as the app draws its MCP servers (`apps/app`'s `ui/settings/McpSection.tsx` under
// `app.css`): a card per server (`.card.prow`: the name in the code font, the state as a pill -
// the accent's when connected -, its switch; the address, muted; its tools behind "N tools",
// each with its rule; small actions), "Add a server" that opens the form (`.card.keyform`: each
// field's label above it), its Save and Cancel. Every colour and radius is the chat theme's.

/// `.badge`: a pill, 2 x 8, 12 px, the strong border (the accent's for `--accent`).
class _Pill extends StatelessWidget {
  const _Pill(this.text, {this.color});
  final String text;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final c = color ?? t.muted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color ?? t.border),
      ),
      child: Text(text, style: t.text(size: 12, color: c)),
    );
  }
}

/// A switch (`.switch`): a 40 x 24 track in a 52 x 44 target; on, the accent's fill.
class _McpSwitch extends StatelessWidget {
  const _McpSwitch({super.key, required this.value, required this.onChanged, required this.label});
  final bool value;
  final ValueChanged<bool>? onChanged;
  final String label;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final enabled = onChanged != null;
    return ChatPressable(
      onPressed: enabled ? () => onChanged!(!value) : null,
      toggled: value,
      semanticLabel: label,
      builder: (context, state) => SizedBox(
        width: 52,
        height: minTarget,
        child: Center(
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 120),
            width: 40,
            height: 24,
            padding: const EdgeInsets.all(3),
            alignment: value ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
            foregroundDecoration: chatFocusRing(t, state.focused, 12),
            decoration: BoxDecoration(
              color: value ? t.accentFill : t.subtle,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: value ? t.accentFill : t.border),
            ),
            child: Container(
              width: 18,
              height: 18,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: value ? t.accentFg : t.muted,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// `.field`: the label (weight 550) above its control, 6 px apart.
class _McpField extends StatelessWidget {
  const _McpField({required this.label, required this.child});
  final String label;
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(label, style: t.text(weight: FontWeight.w600)),
        const SizedBox(height: 6),
        child,
      ],
    );
  }
}

/// `.across__row`: a name and its switch on one line of at least 44 px.
class _McpSwitchRow extends StatelessWidget {
  const _McpSwitchRow({super.key, required this.label, required this.value, this.onChanged});
  final String label;
  final bool value;
  final ValueChanged<bool>? onChanged;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: minTarget),
      child: Row(
        children: [
          // A `<label>`: a tap on the words flips the switch too (its semantics are the switch's).
          Expanded(
            child: ExcludeSemantics(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: onChanged == null ? null : () => onChanged!(!value),
                child: Text(label, style: t.text()),
              ),
            ),
          ),
          SizedBox(width: t.gap(12)),
          _McpSwitch(value: value, onChanged: onChanged, label: label),
        ],
      ),
    );
  }
}

/// An address and a name an "add a server" form opens with - what an assistant offered
/// (`connect_mcp_server`). Nothing else is ever filled in: a key is typed by the person.
typedef McpPrefill = ({String url, String name});

/// The person's MCP servers: each with its state, tools and a rule per tool; add one (a name,
/// an https address, the protocol, no authorization / a header kept in the vault / OAuth).
class McpServersPanel extends StatefulWidget {
  const McpServersPanel({
    super.key,
    required this.servers,
    this.showAdd = true,
    this.showTitle = true,
    this.offerApps = false,
    this.lead = const [],
    this.builtIn,
    this.prefill,
    this.onPrefillUsed,
    this.scrolls = true,
    this.confirmRemove,
  });
  final McpServers servers;
  final bool showAdd;

  /// Whether the panel scrolls by itself. False inside a host's own scroll view: a screen that
  /// scrolls as a whole, so a low one (a phone on its side, the keyboard up) keeps the form and
  /// the field typed in within reach.
  final bool scrolls;

  /// Offer the switch of a server's MCP Apps (only where the app hosts them: a sandbox page, an
  /// `McpAppHost` in its `AgentChat`). Default false.
  final bool offerApps;

  /// The screen's heading (off under an app bar that says it).
  final bool showTitle;

  /// The host's own words above the list (the app's lead: what a server gets, whose
  /// responsibility it is, its questions in the chat). Empty by default.
  final List<Widget> lead;

  /// What is built into the app, first in the list, before the person's servers: the "App
  /// settings" card ([HostSettingsCard]). Not a server: it is in no count and in no backup.
  final Widget? builtIn;

  /// Open the form with this address, before the servers (it is what the person came for), and
  /// bring the person to it: scrolled into view - below a tall [builtIn] too -, the key field
  /// focused, ready for a key. Taken once: [onPrefillUsed] says so, and the host forgets it.
  final McpPrefill? prefill;
  final VoidCallback? onPrefillUsed;

  /// Asks before a server is removed, with its headers and sign-in; true removes it. The panel
  /// asks by itself: a host gives this to ask in its own way (to stop what is answering first).
  final Future<bool> Function(BuildContext context, McpServerSpec server)? confirmRemove;

  @override
  State<McpServersPanel> createState() => _McpServersPanelState();
}

class _McpServersPanelState extends State<McpServersPanel> {
  /// "Add a server" pressed: the form is open, with its Cancel (closed at first, as the app's).
  bool _adding = false;

  /// The address the form was opened with, while it is open.
  McpPrefill? _prefill;

  @override
  void initState() {
    super.initState();
    _takePrefill();
  }

  @override
  void didUpdateWidget(McpServersPanel old) {
    super.didUpdateWidget(old);
    if (widget.prefill != old.prefill) _takePrefill();
  }

  void _takePrefill() {
    final offered = widget.prefill;
    if (offered == null || !widget.showAdd) return;
    _prefill = offered;
    _adding = true;
    // After the frame: the host may set its own state.
    WidgetsBinding.instance.addPostFrameCallback((_) => widget.onPrefillUsed?.call());
  }

  Widget _form() => McpServerForm(
    // Keyed: it stays the same form while a server appears above it; another address is
    // another form.
    key: ValueKey(_prefill == null ? 'mcp-form' : 'mcp-form-${_prefill!.url}'),
    servers: widget.servers,
    offerApps: widget.offerApps,
    initial: _prefill,
    onDone: () => setState(() {
      _adding = false;
      _prefill = null;
    }),
  );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.servers,
    builder: (context, _) {
      final t = AgentChatTheme.of(context);
      final l = AgentLabels.of(context);
      final list = widget.servers.servers;
      final formOpen = widget.showAdd && _adding;
      // Every part is built, not only those in view: a form opened with an address brings the
      // person to itself wherever it is, and typed text is not lost to a scroll.
      final body = Padding(
        padding: EdgeInsets.all(t.gap(12)),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (widget.showTitle) ...[
              Semantics(
                header: true,
                child: Text(
                  l.t('mcpTitle'),
                  style: t.text(size: t.fontSize * 1.2, weight: FontWeight.w700),
                ),
              ),
              SizedBox(height: t.gap(8)),
            ],
            for (final w in widget.lead) ...[w, SizedBox(height: t.gap(10))],
            // Keyed: it stays the same card while servers come and go under it.
            if (widget.builtIn case final builtIn?)
              Padding(
                key: const ValueKey('mcp-built-in'),
                padding: const EdgeInsets.only(bottom: 10),
                child: builtIn,
              ),
            if (formOpen && _prefill != null)
              Padding(
                key: const ValueKey('mcp-offered'),
                padding: const EdgeInsets.only(bottom: 10),
                child: _form(),
              ),
            if (list.isEmpty) ...[
              Text(l.t('mcpEmpty'), style: t.text(color: t.muted)),
              SizedBox(height: t.gap(10)),
            ],
            // `.prows`: the cards 10 px apart.
            for (final s in list)
              Padding(
                // Keyed: a server added or removed moves the others, and each keeps what is open.
                key: ValueKey('mcp-card-${s.spec.name}'),
                padding: const EdgeInsets.only(bottom: 10),
                child: _ServerCard(
                  servers: widget.servers,
                  view: s,
                  offerApps: widget.offerApps,
                  confirmRemove: widget.confirmRemove,
                ),
              ),
            if (formOpen && _prefill == null)
              _form()
            else if (widget.showAdd && !formOpen)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: ChatButton(
                  key: const ValueKey('mcp-add-open'),
                  label: l.t('mcpAdd'),
                  icon: AwrIcons.plus,
                  minHeight: minTarget,
                  fontSize: 14,
                  onPressed: () => setState(() => _adding = true),
                ),
              ),
          ],
        ),
      );
      return widget.scrolls ? SingleChildScrollView(child: body) : body;
    },
  );
}

class _ServerCard extends StatelessWidget {
  const _ServerCard({
    required this.servers,
    required this.view,
    required this.offerApps,
    this.confirmRemove,
  });
  final Future<bool> Function(BuildContext context, McpServerSpec server)? confirmRemove;

  Future<void> _remove(BuildContext context) async {
    final spec = view.spec;
    final l = AgentLabels.of(context);
    final sure = confirmRemove != null
        ? await confirmRemove!(context, spec)
        : await chatConfirm(
            context,
            key: const ValueKey('mcp-remove'),
            words: l.t('mcpRemoveConfirm', {'name': spec.name}),
            confirm: l.t('mcpRemove'),
            confirmKey: const ValueKey('mcp-remove-yes'),
          );
    if (sure) await servers.remove(spec.name).catchError((Object _) {});
  }

  final McpServers servers;
  final McpServerView view;
  final bool offerApps;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final s = view.spec;
    final connected = view.status == McpServerStatus.connected;
    final changed = servers.changed.contains(s.name);
    final small = t.fontSize * 0.86;
    return ChatCard(
      key: ValueKey('mcp-server-${s.name}'),
      padding: EdgeInsets.all(t.gap(16)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // `.prow__head`: the name takes what is left; the state and the switch at its end.
          Row(
            children: [
              Expanded(
                child: Text(s.name, style: t.text(weight: FontWeight.w700, mono: true)),
              ),
              SizedBox(width: t.gap(8)),
              _Pill(
                l.t('mcpStatus.${view.status.name}'),
                color: switch (view.status) {
                  McpServerStatus.connected => t.accent,
                  McpServerStatus.error => t.danger,
                  _ => null,
                },
              ),
              _McpSwitch(
                key: ValueKey('mcp-enabled-${s.name}'),
                value: s.enabled,
                label: l.t('mcpEnabled'),
                // A refusal of the vault is the server's error, drawn below.
                onChanged: (v) =>
                    unawaited(servers.setEnabled(s.name, v).catchError((Object _) {})),
              ),
            ],
          ),
          Text(
            s.url,
            style: t.text(size: small, color: t.muted, mono: true),
          ),
          SizedBox(height: t.gap(4)),
          Text(
            [
              l.t('mcpAuth.${s.auth.name}'),
              if (view.protocol != null) view.protocol!.version,
              if (s.transport == 'sse') l.t('mcpTransport.sse'),
              if (view.skillCount > 0) l.t('mcpSkillsCount', {'count': view.skillCount}),
            ].join(' · '),
            style: t.text(size: small, color: t.muted),
          ),
          if (view.hasHeaders)
            Text(
              l.t('mcpHeadersKept'),
              style: t.text(size: small, color: t.muted),
            ),
          if (view.error != null)
            Padding(
              padding: EdgeInsets.only(top: t.gap(4)),
              // The core's words (with the server's inside): plain text.
              child: Text(
                view.error!,
                style: t.text(color: t.danger),
                maxLines: 4,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          if (changed)
            Text(
              l.t('mcpToolsChanged'),
              style: t.text(size: small, color: t.warn),
            ),
          // What a server may add besides its tools: off until the person turns it on.
          if (s.transport != 'sse' && s.protocol != 'legacy')
            _McpSwitchRow(
              key: ValueKey('mcp-skills-${s.name}'),
              label: l.t('mcpSkills'),
              value: s.skills,
              onChanged: (v) => unawaited(servers.setSkills(s.name, v)),
            ),
          if (offerApps)
            _McpSwitchRow(
              key: ValueKey('mcp-apps-${s.name}'),
              label: l.t('mcpApps'),
              value: s.apps,
              onChanged: (v) => unawaited(servers.setApps(s.name, v)),
            ),
          if (connected && view.tools.isNotEmpty) ...[
            SizedBox(height: t.gap(6)),
            ChatDisclosure(
              key: ValueKey('mcp-tools-${s.name}'),
              summary: Text(
                l.n('mcpTools', view.tools.length),
                style: t.text(weight: FontWeight.w600),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final tool in view.tools)
                    _ToolRow(
                      // Keyed: a warning open on a row stays with its tool.
                      key: ValueKey('mcp-row-${tool.key}'),
                      servers: servers,
                      spec: s,
                      tool: tool,
                    ),
                ],
              ),
            ),
          ],
          SizedBox(height: t.gap(8)),
          // `.prow__actions`: small buttons, 8 px apart, wrapping.
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (view.status == McpServerStatus.needsAuthorization && servers.canSignIn(s.name))
                ChatButton(
                  label: l.t('mcpSignIn'),
                  filled: true,
                  minHeight: 36,
                  fontSize: 14,
                  onPressed: () => unawaited(servers.signIn(s.name).catchError((Object _) {})),
                ),
              if (changed || (s.enabled && connected))
                ChatButton(
                  label: l.t('mcpRefresh'),
                  minHeight: 36,
                  fontSize: 14,
                  onPressed: () => unawaited(servers.refresh(s.name)),
                ),
              if (s.enabled && !connected)
                ChatButton(
                  label: l.t('mcpReconnect'),
                  minHeight: 36,
                  fontSize: 14,
                  onPressed: () => unawaited(servers.reconnect(s.name)),
                ),
              if (s.auth == McpAuthKind.oauth && connected)
                ChatButton(
                  label: l.t('mcpSignOut'),
                  minHeight: 36,
                  fontSize: 14,
                  onPressed: () => unawaited(servers.signOut(s.name)),
                ),
              ChatButton(
                label: l.t('mcpRemove'),
                danger: true,
                minHeight: 36,
                fontSize: 14,
                onPressed: () => unawaited(_remove(context)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A tool that may destroy data: MCP's `destructiveHint`, which means something only for a tool
/// that is not read-only.
bool _destroys(McpListedTool tool) => tool.destructive && !tool.readOnly;

/// One listed tool and the person's permission for it. "Always allow" on a tool that may destroy
/// data is said first and kept only on the second press.
class _ToolRow extends StatefulWidget {
  const _ToolRow({super.key, required this.servers, required this.spec, required this.tool});
  final McpServers servers;
  final McpServerSpec spec;
  final McpListedTool tool;

  @override
  State<_ToolRow> createState() => _ToolRowState();
}

class _ToolRowState extends State<_ToolRow> {
  /// "Always allow" chosen on a tool that may destroy data, not kept yet.
  bool _confirming = false;

  @override
  void didUpdateWidget(_ToolRow old) {
    super.didUpdateWidget(old);
    if (old.spec.toolPermissions[old.tool.key] != widget.spec.toolPermissions[widget.tool.key]) {
      _confirming = false;
    }
  }

  void _save(ToolPermission? permission) {
    setState(() => _confirming = false);
    unawaited(widget.servers.setToolPermission(widget.spec.name, widget.tool.key, permission));
  }

  void _choose(String value) {
    final rule = widget.spec.toolPermissions[widget.tool.key];
    if (value == 'allow' && _destroys(widget.tool) && rule != ToolPermission.allow) {
      setState(() => _confirming = true);
      return;
    }
    _save(switch (value) {
      'allow' => ToolPermission.allow,
      'ask' => ToolPermission.ask,
      'deny' => ToolPermission.deny,
      _ => null,
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    final tool = widget.tool;
    final rule = widget.spec.toolPermissions[tool.key];
    final value = _confirming
        ? 'allow'
        : switch (rule) {
            null => 'default',
            ToolPermission.allow => 'allow',
            ToolPermission.ask => 'ask',
            ToolPermission.deny => 'deny',
          };
    final small = t.fontSize * 0.86;
    // `.mcp-tool`: the tool's key (mono) with its badges, its title and words, its rule.
    return Padding(
      key: ValueKey('mcp-tool-${tool.key}'),
      padding: EdgeInsets.only(top: t.gap(10)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              // The server's name and words for its tool: plain text.
              Text(tool.mounted ? tool.key : tool.name, style: t.text(mono: true, size: small)),
              // Not offered to the model: the server's own app may still call it.
              if (!tool.mounted) _Pill(l.t('mcpAppOnly')),
              if (tool.readOnly) _Pill(l.t('mcpReadOnly')),
              if (tool.destructive) _Pill(l.t('mcpDestructive'), color: t.danger),
            ],
          ),
          if (tool.title != null && tool.title != tool.name)
            Text(tool.title!, style: t.text(size: small)),
          if (tool.description.isNotEmpty)
            Text(
              tool.description,
              style: t.text(size: small, color: t.muted),
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
            ),
          SizedBox(height: t.gap(6)),
          ChatSelect<String>(
            key: ValueKey('mcp-permission-${tool.key}'),
            label: l.t('mcpPermission'),
            value: value,
            options: [
              for (final v in const ['default', 'allow', 'ask', 'deny'])
                (v, l.t('mcpPermission.$v')),
            ],
            onChanged: _choose,
          ),
          _Unfold(
            open: _confirming,
            child: _Warning(
              key: ValueKey('mcp-warn-${tool.key}'),
              words: l.t('mcpPermissionWarn'),
              confirm: l.t('mcpPermissionWarnConfirm'),
              onConfirm: () => _save(ToolPermission.allow),
              onCancel: () => setState(() => _confirming = false),
            ),
          ),
        ],
      ),
    );
  }
}

/// What opens under a row grows into its place, unless motion is reduced.
class _Unfold extends StatelessWidget {
  const _Unfold({required this.open, required this.child});
  final bool open;
  final Widget child;

  @override
  Widget build(BuildContext context) => AnimatedSize(
    duration: MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 160),
    curve: Curves.easeOut,
    alignment: Alignment.topCenter,
    child: open ? child : const SizedBox(width: double.infinity),
  );
}

/// A warning with the one press that goes on, and Cancel (`.mcp-tool__warn`).
class _Warning extends StatelessWidget {
  const _Warning({
    super.key,
    required this.words,
    required this.confirm,
    required this.onConfirm,
    required this.onCancel,
  });
  final String words;
  final String confirm;
  final VoidCallback onConfirm;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    return Padding(
      padding: EdgeInsets.only(top: t.gap(6)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            liveRegion: true,
            child: Text(words, style: t.text(color: t.danger)),
          ),
          SizedBox(height: t.gap(6)),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ChatButton(
                label: confirm,
                danger: true,
                minHeight: 36,
                fontSize: 14,
                onPressed: onConfirm,
              ),
              ChatButton(label: l.t('cancel'), minHeight: 36, fontSize: 14, onPressed: onCancel),
            ],
          ),
        ],
      ),
    );
  }
}

/// The form that adds a server. A header's value goes straight to the vault (`McpServers.add`)
/// and is cleared from the form when saved.
class McpServerForm extends StatefulWidget {
  const McpServerForm({
    super.key,
    required this.servers,
    this.offerApps = false,
    this.initial,
    this.onDone,
  });
  final McpServers servers;

  /// An address and a name to start with. The form then asks for a key in a header - it is what
  /// the server wanted -, the field focused; the person can change everything.
  final McpPrefill? initial;

  /// Offer the switch of the server's MCP Apps (off by default).
  final bool offerApps;

  /// The form is done (saved, or Cancel): its owner closes it. Null: no Cancel, the form stays.
  final VoidCallback? onDone;

  @override
  State<McpServerForm> createState() => _McpServerFormState();
}

class _McpServerFormState extends State<McpServerForm> {
  final _name = TextEditingController();
  final _url = TextEditingController();
  final _header = TextEditingController(text: 'Authorization');
  final _value = TextEditingController();
  final _valueFocus = FocusNode();
  String _protocol = 'legacy';
  String _transport = 'streamable-http';
  McpAuthKind _auth = McpAuthKind.none;
  bool _skills = false;
  bool _skillsDynamic = false;
  bool _apps = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final initial = widget.initial;
    if (initial == null) return;
    _url.text = initial.url;
    _name.text = initial.name;
    _auth = McpAuthKind.headers;
    // Offered: the person is brought to the key field, with the address above it - whatever the
    // screen showed before (`autofocus` gives way to anything already focused).
    WidgetsBinding.instance.addPostFrameCallback((_) => unawaited(_showKeyField()));
  }

  Future<void> _showKeyField() async {
    final field = _valueFocus.context;
    if (!mounted || field == null) return;
    final t = AgentChatTheme.of(context);
    await Scrollable.ensureVisible(
      field,
      alignment: 0.5,
      duration: stillMotion(context) ? Duration.zero : t.motionBase,
      curve: t.motionCurve,
    );
    if (mounted) _valueFocus.requestFocus();
  }

  @override
  void dispose() {
    _value.clear();
    for (final c in [_name, _url, _header, _value]) {
      c.dispose();
    }
    _valueFocus.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final url = _url.text.trim();
    // As the app: the name is optional - from the host when left empty, never one taken, and
    // never one of the app's own.
    final name = mcpServerNameOf(
      _name.text.trim(),
      url,
      widget.servers.servers.map((s) => s.spec.name),
      reserve: true,
    );
    try {
      await widget.servers.add(
        McpServerSpec(
          name: name,
          url: url,
          protocol: _transport == 'sse' ? 'legacy' : _protocol,
          transport: _transport,
          auth: _auth,
          // Skills need 2026-07-28: never with the 2025-only choices.
          skills: _skills && _transport != 'sse' && _protocol != 'legacy',
          skillsDynamic: _skills && _skillsDynamic && _transport != 'sse' && _protocol != 'legacy',
          apps: widget.offerApps && _apps,
        ),
        headers: _auth == McpAuthKind.headers && _value.text.isNotEmpty
            ? {_header.text.trim(): _value.text}
            : null,
      );
      if (!mounted) return;
      setState(() {
        _error = null;
        _name.clear();
        _url.clear();
        _value.clear();
      });
      widget.onDone?.call();
    } catch (e) {
      if (mounted) setState(() => _error = errorMessage(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    final l = AgentLabels.of(context);
    // `.keyform`: the fields 14 px apart.
    const gap = SizedBox(height: 14);
    final sseOnly = _transport == 'sse';
    final kinds = [
      for (final k in McpAuthKind.values)
        // Enterprise sign-in is the app's configuration: offered only when it has one.
        if (k != McpAuthKind.enterprise || widget.servers.enterpriseProvider != null) k,
    ];
    return ChatCard(
      key: const ValueKey('mcp-add'),
      padding: EdgeInsets.all(t.gap(16)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            header: true,
            child: Text(
              l.t('mcpAdd'),
              style: t.text(size: t.fontSize * 1.15, weight: FontWeight.w700),
            ),
          ),
          gap,
          _McpField(
            label: l.t('mcpUrl'),
            child: ChatTextField(
              minHeight: minTarget,
              fontSize: 16,
              key: const ValueKey('mcp-url'),
              controller: _url,
              semanticLabel: l.t('mcpUrl'),
              hintText: 'https://',
            ),
          ),
          gap,
          // Optional: left empty, the server is named after its host (`mcpServerNameOf`).
          _McpField(
            label: l.t('mcpName'),
            child: ChatTextField(
              minHeight: minTarget,
              fontSize: 16,
              key: const ValueKey('mcp-name'),
              controller: _name,
              semanticLabel: l.t('mcpName'),
            ),
          ),
          gap,
          // `<fieldset>` of radios (`.radios`): one choice, its words beside it.
          Semantics(
            container: true,
            explicitChildNodes: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(l.t('mcpAuth'), style: t.text(weight: FontWeight.w600)),
                const SizedBox(height: 2),
                Wrap(
                  key: const ValueKey('mcp-auth'),
                  spacing: 16,
                  children: [
                    for (final k in kinds)
                      _McpRadio(
                        key: ValueKey('mcp-auth-${k.name}'),
                        label: l.t('mcpAuth.${k.name}'),
                        selected: _auth == k,
                        onSelected: () => setState(() => _auth = k),
                      ),
                  ],
                ),
              ],
            ),
          ),
          if (_auth == McpAuthKind.headers) ...[
            gap,
            _McpField(
              label: l.t('mcpHeaderName'),
              child: ChatTextField(
                minHeight: minTarget,
                fontSize: 16,
                key: const ValueKey('mcp-header-name'),
                controller: _header,
                semanticLabel: l.t('mcpHeaderName'),
              ),
            ),
            gap,
            _McpField(
              label: l.t('mcpHeaderValue'),
              child: ChatTextField(
                minHeight: minTarget,
                fontSize: 16,
                key: const ValueKey('mcp-header-value'),
                controller: _value,
                focusNode: _valueFocus,
                obscureText: true,
                semanticLabel: l.t('mcpHeaderValue'),
              ),
            ),
          ],
          gap,
          // What the app decides by itself: the transport, the protocol and what a modern server
          // may add - closed until opened, as an `.advanced` disclosure.
          ChatDisclosure(
            key: const ValueKey('mcp-advanced'),
            summary: Text(
              '${l.t('mcpTransport')} · ${l.t('mcpProtocol')}',
              style: t.text(color: t.muted),
            ),
            child: Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _McpField(
                    label: l.t('mcpTransport'),
                    child: ChatSelect<String>(
                      key: const ValueKey('mcp-transport'),
                      label: l.t('mcpTransport'),
                      value: _transport,
                      options: [for (final p in mcpHttpTransports) (p, l.t('mcpTransport.$p'))],
                      onChanged: (v) => setState(() => _transport = v),
                    ),
                  ),
                  // HTTP+SSE has no 2026-07-28 form: the protocol is the 2025 revisions there.
                  if (!sseOnly) ...[
                    gap,
                    _McpField(
                      label: l.t('mcpProtocol'),
                      child: ChatSelect<String>(
                        key: const ValueKey('mcp-protocol'),
                        label: l.t('mcpProtocol'),
                        value: _protocol,
                        options: [for (final p in mcpProtocolModes) (p, p)],
                        onChanged: (v) => setState(() => _protocol = v),
                      ),
                    ),
                  ],
                  // A server's skills: the Skills extension is written against 2026-07-28.
                  if (!sseOnly && _protocol != 'legacy') ...[
                    const SizedBox(height: 6),
                    _McpSwitchRow(
                      key: const ValueKey('mcp-skills'),
                      label: l.t('mcpSkills'),
                      value: _skills,
                      onChanged: (v) => setState(() => _skills = v),
                    ),
                    if (_skills)
                      _McpSwitchRow(
                        key: const ValueKey('mcp-skills-dynamic'),
                        label: l.t('mcpSkillsDynamic'),
                        value: _skillsDynamic,
                        onChanged: (v) => setState(() => _skillsDynamic = v),
                      ),
                  ],
                  if (widget.offerApps)
                    _McpSwitchRow(
                      key: const ValueKey('mcp-apps'),
                      label: l.t('mcpApps'),
                      value: _apps,
                      onChanged: (v) => setState(() => _apps = v),
                    ),
                ],
              ),
            ),
          ),
          if (_error != null) ...[
            gap,
            Semantics(
              liveRegion: true,
              child: Text(_error!, style: t.text(color: t.danger)),
            ),
          ],
          gap,
          // `.keyform__actions`: Save (the primary) and Cancel.
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ChatButton(
                key: const ValueKey('mcp-save'),
                label: l.t('mcpSave'),
                filled: true,
                minHeight: minTarget,
                fontSize: 16,
                onPressed: _save,
              ),
              if (widget.onDone != null)
                ChatButton(
                  key: const ValueKey('mcp-cancel'),
                  label: l.t('cancel'),
                  minHeight: minTarget,
                  fontSize: 16,
                  onPressed: widget.onDone,
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// A radio (`input[type=radio]` with its label): a 20 px ring, the accent's dot when chosen, in
/// a row of at least 44 px; the whole row is the target.
class _McpRadio extends StatelessWidget {
  const _McpRadio({
    super.key,
    required this.label,
    required this.selected,
    required this.onSelected,
  });
  final String label;
  final bool selected;
  final VoidCallback onSelected;
  @override
  Widget build(BuildContext context) {
    final t = AgentChatTheme.of(context);
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: selected,
      child: ChatPressable(
        onPressed: onSelected,
        semanticLabel: label,
        builder: (context, state) => ConstrainedBox(
          constraints: const BoxConstraints(minHeight: minTarget),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 20,
                height: 20,
                alignment: Alignment.center,
                foregroundDecoration: chatFocusRing(t, state.focused, 10),
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: selected ? t.accent : t.border, width: 1.5),
                ),
                child: selected
                    ? Container(
                        width: 10,
                        height: 10,
                        decoration: BoxDecoration(shape: BoxShape.circle, color: t.accent),
                      )
                    : null,
              ),
              const SizedBox(width: 8),
              Flexible(child: Text(label, style: t.text(size: 16))),
            ],
          ),
        ),
      ),
    );
  }
}

// `.awr-elicit__actions .awr-btn`: 40 px at least, 14 px at its sides.
const _elicitAction = EdgeInsets.symmetric(horizontal: 14);
